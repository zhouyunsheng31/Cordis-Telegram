/*
 * Plugin config tree (profile / bundle / patch in miniature).
 *
 * A config tree is an ordered list of rows:
 *   {id: 'markdown', enabled: true, config: {breaks: true}}
 *
 * Layers, applied in order:
 *   1. DEFAULT_PLUGIN_CONFIG (built-in bundle)
 *   2. window.__TWEB_PLUGIN_CONFIG__ (profile injected by host/page)
 *   3. localStorage['tweb.plugins.config'] (user patch, editable from console)
 *   4. options.overrides (tests / embedders)
 *   5. URL `?plugins=` (filter: all, 0, or comma-separated ids)
 *
 * The host merges each plugin's manifest.defaultConfig under the row config.
 */

import {getPluginUrlSelection} from './flags';
import {DOMAIN_PLUGIN_IDS} from './plugins/domains/ids';
import {FINE_DOMAIN_PLUGIN_IDS} from './plugins/domains/fineIds';
import {P5E_DOMAIN_PLUGIN_IDS} from './plugins/domains/p5eIds';
import {UI_PLUGIN_IDS} from './plugins/ui/ids';
import {EXTRA_RENDERER_PLUGIN_IDS} from './plugins/renderers/ids';
import type {PluginConfig, PluginConfigEntry} from './types';

export const PLUGIN_STORAGE_KEY = 'tweb.plugins.config';

export const DEFAULT_PLUGIN_CONFIG: PluginConfigEntry[] = [
  {id: 'app-bridge', enabled: true, config: {}},
  {id: 'svc.storage', enabled: true, config: {}},
  {id: 'svc.network', enabled: true, config: {}},
  {id: 'svc.state', enabled: true, config: {}},
  {id: 'svc.settings', enabled: true, config: {}},
  {id: 'svc.account', enabled: true, config: {}},
  {id: 'svc.users', enabled: true, config: {}},
  {id: 'svc.chats', enabled: true, config: {}},
  {id: 'svc.messages', enabled: true, config: {}},
  {id: 'svc.files', enabled: true, config: {}},
  {id: 'markdown', enabled: true, config: {}},
  {id: 'latex', enabled: true, config: {}},
  {id: 'a2ui', enabled: true, config: {}},
  ...EXTRA_RENDERER_PLUGIN_IDS.map((id) => ({id, enabled: true, config: {}})),
  ...DOMAIN_PLUGIN_IDS.map((id) => ({id, enabled: true, config: {}})),
  ...FINE_DOMAIN_PLUGIN_IDS.map((id) => ({id, enabled: true, config: {}})),
  ...P5E_DOMAIN_PLUGIN_IDS.map((id) => ({id, enabled: true, config: {}})),
  ...UI_PLUGIN_IDS.map((id) => ({id, enabled: true, config: {}}))
];

export type ConfigInput = PluginConfigEntry[] | Record<string, boolean | PluginConfig | PluginConfigEntry> | undefined;

function normalizeOne(id: string, value: any): PluginConfigEntry {
  if(typeof value === 'boolean') return {id, enabled: value, config: {}};
  if(value && typeof value === 'object') {
    if('enabled' in value || 'disabled' in value || 'config' in value) {
      const entry: PluginConfigEntry = {id};
      if(typeof value.enabled === 'boolean') entry.enabled = value.enabled;
      if(typeof value.disabled === 'boolean') entry.disabled = value.disabled;
      if(value.config && typeof value.config === 'object') entry.config = {...value.config};
      return entry;
    }
    return {id, enabled: true, config: {...value}};
  }
  return {id, enabled: true, config: {}};
}

export function normalizeConfigInput(input: ConfigInput): PluginConfigEntry[] {
  if(!input) return [];
  if(Array.isArray(input)) {
    return input
      .filter((row) => row && typeof row.id === 'string' && row.id)
      .map((row) => normalizeOne(row.id, row));
  }
  if(typeof input === 'object') {
    return Object.entries(input).map(([id, value]) => normalizeOne(id, value));
  }
  return [];
}

