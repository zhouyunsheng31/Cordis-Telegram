/*
 * P1.5 plugin plan resolver: profiles / bundles / layered config patches,
 * ResolvedPluginPlan with provenance, safe fallback, cycle detection and
 * structured diagnostics.
 *
 * Merge order (low -> high):
 *   manifestDefaults -> buildDefaults -> profile -> bundles -> remote
 *   -> localPatch -> sessionOverlay -> url -> safeMode
 * Security policy is applied after every config layer and owns the final
 * veto (required plugins, visibility grants, version/cycle rejection).
 * `?plugins=0` is the highest-priority fallback: the kernel is disabled and
 * nothing is enabled.
 */

import type {
  PluginConfig,
  PluginConfigEntry,
  PluginManifest,
  ServiceVisibility
} from './types';
import {DEFAULT_PLUGIN_CONFIG, PLUGIN_STORAGE_KEY} from './config';
import {getPluginsSearchParam} from './flags';
import {APP_SERVICE_PLUGIN_IDS} from './services/defs';
import {DOMAIN_PLUGIN_IDS} from './plugins/domains/ids';
import {FINE_DOMAIN_PLUGIN_IDS} from './plugins/domains/fineIds';
import {P5E_DOMAIN_PLUGIN_IDS} from './plugins/domains/p5eIds';
import {UI_PLUGIN_IDS} from './plugins/ui/ids';
import {EXTRA_RENDERER_PLUGIN_IDS} from './plugins/renderers/ids';
import {
  checkServiceAccess,
  checkVisibilityRequirement,
  effectivePluginVisibility,
  isServiceVisibility,
  type PluginVisibilityError,
  type ServiceVisibilityOverrides
} from './visibility';
import {isValidRange, isValidVersion, satisfiesVersionRange} from './semver';

export const PLUGIN_API_VERSION = '1.0.0';

export const CONFIG_MERGE_ORDER = [
  'manifestDefaults',
  'buildDefaults',
  'profile',
  'bundles',
  'remote',
  'localPatch',
  'sessionOverlay',
  'url',
  'safeMode',
  'securityPolicy'
] as const;

export type ConfigSource = typeof CONFIG_MERGE_ORDER[number];

export type PluginDiagnosticCode =
  | 'invalid-config'
  | 'unknown-plugin'
  | 'unknown-profile'
  | 'unknown-bundle'
  | 'invalid-manifest'
  | 'version-mismatch'
  | 'missing-dependency'
  | 'dependency-cycle'
  | 'visibility-denied'
  | 'required-overridden'
  | 'safe-mode'
  | 'plugins-disabled'
  | 'security-override-ignored';

export type PluginDiagnostic = {
  code: PluginDiagnosticCode;
  severity: 'error' | 'warning' | 'info';
  message: string;
  pluginId?: string;
  layer?: ConfigSource;
  details?: Record<string, any>;
};

export type ResolvedPluginPlanEntry = {
  id: string;
  name: string;
  version: string;
  order: number;
  enabled: boolean;
  required: boolean;
  visibility: ServiceVisibility;
  declaredVisibility: ServiceVisibility;
  grantedVisibility: ServiceVisibility;
  inject: string[];
  provides: string[];
  dependencies: Record<string, string>;
  apiVersion?: string;
  config: PluginConfig;
  configSources: Record<string, ConfigSource>;
  enabledSource?: ConfigSource;
  disabledReason?: string;
};

export type ResolvedPluginPlan = {
  kernelEnabled: boolean;
  safeMode: boolean;
  fallback?: 'safe-mode' | 'plugins=0';
  profile: string;
  bundles: string[];
  layers: ConfigSource[];
  enabled: string[];
  disabled: Record<string, string>;
  order: string[];
  versions: Record<string, string>;
  config: Record<string, PluginConfig>;
  configSources: Record<string, Record<string, ConfigSource>>;
  plugins: Record<string, ResolvedPluginPlanEntry>;
  diagnostics: PluginDiagnostic[];
  cycles: string[][];
};

export type PluginPlanDescriptor = {
  id?: string;
  manifest?: Partial<PluginManifest> & {id?: string};
  defaultConfig?: PluginConfig;
  grantedVisibility?: ServiceVisibility;
  inject?: string[] | Record<string, any>;
  [key: string]: any;
};

type ConfigInput = PluginConfigEntry[] | Record<string, any> | undefined;

export type ResolvePluginPlanOptions = {
  plugins: PluginPlanDescriptor[];
  buildDefaults?: ConfigInput;
  profile?: string;
  bundles?: string[];
  remoteConfig?: ConfigInput;
  localPatch?: ConfigInput;
  sessionOverlay?: ConfigInput;
  /** Legacy alias merged at the sessionOverlay layer after sessionOverlay. */
  overrides?: ConfigInput;
  storage?: Storage;
  windowConfig?: ConfigInput;
  includeWindow?: boolean;
  includeStorage?: boolean;
  search?: string;
  safeMode?: boolean;
  serviceVisibility?: ServiceVisibilityOverrides;
  defaultGrantVisibility?: ServiceVisibility;
  hostVersion?: string;
};

export type ConfigPreset = {
  description?: string;
  plugins?: ConfigInput;
  bundles?: string[];
};

const ALL_BUILTIN_IDS = ['app-bridge', ...APP_SERVICE_PLUGIN_IDS, 'markdown', 'latex', 'a2ui', ...EXTRA_RENDERER_PLUGIN_IDS, ...DOMAIN_PLUGIN_IDS, ...FINE_DOMAIN_PLUGIN_IDS, ...P5E_DOMAIN_PLUGIN_IDS, ...UI_PLUGIN_IDS];
const RENDERER_IDS = ['markdown', 'latex', 'a2ui', ...EXTRA_RENDERER_PLUGIN_IDS];
const DOMAIN_PLUGIN_ID_LIST = [...DOMAIN_PLUGIN_IDS];
const FINE_DOMAIN_PLUGIN_ID_LIST = [...FINE_DOMAIN_PLUGIN_IDS];
const P5E_DOMAIN_PLUGIN_ID_LIST = [...P5E_DOMAIN_PLUGIN_IDS];
const UI_PLUGIN_ID_LIST = [...UI_PLUGIN_IDS];

function disabledRows(ids: string[]): PluginConfigEntry[] {
  return ids.map((id) => ({id, enabled: false}));
}