function mergeRows(base: PluginConfigEntry[], patch: PluginConfigEntry[]): PluginConfigEntry[] {
  const result: PluginConfigEntry[] = base.map((row) => ({...row, config: {...(row.config ?? {})}}));
  const indexById = new Map(result.map((row, index) => [row.id, index]));

  for(const row of patch) {
    const index = indexById.get(row.id);
    if(index === undefined) {
      indexById.set(row.id, result.length);
      result.push({...row, config: {...(row.config ?? {})}});
      continue;
    }

    const current = result[index];
    const next: PluginConfigEntry = {
      ...current,
      config: {...(current.config ?? {}), ...(row.config ?? {})}
    };
    if(row.enabled !== undefined) {
      next.enabled = row.enabled;
      delete next.disabled;
    } else if(row.disabled !== undefined) {
      next.disabled = row.disabled;
      if(row.disabled) next.enabled = false;
      else next.enabled = true;
    }
    result[index] = next;
  }

  return result;
}

function readStorageConfig(storage?: Storage): ConfigInput {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const raw = target?.getItem(PLUGIN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

const URL_INCLUDE_ALL = new Set(['all', '1', 'on', 'true', '*']);

/**
 * Apply `?plugins=` selection to config rows.
 *
 * - no filter / `all` / `1` → keep rows unchanged
 * - `0` / `off` → disable all rows
 * - `markdown,a2ui` → whitelist (existing P0 semantics)
 * - `-svc.messages` / `!svc.messages` → enable all except the listed ids
 * - `all,-svc.messages,-latex` → mixed include-all + exclusions
 */
export function applyUrlPluginFilter(rows: PluginConfigEntry[], search?: string): PluginConfigEntry[] {
  const selection = getPluginUrlSelection(search);
  if(selection === null) return rows;
  if(selection.length === 0) {
    return rows.map((row) => ({...row, enabled: false, disabled: true}));
  }

  const includes: string[] = [];
  const excludes: string[] = [];
  for(const raw of selection) {
    const part = String(raw).trim();
    if(!part) continue;
    if(part.startsWith('-') || part.startsWith('!')) {
      const id = part.slice(1).trim();
      if(id) excludes.push(id);
    } else {
      includes.push(part);
    }
  }

  const includeAll = includes.length === 0 || includes.some((id) => URL_INCLUDE_ALL.has(id.toLowerCase()));
  return rows.map((row) => {
    const enabled = (includeAll || includes.includes(row.id)) && !excludes.includes(row.id);
    return {...row, enabled, disabled: !enabled};
  });
}

export function resolvePluginConfig(options: {
  overrides?: ConfigInput;
  search?: string;
  storage?: Storage;
  includeStorage?: boolean;
  includeWindow?: boolean;
} = {}): PluginConfigEntry[] {
  let rows = mergeRows([], normalizeConfigInput(DEFAULT_PLUGIN_CONFIG));

  if(options.includeWindow !== false && typeof window !== 'undefined') {
    const pageConfig = (window as any).__TWEB_PLUGIN_CONFIG__;
    if(pageConfig) rows = mergeRows(rows, normalizeConfigInput(pageConfig));
  }

  if(options.includeStorage !== false) {
    const stored = readStorageConfig(options.storage);
    if(stored) rows = mergeRows(rows, normalizeConfigInput(stored));
  }

  if(options.overrides) {
    rows = mergeRows(rows, normalizeConfigInput(options.overrides));
  }

  return applyUrlPluginFilter(rows, options.search);
}

export function isRowEnabled(row: PluginConfigEntry): boolean {
  if(row.enabled !== undefined) return row.enabled;
  if(row.disabled !== undefined) return !row.disabled;
  return true;
}

export function rowConfig(row: PluginConfigEntry | undefined, defaults: PluginConfig = {}): PluginConfig {
  return {...defaults, ...(row?.config ?? {})};
}

export function writePluginConfigPatch(patch: PluginConfigEntry[], storage?: Storage): boolean {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if(!target) return false;
    const current = normalizeConfigInput(readStorageConfig(target));
    const merged = mergeRows(current, patch);
    target.setItem(PLUGIN_STORAGE_KEY, JSON.stringify(merged));
    return true;
  } catch {
    return false;
  }
}