function enabledRows(ids: string[]): PluginConfigEntry[] {
  return ids.map((id) => ({id, enabled: true}));
}

/** Built-in config profiles. `standard`/`web` inherit build defaults. */
export const PLUGIN_PROFILES: Record<string, ConfigPreset> = {
  standard: {
    description: 'Default client preset: all built-in service and renderer plugins enabled.',
    plugins: []
  },
  web: {
    description: 'Alias of standard for the browser surface.',
    plugins: []
  },
  minimal: {
    description: 'P1 core domain services only; message renderer, P3a business-domain and UI slot plugins disabled.',
    plugins: disabledRows([...RENDERER_IDS, ...DOMAIN_PLUGIN_ID_LIST, ...FINE_DOMAIN_PLUGIN_ID_LIST, ...P5E_DOMAIN_PLUGIN_ID_LIST, ...UI_PLUGIN_ID_LIST])
  },
  vanilla: {
    description: 'Compatibility path: only the required app-bridge plugin stays on.',
    plugins: [
      ...enabledRows(['app-bridge']),
      ...disabledRows(ALL_BUILTIN_IDS.filter((id) => id !== 'app-bridge'))
    ]
  },
  experimental: {
    description: 'Standard preset plus all optional built-in plugins explicitly enabled.',
    plugins: enabledRows(ALL_BUILTIN_IDS)
  }
};

/** Built-in bundles (named plugin groups composable via profile or options). */
export const PLUGIN_BUNDLES: Record<string, ConfigPreset> = {
  core: {
    description: 'App bridge plus all nine P1 core domain services.',
    plugins: enabledRows(['app-bridge', ...APP_SERVICE_PLUGIN_IDS])
  },
  domains: {
    description: 'P3a business-domain services: media, stickers, search, stories, calls, notifications, drafts, filters, contacts.',
    plugins: enabledRows(DOMAIN_PLUGIN_ID_LIST)
  },
  'fine-domains': {
    description: 'P5a fine-grained domain services: files, chats, messages, text, theme and index helpers.',
    plugins: enabledRows(FINE_DOMAIN_PLUGIN_ID_LIST)
  },
  'p5e-domains': {
    description: 'P5.5 kernel-gap and remaining domains: langpack, themes, storage backends, worker port, telemetry, stories viewer/albums/stealth, group calls, rtmp, premium, stars, profiles, boosts.',
    plugins: enabledRows(P5E_DOMAIN_PLUGIN_ID_LIST)
  },
  ui: {
    description: 'Built-in UI slot plugins (bubble metadata, composer toolbar, settings rows, theme tokens).',
    plugins: enabledRows(UI_PLUGIN_ID_LIST)
  },
  messaging: {
    description: 'Messages, chats, users and files domain services.',
    plugins: enabledRows(['svc.messages', 'svc.chats', 'svc.users', 'svc.files'])
  },
  media: {
    description: 'File upload/download plus media download/cache domain services.',
    plugins: enabledRows(['svc.files', 'svc.media'])
  },
  markdown: {
    description: 'Markdown message renderer.',
    plugins: enabledRows(['markdown'])
  },
  math: {
    description: 'LaTeX math renderer.',
    plugins: enabledRows(['latex'])
  },
  'ai-cards': {
    description: 'A2UI interactive card renderer.',
    plugins: enabledRows(['a2ui'])
  },
  renderers: {
    description: 'P5b message renderer plugins: code highlight, Instant View preview, quote blocks and oversized-message placeholder.',
    plugins: enabledRows([...EXTRA_RENDERER_PLUGIN_IDS])
  },
  developer: {
    description: 'LaTeX and A2UI renderers for development.',
    plugins: enabledRows(['latex', 'a2ui'])
  },
  all: {
    description: 'Every built-in plugin enabled.',
    plugins: enabledRows(ALL_BUILTIN_IDS)
  }
};

function isPlainObject(value: any): value is Record<string, any> {
  if(!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function deepCloneConfig<T>(value: T): T {
  if(Array.isArray(value)) return value.map((item) => deepCloneConfig(item)) as any;
  if(isPlainObject(value)) {
    const result: Record<string, any> = {};
    for(const [key, item] of Object.entries(value)) result[key] = deepCloneConfig(item);
    return result as T;
  }
  return value;
}

function trackLeaves(
  value: any,
  prefix: string,
  source: ConfigSource,
  sources: Record<string, ConfigSource>
): void {
  if(isPlainObject(value)) {
    let hadChild = false;
    for(const [key, item] of Object.entries(value)) {
      hadChild = true;
      const path = prefix ? `${prefix}.${key}` : key;
      trackLeaves(item, path, source, sources);
    }
    if(!hadChild && prefix) sources[prefix] = source;
    return;
  }
  if(prefix) sources[prefix] = source;
}

function clearSourcesUnder(sources: Record<string, ConfigSource>, path: string): void {
  for(const key of Object.keys(sources)) {
    if(key === path || key.startsWith(`${path}.`)) delete sources[key];
  }
}

/**
 * Config merge semantics (documented in docs/plugin-p1.5-config-visibility.md):
 * - plain objects deep-merge recursively;
 * - arrays replace the previous array as a whole (no implicit concat);
 * - primitives / null override; `undefined` is ignored.
 */
export function mergeConfigWithSources(
  target: Record<string, any>,
  patch: Record<string, any>,
  source: ConfigSource,
  sources: Record<string, ConfigSource>,
  prefix = ''
): void {
  for(const [key, value] of Object.entries(patch)) {
    if(value === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const current = target[key];
    if(isPlainObject(value) && isPlainObject(current)) {
      mergeConfigWithSources(current, value, source, sources, path);
    } else if(isPlainObject(value)) {
      clearSourcesUnder(sources, path);
      const cloned = deepCloneConfig(value);
      target[key] = cloned;
      trackLeaves(cloned, path, source, sources);
    } else {
      clearSourcesUnder(sources, path);
      target[key] = deepCloneConfig(value);
      sources[path] = source;
    }
  }
}

function normalizeOneMapValue(
  id: string,
  value: any,
  layer: ConfigSource,
  diagnostics: PluginDiagnostic[]
): PluginConfigEntry | undefined {
  if(typeof value === 'boolean') return {id, enabled: value};
  if(isPlainObject(value)) {
    const hasRowFields = 'enabled' in value || 'disabled' in value || 'config' in value ||
      'visibility' in value || 'trust' in value || 'grant' in value || 'grantedVisibility' in value;
    if(hasRowFields) {
      return normalizeOneRow({...value, id}, layer, diagnostics);
    }
    return {id, config: deepCloneConfig(value)};
  }
  diagnostics.push({
    code: 'invalid-config',
    severity: 'error',
    layer,
    pluginId: id,
    message: `Invalid config for plugin "${id}" in layer "${layer}": expected boolean or object`
  });
  return undefined;
}

function normalizeOneRow(
  input: any,
  layer: ConfigSource,
  diagnostics: PluginDiagnostic[]
): PluginConfigEntry | undefined {
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if(!id) {
    diagnostics.push({
      code: 'invalid-config',
      severity: 'error',
      layer,
      message: `Invalid config row in layer "${layer}": missing string "id"`
    });
    return undefined;
  }
  const row: PluginConfigEntry = {id};
  if('enabled' in input) {
    if(typeof input.enabled === 'boolean') row.enabled = input.enabled;
    else diagnostics.push({
      code: 'invalid-config',
      severity: 'error',
      layer,
      pluginId: id,
      message: `Invalid config for plugin "${id}" in layer "${layer}": "enabled" must be a boolean`
    });
  }
  if('disabled' in input) {
    if(typeof input.disabled === 'boolean') row.disabled = input.disabled;
    else diagnostics.push({
      code: 'invalid-config',
      severity: 'error',
      layer,
      pluginId: id,
      message: `Invalid config for plugin "${id}" in layer "${layer}": "disabled" must be a boolean`
    });
  }
  if('config' in input) {
    if(isPlainObject(input.config)) row.config = deepCloneConfig(input.config);
    else diagnostics.push({
      code: 'invalid-config',
      severity: 'error',
      layer,
      pluginId: id,
      message: `Invalid config for plugin "${id}" in layer "${layer}": "config" must be an object`
    });
  }
  for(const key of ['visibility', 'trust', 'grant', 'grantedVisibility', 'permissions']) {
    if(key in input) {
      diagnostics.push({
        code: 'security-override-ignored',
        severity: 'error',
        layer,
        pluginId: id,
        message: `Layer "${layer}" tried to override security field "${key}" for plugin "${id}"; config cannot change visibility, trust or permissions (ignored)`,
        details: {field: key, value: input[key]}
      });
    }
  }
  return row;
}

/** Validate + normalize layered config input, emitting diagnostics for invalid shapes. */
export function parseConfigInput(
  input: ConfigInput,
  layer: ConfigSource,
  diagnostics: PluginDiagnostic[]
): PluginConfigEntry[] {
  if(input === undefined || input === null) return [];
  const rows: PluginConfigEntry[] = [];
  if(Array.isArray(input)) {
    input.forEach((item, index) => {
      if(!isPlainObject(item)) {
        diagnostics.push({
          code: 'invalid-config',
          severity: 'error',
          layer,
          message: `Invalid config row #${index} in layer "${layer}": expected an object`
        });
        return;
      }
      const row = normalizeOneRow(item, layer, diagnostics);
      if(row) rows.push(row);
    });
    return rows;
  }
  if(isPlainObject(input)) {
    for(const [id, value] of Object.entries(input)) {
      const row = normalizeOneMapValue(id, value, layer, diagnostics);
      if(row) rows.push(row);
    }
    return rows;
  }
  diagnostics.push({
    code: 'invalid-config',
    severity: 'error',
    layer,
    message: `Invalid config in layer "${layer}": expected an array of rows or an object map`
  });
  return rows;
}

function normalizeInjectList(raw: any): string[] {
  if(!raw) return [];
  if(Array.isArray(raw)) return raw.map(String);
  if(typeof raw === 'object') return Object.keys(raw);
  return [];
}

type NormalizedDescriptor = {
  id: string;
  name: string;
  version: string;
  description: string;
  order: number;
  required: boolean;
  declaredRaw: any;
  grantedRaw: any;
  inject: string[];
  provides: string[];
  dependencies: Record<string, string>;
  apiVersion?: string;
  defaultConfig: PluginConfig;
  invalidReasons: string[];
};

function describeDescriptor(input: PluginPlanDescriptor): NormalizedDescriptor | undefined {
  const manifestSource: any = input.manifest && typeof input.manifest === 'object' ? input.manifest : input;
  const id = typeof manifestSource.id === 'string' ? manifestSource.id : (typeof input.id === 'string' ? input.id : '');
  if(!id || !/^[a-z0-9][a-z0-9._-]*$/i.test(id)) return undefined;
  const invalidReasons: string[] = [];
  const name = typeof manifestSource.name === 'string' && manifestSource.name ? manifestSource.name : id;

  let version = '0.0.0';
  if(manifestSource.version !== undefined) {
    if(typeof manifestSource.version === 'string') {
      version = manifestSource.version;
      if(!isValidVersion(version)) invalidReasons.push(`invalid version "${version}"`);
    } else {
      invalidReasons.push('version must be a string');
    }
  }

  const order = manifestSource.order === undefined ? 100 : manifestSource.order;
  if(typeof order !== 'number' || !Number.isFinite(order)) invalidReasons.push('order must be a number');

  let declaredRaw = manifestSource.visibility;
  if(declaredRaw !== undefined && !isServiceVisibility(declaredRaw)) {
    invalidReasons.push(`invalid visibility "${String(declaredRaw)}"`);
    declaredRaw = undefined;
  }

  let grantedRaw = input.grantedVisibility;
  if(grantedRaw !== undefined && !isServiceVisibility(grantedRaw)) {
    invalidReasons.push(`invalid granted visibility "${String(grantedRaw)}"`);
    grantedRaw = undefined;
  }

  const inject = normalizeInjectList(input.inject ?? manifestSource.inject);

  let provides: string[] = [];
  if(manifestSource.provides !== undefined) {
    if(Array.isArray(manifestSource.provides) && manifestSource.provides.every((item: any) => typeof item === 'string')) {
      provides = [...manifestSource.provides];
    } else {
      invalidReasons.push('provides must be an array of strings');
    }
  }

  const dependencies: Record<string, string> = {};
  if(manifestSource.dependencies !== undefined) {
    if(isPlainObject(manifestSource.dependencies)) {
      for(const [depId, range] of Object.entries(manifestSource.dependencies)) {
        if(typeof range !== 'string') {
          invalidReasons.push(`dependency "${depId}" range must be a string`);
          continue;
        }
        dependencies[depId] = range;
        if(!isValidRange(range)) invalidReasons.push(`dependency "${depId}" has invalid range "${range}"`);
      }
    } else {
      invalidReasons.push('dependencies must be an object');
    }
  }

  let apiVersion: string | undefined;
  if(manifestSource.apiVersion !== undefined) {
    if(typeof manifestSource.apiVersion === 'string') {
      apiVersion = manifestSource.apiVersion;
      if(!isValidRange(apiVersion)) invalidReasons.push(`apiVersion "${apiVersion}" is not a valid semver range`);
    } else {
      invalidReasons.push('apiVersion must be a string');
    }
  }

  let defaultConfig: PluginConfig = {};
  const manifestDefault = manifestSource.defaultConfig;
  const topDefault = input.manifest ? input.defaultConfig : undefined;
  for(const [label, value] of [['manifest.defaultConfig', manifestDefault], ['defaultConfig', topDefault]] as const) {
    if(value === undefined) continue;
    if(isPlainObject(value)) {
      defaultConfig = {...defaultConfig, ...deepCloneConfig(value)};
    } else {
      invalidReasons.push(`${label} must be an object`);
    }
  }
  // Deep merge top-level over manifest defaults while tracking later.
  if(isPlainObject(manifestDefault) && isPlainObject(topDefault)) {
    defaultConfig = deepCloneConfig(manifestDefault);
    mergeConfigWithSources(defaultConfig, topDefault, 'manifestDefaults', {});
  }

  return {
    id,
    name,
    version,
    description: typeof manifestSource.description === 'string' ? manifestSource.description : '',
    order: typeof order === 'number' && Number.isFinite(order) ? order : 100,
    required: !!manifestSource.required,
    declaredRaw,
    grantedRaw,
    inject,
    provides,
    dependencies,
    apiVersion,
    defaultConfig,
    invalidReasons
  };
}

type MutableEntry = {
  id: string;
  normalized: NormalizedDescriptor;
  enabled: boolean;
  enabledSource?: ConfigSource;
  disabledReason?: string;
  config: PluginConfig;
  configSources: Record<string, ConfigSource>;
  declaredVisibility: ServiceVisibility;
  grantedVisibility: ServiceVisibility;
  effectiveVisibility: ServiceVisibility;
  disabledByManifest: boolean;
};

function readStorageLocalPatch(
  options: ResolvePluginPlanOptions,
  diagnostics: PluginDiagnostic[]
): ConfigInput {
  if(options.localPatch !== undefined) return options.localPatch;
  if(options.includeStorage === false) return undefined;
  try {
    const storage = options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if(!storage) return undefined;
    const raw = storage.getItem(PLUGIN_STORAGE_KEY);
    if(!raw) return undefined;
    return JSON.parse(raw);
  } catch(error) {
    diagnostics.push({
      code: 'invalid-config',
      severity: 'error',
      layer: 'localPatch',
      message: `Failed to parse local plugin patch (${PLUGIN_STORAGE_KEY}): ${error instanceof Error ? error.message : String(error)}`
    });
    return undefined;
  }
}

function applyRows(
  rows: PluginConfigEntry[],
  layer: ConfigSource,
  entries: Map<string, MutableEntry>,
  diagnostics: PluginDiagnostic[],
  unknownSeverity: 'error' | 'warning' | 'info' | 'silent' = 'warning'
): void {
  for(const row of rows) {
    const entry = entries.get(row.id);
    if(!entry) {
      if(unknownSeverity !== 'silent') {
        diagnostics.push({
          code: 'unknown-plugin',
          severity: unknownSeverity,
          layer,
          pluginId: row.id,
          message: `Unknown plugin "${row.id}" referenced in layer "${layer}"`
        });
      }
      continue;
    }
    if(row.enabled !== undefined) {
      entry.enabled = row.enabled;
      entry.enabledSource = layer;
      if(row.enabled) entry.disabledReason = undefined;
      else entry.disabledReason = `config:${layer}`;
    } else if(row.disabled !== undefined) {
      entry.enabled = !row.disabled;
      entry.enabledSource = layer;
      if(row.disabled) entry.disabledReason = `config:${layer}`;
      else entry.disabledReason = undefined;
    }
    if(row.config) {
      mergeConfigWithSources(entry.config, row.config, layer, entry.configSources);
    }
  }
}

const URL_INCLUDE_ALL = new Set(['all', '1', 'on', 'true', '*']);

function applyUrlSelection(
  rawParam: string,
  entries: Map<string, MutableEntry>,
  diagnostics: PluginDiagnostic[]
): {disabledAll: boolean; safeMode: boolean; applied: boolean} {
  const normalized = rawParam.trim().toLowerCase();
  if(!normalized || normalized === '1' || normalized === 'all' || normalized === 'on' || normalized === 'true') {
    return {disabledAll: false, safeMode: false, applied: false};
  }
  if(normalized === '0' || normalized === 'off' || normalized === 'false' || normalized === 'no') {
    for(const entry of entries.values()) {
      entry.enabled = false;
      entry.enabledSource = 'url';
      entry.disabledReason = 'plugins=0 (safe fallback)';
    }
    return {disabledAll: true, safeMode: false, applied: true};
  }
  if(normalized === 'safe' || normalized === 'safemode' || normalized === 'safe-mode') {
    return {disabledAll: false, safeMode: true, applied: true};
  }

  const includes: string[] = [];
  const excludes: string[] = [];
  for(const raw of rawParam.split(',')) {
    const part = raw.trim();
    if(!part) continue;
    if(part.startsWith('-') || part.startsWith('!')) {
      const id = part.slice(1).trim();
      if(id) excludes.push(id);
    } else {
      includes.push(part);
    }
  }
  for(const id of [...includes, ...excludes]) {
    if(URL_INCLUDE_ALL.has(id.toLowerCase())) continue;
    if(!entries.has(id)) {
      diagnostics.push({
        code: 'unknown-plugin',
        severity: 'warning',
        layer: 'url',
        pluginId: id,
        message: `Unknown plugin "${id}" in URL ?plugins= selection`
      });
    }
  }
  const includeAll = includes.length === 0 || includes.some((id) => URL_INCLUDE_ALL.has(id.toLowerCase()));
  for(const entry of entries.values()) {
    const enabled = (includeAll || includes.includes(entry.id)) && !excludes.includes(entry.id);
    entry.enabled = enabled;
    entry.enabledSource = 'url';
    if(enabled) entry.disabledReason = undefined;
    else entry.disabledReason = 'config:url';
  }
  return {disabledAll: false, safeMode: false, applied: true};
}

/** Find strongly connected components (Tarjan). */
function stronglyConnectedComponents(nodes: string[], adjacency: Map<string, string[]>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];

  const strongConnect = (node: string) => {
    indices.set(node, index);
    lowlinks.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);
    for(const next of adjacency.get(node) ?? []) {
      if(!indices.has(next)) {
        strongConnect(next);
        lowlinks.set(node, Math.min(lowlinks.get(node)!, lowlinks.get(next)!));
      } else if(onStack.has(next)) {
        lowlinks.set(node, Math.min(lowlinks.get(node)!, indices.get(next)!));
      }
    }
    if(lowlinks.get(node) === indices.get(node)) {
      const component: string[] = [];
      while(true) {
        const item = stack.pop()!;
        onStack.delete(item);
        component.push(item);
        if(item === node) break;
      }
      components.push(component);
    }
  };

  for(const node of nodes) {
    if(!indices.has(node)) strongConnect(node);
  }
  return components;
}

function cyclePathForComponent(
  component: string[],
  adjacency: Map<string, string[]>
): string[] {
  const members = new Set(component);
  const start = [...component].sort()[0];
  const visited = new Set<string>();
  const path: string[] = [];
  const dfs = (node: string): boolean => {
    path.push(node);
    visited.add(node);
    for(const next of adjacency.get(node) ?? []) {
      if(!members.has(next)) continue;
      if(next === start) {
        path.push(start);
        return true;
      }
      if(!visited.has(next) && dfs(next)) return true;
    }
    path.pop();
    return false;
  };
  if(dfs(start)) return path;
  return [...component, start];
}

function findCycles(
  entries: Map<string, MutableEntry>
): {cycles: string[][]; members: Set<string>; adjacency: Map<string, string[]>} {
  const providersByToken = new Map<string, string[]>();
  for(const entry of entries.values()) {
    for(const token of entry.normalized.provides) {
      const list = providersByToken.get(token) ?? [];
      list.push(entry.id);
      providersByToken.set(token, list);
    }
  }

  const adjacency = new Map<string, string[]>();
  for(const entry of entries.values()) {
    const deps = new Set<string>();
    for(const depId of Object.keys(entry.normalized.dependencies)) {
      if(entries.has(depId)) deps.add(depId);
    }
    for(const token of entry.normalized.inject) {
      for(const providerId of providersByToken.get(token) ?? []) {
        deps.add(providerId);
      }
    }
    adjacency.set(entry.id, [...deps]);
  }

  const nodes = [...entries.keys()];
  const components = stronglyConnectedComponents(nodes, adjacency);
  const cycles: string[][] = [];
  const members = new Set<string>();
  for(const component of components) {
    const isSelfLoop = component.length === 1 && (adjacency.get(component[0]) ?? []).includes(component[0]);
    if(component.length > 1 || isSelfLoop) {
      const path = cyclePathForComponent(component, adjacency);
      cycles.push(path);
      for(const id of component) members.add(id);
    }
  }
  return {cycles, members, adjacency};
}

function computeOrder(
  entries: Map<string, MutableEntry>,
  adjacency: Map<string, string[]>
): string[] {
  const enabled = new Set([...entries.values()].filter((entry) => entry.enabled).map((entry) => entry.id));
  const dependencies = new Map<string, Set<string>>();
  const dependents = new Map<string, Set<string>>();
  for(const id of enabled) {
    dependencies.set(id, new Set());
    dependents.set(id, new Set());
  }
  for(const id of enabled) {
    for(const dep of adjacency.get(id) ?? []) {
      if(dep !== id && enabled.has(dep)) {
        dependencies.get(id)!.add(dep);
        dependents.get(dep)!.add(id);
      }
    }
  }

  const remaining = new Map<string, number>();
  for(const id of enabled) remaining.set(id, dependencies.get(id)!.size);

  const compare = (a: string, b: string) => {
    const left = entries.get(a)!;
    const right = entries.get(b)!;
    return left.normalized.order - right.normalized.order || a.localeCompare(b);
  };

  const ready = [...enabled].filter((id) => remaining.get(id) === 0).sort(compare);
  const ordered: string[] = [];
  while(ready.length) {
    const id = ready.shift()!;
    ordered.push(id);
    for(const dependent of dependents.get(id) ?? []) {
      const count = remaining.get(dependent)! - 1;
      remaining.set(dependent, count);
      if(count === 0) {
        ready.push(dependent);
        ready.sort(compare);
      }
    }
  }
  if(ordered.length < enabled.size) {
    const rest = [...enabled].filter((id) => !ordered.includes(id)).sort(compare);
    ordered.push(...rest);
  }
  return ordered;
}

export function resolvePluginPlan(options: ResolvePluginPlanOptions): ResolvedPluginPlan {
  const diagnostics: PluginDiagnostic[] = [];
  const entries = new Map<string, MutableEntry>();
  const hostVersion = options.hostVersion ?? PLUGIN_API_VERSION;
  const search = options.search !== undefined ?
    options.search :
    (typeof location !== 'undefined' ? location.search : '');
  const defaultGrant = isServiceVisibility(options.defaultGrantVisibility) ?
    options.defaultGrantVisibility :
    'internal';

  // 1. Manifest defaults + descriptor collection.
  for(const descriptor of options.plugins ?? []) {
    if(!descriptor || typeof descriptor !== 'object') {
      diagnostics.push({
        code: 'invalid-manifest',
        severity: 'error',
        message: 'Invalid plugin descriptor: expected an object'
      });
      continue;
    }
    const normalized = describeDescriptor(descriptor);
    if(!normalized) {
      diagnostics.push({
        code: 'invalid-manifest',
        severity: 'error',
        message: `Invalid plugin manifest${descriptor?.manifest?.id || descriptor?.id ? ` "${descriptor?.manifest?.id ?? descriptor?.id}"` : ''}: manifest.id must match /^[a-z0-9][a-z0-9._-]*$/i`
      });
      continue;
    }
    if(entries.has(normalized.id)) {
      diagnostics.push({
        code: 'invalid-manifest',
        severity: 'error',
        pluginId: normalized.id,
        message: `Duplicate plugin id "${normalized.id}" in plugin catalog`
      });
      continue;
    }
    const config = deepCloneConfig(normalized.defaultConfig);
    const configSources: Record<string, ConfigSource> = {};
    trackLeaves(config, '', 'manifestDefaults', configSources);
    entries.set(normalized.id, {
      id: normalized.id,
      normalized,
      enabled: true,
      enabledSource: 'buildDefaults',
      config,
      configSources,
      declaredVisibility: 'trusted',
      grantedVisibility: defaultGrant,
      effectiveVisibility: 'trusted',
      disabledByManifest: normalized.invalidReasons.length > 0
    });
  }

  const applied = new Set<ConfigSource>(['manifestDefaults', 'buildDefaults', 'securityPolicy']);
  const appliedLayers: ConfigSource[] = [];

  // 2. Build defaults.
  const buildDefaultsInput = options.buildDefaults !== undefined ? options.buildDefaults : DEFAULT_PLUGIN_CONFIG;
  const buildRows = parseConfigInput(buildDefaultsInput, 'buildDefaults', diagnostics);
  applyRows(buildRows, 'buildDefaults', entries, diagnostics, 'silent');

  // 3. Profile (+ page/window injected profile config).
  const urlProfile = (() => {
    try {
      const value = new URLSearchParams(search).get('profile');
      return value && value.trim() ? value.trim() : undefined;
    } catch {
      return undefined;
    }
  })();
  const profileName = options.profile ?? urlProfile ?? 'standard';
  const profile = typeof profileName === 'string' ? PLUGIN_PROFILES[profileName] : undefined;
  if(!profile) {
    diagnostics.push({
      code: 'unknown-profile',
      severity: 'error',
      layer: 'profile',
      message: `Unknown plugin profile "${String(profileName)}"; falling back to build defaults (known: ${Object.keys(PLUGIN_PROFILES).join(', ')})`
    });
  } else {
    applyRows(parseConfigInput(profile.plugins, 'profile', diagnostics), 'profile', entries, diagnostics, 'warning');
    applied.add('profile');
  }
  if(options.includeWindow !== false) {
    const pageConfig = options.windowConfig !== undefined ?
      options.windowConfig :
      (typeof window !== 'undefined' ? (window as any).__TWEB_PLUGIN_CONFIG__ : undefined);
    if(pageConfig !== undefined && pageConfig !== null) {
      applyRows(parseConfigInput(pageConfig, 'profile', diagnostics), 'profile', entries, diagnostics, 'warning');
      applied.add('profile');
    }
  }

  // 4. Bundles (profile-selected first, then explicit options.bundles).
  const bundleNames: string[] = [];
  if(profile && Array.isArray(profile.bundles)) bundleNames.push(...profile.bundles);
  if(options.bundles !== undefined) {
    if(Array.isArray(options.bundles) && options.bundles.every((item) => typeof item === 'string')) {
      bundleNames.push(...options.bundles);
    } else {
      diagnostics.push({
        code: 'invalid-config',
        severity: 'error',
        layer: 'bundles',
        message: 'Invalid "bundles" option: expected an array of bundle names'
      });
    }
  }
  const seenBundles = new Set<string>();
  const appliedBundles: string[] = [];
  for(const bundleName of bundleNames) {
    if(seenBundles.has(bundleName)) continue;
    seenBundles.add(bundleName);
    const bundle = PLUGIN_BUNDLES[bundleName];
    if(!bundle) {
      diagnostics.push({
        code: 'unknown-bundle',
        severity: 'error',
        layer: 'bundles',
        message: `Unknown plugin bundle "${bundleName}" (known: ${Object.keys(PLUGIN_BUNDLES).join(', ')})`
      });
      continue;
    }
    appliedBundles.push(bundleName);
    applyRows(parseConfigInput(bundle.plugins, 'bundles', diagnostics), 'bundles', entries, diagnostics, 'warning');
    applied.add('bundles');
  }

  // 5. Remote config.
  if(options.remoteConfig !== undefined && options.remoteConfig !== null) {
    applyRows(parseConfigInput(options.remoteConfig, 'remote', diagnostics), 'remote', entries, diagnostics, 'warning');
    applied.add('remote');
  }

  // 6. Local patch (explicit or localStorage).
  const localPatchInput = readStorageLocalPatch(options, diagnostics);
  if(localPatchInput !== undefined && localPatchInput !== null) {
    applyRows(parseConfigInput(localPatchInput, 'localPatch', diagnostics), 'localPatch', entries, diagnostics, 'warning');
    applied.add('localPatch');
  }

  // 7. Session overlay (+ legacy overrides alias).
  if(options.sessionOverlay !== undefined && options.sessionOverlay !== null) {
    applyRows(parseConfigInput(options.sessionOverlay, 'sessionOverlay', diagnostics), 'sessionOverlay', entries, diagnostics, 'warning');
    applied.add('sessionOverlay');
  }
  if(options.overrides !== undefined && options.overrides !== null) {
    applyRows(parseConfigInput(options.overrides, 'sessionOverlay', diagnostics), 'sessionOverlay', entries, diagnostics, 'warning');
    applied.add('sessionOverlay');
  }

  // 8. URL selection.
  const rawUrlPlugins = getPluginsSearchParam(search);
  let urlDisabledAll = false;
  let urlSafeMode = false;
  if(rawUrlPlugins !== null) {
    const result = applyUrlSelection(rawUrlPlugins, entries, diagnostics);
    urlDisabledAll = result.disabledAll;
    urlSafeMode = result.safeMode;
    if(result.applied) applied.add('url');
  }

  // 9. Safe mode (emergency layer).
  const safeModeActive = options.safeMode === true || urlSafeMode;
  if(safeModeActive) {
    let disabledCount = 0;
    for(const entry of entries.values()) {
      if(entry.normalized.required) continue;
      entry.enabled = false;
      entry.enabledSource = 'safeMode';
      entry.disabledReason = 'safe-mode';
      disabledCount++;
    }
    diagnostics.push({
      code: 'safe-mode',
      severity: 'warning',
      layer: 'safeMode',
      message: `Safe mode active: ${disabledCount} optional plugin(s) disabled; only required plugins remain`,
      details: {disabledCount}
    });
    applied.add('safeMode');
  }

  // 10. Security policy: visibility, manifest validity, versions, deps, cycles, required.
  const cycles: string[][] = [];
  for(const entry of entries.values()) {
    const normalized = entry.normalized;
    const declared = isServiceVisibility(normalized.declaredRaw) ? normalized.declaredRaw : 'trusted';
    const granted = isServiceVisibility(normalized.grantedRaw) ? normalized.grantedRaw : defaultGrant;
    entry.declaredVisibility = declared;
    entry.grantedVisibility = granted;
    entry.effectiveVisibility = effectivePluginVisibility(declared, granted);
  }

  if(urlDisabledAll) {
    for(const entry of entries.values()) {
      entry.enabled = false;
      entry.enabledSource = 'securityPolicy';
      entry.disabledReason = 'plugins=0 (safe fallback)';
    }
    diagnostics.push({
      code: 'plugins-disabled',
      severity: 'info',
      layer: 'securityPolicy',
      message: '?plugins=0 is active: plugin kernel disabled and every plugin forced off (highest-priority safe fallback)'
    });
  } else {
    for(const entry of entries.values()) {
      const normalized = entry.normalized;
      if(entry.disabledByManifest) {
        diagnostics.push({
          code: 'invalid-manifest',
          severity: 'error',
          pluginId: entry.id,
          message: `Plugin "${entry.id}" has an invalid manifest: ${normalized.invalidReasons.join('; ')}`,
          details: {reasons: normalized.invalidReasons}
        });
        entry.enabled = false;
        entry.enabledSource = 'securityPolicy';
        entry.disabledReason = `invalid-manifest: ${normalized.invalidReasons[0]}`;
      }

      const requirementError = checkVisibilityRequirement(entry.id, entry.declaredVisibility, entry.grantedVisibility);
      if(requirementError) {
        diagnostics.push({
          code: 'visibility-denied',
          severity: 'error',
          pluginId: entry.id,
          layer: 'securityPolicy',
          message: requirementError.message,
          details: {kind: 'requirement', declared: entry.declaredVisibility, granted: entry.grantedVisibility}
        });
        entry.enabled = false;
        entry.enabledSource = 'securityPolicy';
        entry.disabledReason = `visibility-denied: requires ${entry.declaredVisibility}, host grants ${entry.grantedVisibility}`;
      }

      const identity = {id: entry.id, visibility: entry.effectiveVisibility};
      const deniedInject = normalized.inject
        .map((token) => checkServiceAccess(identity, token, options.serviceVisibility, 'access'))
        .filter((result) => !result.allowed);
      for(const result of deniedInject) {
        diagnostics.push({
          code: 'visibility-denied',
          severity: 'error',
          pluginId: entry.id,
          layer: 'securityPolicy',
          message: result.reason!,
          details: {kind: 'service', action: 'inject', service: result.service, serviceVisibility: result.serviceVisibility, pluginVisibility: result.pluginVisibility}
        });
      }
      if(deniedInject.length) {
        const first = deniedInject[0];
        entry.enabled = false;
        entry.enabledSource = 'securityPolicy';
        entry.disabledReason = `visibility-denied: service "${first.service}" (${first.serviceVisibility}) not visible to ${entry.effectiveVisibility}`;
      }

      const deniedProvide = normalized.provides
        .map((token) => checkServiceAccess(identity, token, options.serviceVisibility, 'provide'))
        .filter((result) => !result.allowed);
      for(const result of deniedProvide) {
        diagnostics.push({
          code: 'visibility-denied',
          severity: 'error',
          pluginId: entry.id,
          layer: 'securityPolicy',
          message: result.reason!,
          details: {kind: 'service', action: 'provide', service: result.service, serviceVisibility: result.serviceVisibility, pluginVisibility: result.pluginVisibility}
        });
      }
      if(deniedProvide.length) {
        const first = deniedProvide[0];
        entry.enabled = false;
        entry.enabledSource = 'securityPolicy';
        entry.disabledReason = `visibility-denied: cannot provide "${first.service}" (${first.serviceVisibility}) at ${entry.effectiveVisibility}`;
      }

      if(normalized.apiVersion && !satisfiesVersionRange(hostVersion, normalized.apiVersion)) {
        diagnostics.push({
          code: 'version-mismatch',
          severity: 'error',
          pluginId: entry.id,
          layer: 'securityPolicy',
          message: `Plugin "${entry.id}" requires host API ${normalized.apiVersion}, host provides ${hostVersion}`,
          details: {apiVersion: normalized.apiVersion, hostVersion}
        });
        entry.enabled = false;
        entry.enabledSource = 'securityPolicy';
        entry.disabledReason = `version-mismatch: apiVersion ${normalized.apiVersion} vs host ${hostVersion}`;
      }
    }

    // Explicit plugin-id dependencies and versions.
    for(const entry of entries.values()) {
      for(const [depId, range] of Object.entries(entry.normalized.dependencies)) {
        const dependency = entries.get(depId);
        if(!dependency) {
          diagnostics.push({
            code: 'missing-dependency',
            severity: 'error',
            pluginId: entry.id,
            layer: 'securityPolicy',
            message: `Plugin "${entry.id}" depends on missing plugin "${depId}" (${range})`,
            details: {dependency: depId, range}
          });
          entry.enabled = false;
          entry.enabledSource = 'securityPolicy';
          entry.disabledReason = `missing-dependency: ${depId}`;
          continue;
        }
        if(!dependency.enabled) {
          diagnostics.push({
            code: 'missing-dependency',
            severity: 'warning',
            pluginId: entry.id,
            layer: 'securityPolicy',
            message: `Plugin "${entry.id}" depends on disabled plugin "${depId}"`,
            details: {dependency: depId, range, disabledReason: dependency.disabledReason}
          });
          entry.enabled = false;
          entry.enabledSource = 'securityPolicy';
          entry.disabledReason = `dependency-disabled: ${depId}`;
          continue;
        }
        if(!satisfiesVersionRange(dependency.normalized.version, range)) {
          diagnostics.push({
            code: 'version-mismatch',
            severity: 'error',
            pluginId: entry.id,
            layer: 'securityPolicy',
            message: `Plugin "${entry.id}" requires "${depId}" ${range}, but found ${dependency.normalized.version}`,
            details: {dependency: depId, range, version: dependency.normalized.version}
          });
          entry.enabled = false;
          entry.enabledSource = 'securityPolicy';
          entry.disabledReason = `version-mismatch: ${depId} ${range} (found ${dependency.normalized.version})`;
        }
      }
    }

    // Required plugins cannot be disabled by config layers or safe mode.
    for(const entry of entries.values()) {
      if(!entry.normalized.required || entry.enabled) continue;
      const reason = entry.disabledReason ?? 'disabled';
      if(reason.startsWith('config:') || reason === 'safe-mode') {
        entry.enabled = true;
        entry.enabledSource = 'securityPolicy';
        entry.disabledReason = undefined;
        diagnostics.push({
          code: 'required-overridden',
          severity: 'warning',
          pluginId: entry.id,
          layer: 'securityPolicy',
          message: `Required plugin "${entry.id}" cannot be disabled (attempted via ${reason}); kept enabled`,
          details: {attemptedReason: reason}
        });
      }
    }

    // Cycle detection over explicit dependencies + provided service tokens.
    const cycleResult = findCycles(entries);
    for(const cycle of cycleResult.cycles) {
      cycles.push(cycle);
      const label = cycle.join(' -> ');
      diagnostics.push({
        code: 'dependency-cycle',
        severity: 'error',
        pluginId: cycle[0],
        layer: 'securityPolicy',
        message: `Dependency cycle detected: ${label}`,
        details: {cycle}
      });
      for(const id of new Set(cycle)) {
        const member = entries.get(id);
        if(!member) continue;
        member.enabled = false;
        member.enabledSource = 'securityPolicy';
        member.disabledReason = `dependency-cycle: ${label}`;
      }
    }
    if(cycleResult.cycles.length) {
      // Propagate disabled dependencies to plugins that explicitly require them.
      let changed = true;
      while(changed) {
        changed = false;
        for(const entry of entries.values()) {
          if(!entry.enabled) continue;
          for(const depId of Object.keys(entry.normalized.dependencies)) {
            const dependency = entries.get(depId);
            if(dependency && !dependency.enabled) {
              entry.enabled = false;
              entry.enabledSource = 'securityPolicy';
              entry.disabledReason = `dependency-disabled: ${depId}`;
              diagnostics.push({
                code: 'missing-dependency',
                severity: 'warning',
                pluginId: entry.id,
                layer: 'securityPolicy',
                message: `Plugin "${entry.id}" disabled because dependency "${depId}" is disabled (${dependency.disabledReason})`,
                details: {dependency: depId}
              });
              changed = true;
              break;
            }
          }
        }
      }
    }
  }

  // Build adjacency + final order over enabled plugins.
  const adjacency = new Map<string, string[]>();
  const providersByToken = new Map<string, string[]>();
  for(const entry of entries.values()) {
    for(const token of entry.normalized.provides) {
      const list = providersByToken.get(token) ?? [];
      list.push(entry.id);
      providersByToken.set(token, list);
    }
  }
  for(const entry of entries.values()) {
    const deps = new Set<string>();
    for(const depId of Object.keys(entry.normalized.dependencies)) {
      if(entries.has(depId)) deps.add(depId);
    }
    for(const token of entry.normalized.inject) {
      for(const providerId of providersByToken.get(token) ?? []) deps.add(providerId);
    }
    adjacency.set(entry.id, [...deps]);
  }
  const orderedEnabled = computeOrder(entries, adjacency);
  const enabledIdSet = new Set(orderedEnabled);

  const pluginsOut: Record<string, ResolvedPluginPlanEntry> = {};
  const disabled: Record<string, string> = {};
  const versions: Record<string, string> = {};
  const configOut: Record<string, PluginConfig> = {};
  const configSourcesOut: Record<string, Record<string, ConfigSource>> = {};
  const cyclesOut = urlDisabledAll ? [] : cycles;

  for(const entry of entries.values()) {
    const enabled = !urlDisabledAll && entry.enabled;
    if(!enabled) {
      disabled[entry.id] = entry.disabledReason ?? 'disabled';
    }
    versions[entry.id] = entry.normalized.version;
    configOut[entry.id] = deepCloneConfig(entry.config);
    configSourcesOut[entry.id] = {...entry.configSources};
    pluginsOut[entry.id] = {
      id: entry.id,
      name: entry.normalized.name,
      version: entry.normalized.version,
      order: entry.normalized.order,
      enabled,
      required: entry.normalized.required,
      visibility: entry.effectiveVisibility,
      declaredVisibility: entry.declaredVisibility,
      grantedVisibility: entry.grantedVisibility,
      inject: [...entry.normalized.inject],
      provides: [...entry.normalized.provides],
      dependencies: {...entry.normalized.dependencies},
      apiVersion: entry.normalized.apiVersion,
      config: deepCloneConfig(entry.config),
      configSources: {...entry.configSources},
      enabledSource: enabled ? (entry.enabledSource ?? 'buildDefaults') : (entry.enabledSource ?? 'securityPolicy'),
      disabledReason: enabled ? undefined : (entry.disabledReason ?? 'disabled')
    };
  }

  const layers = CONFIG_MERGE_ORDER.filter((layer) => applied.has(layer));
  const plan: ResolvedPluginPlan = {
    kernelEnabled: !urlDisabledAll,
    safeMode: safeModeActive,
    fallback: urlDisabledAll ? 'plugins=0' : (safeModeActive ? 'safe-mode' : undefined),
    profile: typeof profileName === 'string' ? profileName : 'standard',
    bundles: appliedBundles,
    layers,
    enabled: orderedEnabled,
    disabled,
    order: orderedEnabled,
    versions,
    config: configOut,
    configSources: configSourcesOut,
    plugins: pluginsOut,
    diagnostics,
    cycles: cyclesOut
  };

  // Defensive: ensure enabled list only contains enabled entries.
  plan.enabled = plan.enabled.filter((id) => enabledIdSet.has(id) && pluginsOut[id]?.enabled);
  plan.order = plan.enabled;
  return plan;
}

export function formatPlanDiagnostics(plan: ResolvedPluginPlan): string {
  if(!plan.diagnostics.length) return '';
  return plan.diagnostics
    .map((diagnostic) => `[${diagnostic.severity}] ${diagnostic.code}${diagnostic.pluginId ? ` (${diagnostic.pluginId})` : ''}: ${diagnostic.message}`)
    .join('\n');
}

export function planToConfigRows(plan: ResolvedPluginPlan): PluginConfigEntry[] {
  return Object.keys(plan.versions).map((id) => {
    const entry = plan.plugins[id];
    return {
      id,
      enabled: !!entry?.enabled,
      disabled: !entry?.enabled,
      config: deepCloneConfig(plan.config[id] ?? {})
    };
  });
}

