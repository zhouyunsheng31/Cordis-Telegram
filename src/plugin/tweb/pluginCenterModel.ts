/*
 * P3b Plugin Center model (pure data + actions, no Solid imports).
 *
 * Turns the plugin host's live plugin list + ResolvedPluginPlan + P2b
 * external runtime into one serializable view model for the settings panel,
 * and exposes explicit action helpers:
 *  - persisted enable/disable through the normal config patch / plan layers
 *    (`localStorage['tweb.plugins.config']`, host.refreshPlan)
 *  - reload
 *  - external permission grant / revoke (Capability Broker, explicit clicks)
 *  - local external package install (always grantedPermissions: []) / uninstall
 */

import type {PluginInfo} from '../types';
import type {PluginDiagnostic, ResolvedPluginPlan} from '../plan';
import {DOMAIN_PLUGIN_IDS} from '../plugins/domains/ids';
import {EXTERNAL_CAPABILITY_CATALOG} from '../sdk/external/permissions';
import {getActivePluginHost} from '../runtime';
import type {ExternalPermission} from '../sdk/external/types';

export type PluginCenterGroup = 'core' | 'service' | 'domain' | 'renderer' | 'ui' | 'external' | 'other';

export type PluginCenterEntry = {
  id: string;
  name: string;
  version: string;
  description: string;
  group: PluginCenterGroup;
  external: boolean;
  enabled: boolean;
  state: string;
  stateCode: number;
  required: boolean;
  visibility: string;
  declaredVisibility: string;
  grantedVisibility: string;
  tags: string[];
  error?: string;
  missing?: string[];
  disabledReason?: string;
  planEnabled: boolean;
  enabledSource?: string;
  configSources: Record<string, string>;
  loadCount: number;
  config: Record<string, any>;
};

export type ExternalPermissionView = {
  permission: string;
  required: boolean;
  declared: boolean;
  granted: boolean;
  label: string;
  description: string;
  risk: string;
};

export type ExternalPluginCenterEntry = {
  id: string;
  name: string;
  version: string;
  active: boolean;
  enabled: boolean;
  state: string;
  error?: string;
  transport?: string;
  lastError?: string;
  installedAt?: number;
  origin: string;
  verification: string;
  verificationReason?: string;
  packageHash?: string;
  permissions: ExternalPermissionView[];
  requiredPermissions: string[];
  optionalPermissions: string[];
  grantedPermissions: string[];
  commandCount: number;
  rendererCount: number;
  uiContributionCount: number;
};

export type PluginCenterDiagnostic = {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  pluginId?: string;
  layer?: string;
};

export type PluginCenterState = {
  kernelActive: boolean;
  kernelEnabled: boolean;
  safeMode: boolean;
  fallback?: string;
  profile: string;
  bundles: string[];
  layers: string[];
  diagnostics: PluginCenterDiagnostic[];
  cycles: string[][];
  counts: {
    total: number;
    builtin: number;
    external: number;
    enabled: number;
    disabled: number;
    error: number;
  };
  plugins: PluginCenterEntry[];
  builtin: PluginCenterEntry[];
  external: ExternalPluginCenterEntry[];
};

export type PluginCenterActionResult = {
  ok: boolean;
  error?: string;
  granted?: string[];
};

const DOMAIN_IDS = new Set<string>(DOMAIN_PLUGIN_IDS as readonly string[]);

function safe<T>(fn: () => T, fallback: T): T {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

export function errorMessage(error: unknown): string {
  if(error instanceof Error) return error.message || error.name;
  if(typeof error === 'object' && error && typeof (error as any).message === 'string') {
    return (error as any).message;
  }
  try {
    return String(error);
  } catch {
    return 'unknown error';
  }
}

export function classifyPluginGroup(info: PluginInfo, external: boolean): PluginCenterGroup {
  if(external) return 'external';
  const id = info.id;
  if(id === 'app-bridge') return 'core';
  if(id.startsWith('ui.')) return 'ui';
  if(DOMAIN_IDS.has(id)) return 'domain';
  if(info.tags?.includes('message-renderer')) return 'renderer';
  if(id.startsWith('svc.') || info.tags?.includes('app-service') || info.tags?.includes('service')) return 'service';
  return 'other';
}

function toCenterEntry(info: PluginInfo, plan: ResolvedPluginPlan | undefined, external: boolean): PluginCenterEntry {
  const planEntry = plan?.plugins?.[info.id];
  const configSources = safe(() => ({...(plan?.configSources?.[info.id] ?? {})}), {});
  return {
    id: info.id,
    name: info.name,
    version: info.version,
    description: info.description ?? '',
    group: classifyPluginGroup(info, external),
    external,
    enabled: !!info.enabled,
    state: info.state,
    stateCode: info.stateCode,
    required: !!info.required,
    visibility: info.visibility,
    declaredVisibility: info.declaredVisibility,
    grantedVisibility: info.grantedVisibility,
    tags: [...(info.tags ?? [])],
    ...(info.error ? {error: info.error} : {}),
    ...(info.missing?.length ? {missing: [...info.missing]} : {}),
    ...(planEntry?.disabledReason ?? info.disabledReason ? {disabledReason: planEntry?.disabledReason ?? info.disabledReason} : {}),
    planEnabled: !!planEntry?.enabled,
    ...(planEntry?.enabledSource ? {enabledSource: planEntry.enabledSource} : {}),
    configSources,
    loadCount: info.loadCount ?? 0,
    config: safe(() => ({...(info.config ?? {})}), {})
  };
}

function externalEntry(adapter: any, info: PluginInfo | undefined): ExternalPluginCenterEntry {
  const manifest = adapter?.manifest ?? {};
  const record = adapter?.installRecord ?? {};
  const permissions = adapter?.permissions ?? {};
  const required = new Set<string>([
    ...(Array.isArray(manifest.permissions) ? manifest.permissions : record.declaredPermissions ?? [])
  ].map(String));
  const optional = new Set<string>([
    ...(Array.isArray(manifest.optionalPermissions) ? manifest.optionalPermissions : record.optionalPermissions ?? [])
  ].map(String));
  const granted = new Set<string>([
    ...(Array.isArray(permissions.granted) ? permissions.granted : record.grantedPermissions ?? [])
  ].map(String));
  const declaredList = [...new Set<string>([
    ...required,
    ...optional,
    ...(Array.isArray(permissions.declared) ? permissions.declared : [])
  ])];
  const permissionViews: ExternalPermissionView[] = declaredList.map((permission) => {
    const descriptor = (EXTERNAL_CAPABILITY_CATALOG as any)[permission];
    return {
      permission,
      required: required.has(permission),
      declared: true,
      granted: granted.has(permission),
      label: descriptor?.label ?? permission,
      description: descriptor?.description ?? '未在能力目录中声明的能力（将被拒绝）',
      risk: descriptor?.risk ?? 'unknown'
    };
  });
  const origin = record.origin ?? adapter?.origin ?? {kind: 'local'};
  const verification = record.verification ?? {status: 'unverified'};
  const error = info?.error ?? adapter?.lastError?.message;
  return {
    id: String(adapter?.pluginId ?? manifest.id ?? ''),
    name: String(adapter?.name ?? manifest.name ?? adapter?.pluginId ?? ''),
    version: String(adapter?.version ?? manifest.version ?? '0.0.0'),
    active: !!adapter?.active,
    enabled: !!info?.enabled,
    state: info?.state ?? (adapter?.active ? 'active' : 'disabled'),
    ...(error ? {error} : {}),
    ...(adapter?.transport ? {transport: adapter.transport} : {}),
    ...(adapter?.lastError?.message ? {lastError: adapter.lastError.message} : {}),
    ...(typeof record.installedAt === 'number' ? {installedAt: record.installedAt} : {}),
    origin: typeof origin === 'string' ? origin : String(origin?.kind ?? 'local') + (origin?.label ? `:${origin.label}` : ''),
    verification: String(verification.status ?? 'unverified'),
    ...(verification.reason ? {verificationReason: String(verification.reason)} : {}),
    ...(record.packageHash ? {packageHash: String(record.packageHash)} : {}),
    permissions: permissionViews,
    requiredPermissions: [...required],
    optionalPermissions: [...optional],
    grantedPermissions: [...granted],
    commandCount: Array.isArray(adapter?.commands) ? adapter.commands.length : 0,
    rendererCount: Array.isArray(adapter?.renderers) ? adapter.renderers.length : 0,
    uiContributionCount: Array.isArray(adapter?.uiContributions) ? adapter.uiContributions.length : 0
  };
}

export function collectPluginCenterState(hostOverride?: any): PluginCenterState {
  const host = hostOverride ?? getActivePluginHost();
  const kernelActive = !!(host && typeof host.list === 'function' && typeof host.getPlan === 'function');
  let plan: ResolvedPluginPlan | undefined;
  let infos: PluginInfo[] = [];
  let adapters: any[] = [];
  if(kernelActive) {
    plan = safe(() => host.getPlan(), undefined as any);
    infos = safe(() => host.list() as PluginInfo[], []);
    adapters = safe(() => {
      const runtime = typeof host.getExternalRuntime === 'function' ? host.getExternalRuntime() : undefined;
      return Array.isArray(runtime?.list?.()) ? runtime.list() : [];
    }, []);
  }
  const externalIds = new Set<string>(adapters.map((adapter) => String(adapter?.pluginId ?? '')));
  const infoById = new Map(infos.map((info) => [info.id, info]));
  const plugins = infos.map((info) => toCenterEntry(info, plan, externalIds.has(info.id)));
  const external = adapters.map((adapter) => externalEntry(adapter, infoById.get(String(adapter?.pluginId ?? ''))));
  const builtin = plugins.filter((entry) => !entry.external);
  const diagnostics: PluginCenterDiagnostic[] = (plan?.diagnostics ?? []).map((diagnostic: PluginDiagnostic) => ({
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.pluginId ? {pluginId: diagnostic.pluginId} : {}),
    ...(diagnostic.layer ? {layer: diagnostic.layer} : {})
  }));
  const enabled = plugins.filter((entry) => entry.enabled).length;
  const errorCount = plugins.filter((entry) => !!entry.error || entry.state === 'failed').length;
  return {
    kernelActive,
    kernelEnabled: kernelActive ? !!plan?.kernelEnabled : false,
    safeMode: !!plan?.safeMode,
    ...(plan?.fallback ? {fallback: plan.fallback} : {}),
    profile: plan?.profile ?? 'standard',
    bundles: [...(plan?.bundles ?? [])],
    layers: [...(plan?.layers ?? [])],
    diagnostics,
    cycles: (plan?.cycles ?? []).map((cycle) => [...cycle]),
    counts: {
      total: plugins.length,
      builtin: builtin.length,
      external: external.length,
      enabled,
      disabled: Math.max(0, plugins.length - enabled),
      error: errorCount
    },
    plugins,
    builtin,
    external
  };
}

/* -------------------------------------------------------------------------- */
/* Actions                                                                     */
/* -------------------------------------------------------------------------- */

export async function setPluginEnabledState(
  host: any,
  pluginId: string,
  enabled: boolean
): Promise<PluginCenterActionResult> {
  if(!host || typeof host.setPluginEnabled !== 'function') {
    return {ok: false, error: 'plugin host is unavailable'};
  }
  const info: PluginInfo | undefined = safe(() => host.getPluginInfo?.(pluginId), undefined);
  if(!info) return {ok: false, error: `unknown plugin "${pluginId}"`};
  if(info.required && !enabled) {
    return {ok: false, error: `Required plugin "${pluginId}" cannot be disabled`};
  }
  try {
    await host.setPluginEnabled(pluginId, !!enabled);
    return {ok: true};
  } catch(error) {
    return {ok: false, error: errorMessage(error)};
  }
}

export async function reloadPluginState(host: any, pluginId: string): Promise<PluginCenterActionResult> {
  if(!host || typeof host.reload !== 'function') {
    return {ok: false, error: 'plugin host is unavailable'};
  }
  const info: PluginInfo | undefined = safe(() => host.getPluginInfo?.(pluginId), undefined);
  if(!info) return {ok: false, error: `unknown plugin "${pluginId}"`};
  if(!info.enabled) return {ok: false, error: `plugin "${pluginId}" is disabled`};
  try {
    const result = await host.reload(pluginId);
    return result === false ? {ok: false, error: `plugin "${pluginId}" failed to reload`} : {ok: true};
  } catch(error) {
    return {ok: false, error: errorMessage(error)};
  }
}

function externalRuntimeOf(host: any): any {
  if(!host) return undefined;
  try {
    return typeof host.getExternalRuntime === 'function' ? host.getExternalRuntime() : host.externalRuntime;
  } catch {
    return undefined;
  }
}

export async function grantExternalPermission(
  host: any,
  pluginId: string,
  permission: ExternalPermission
): Promise<PluginCenterActionResult> {
  const runtime = externalRuntimeOf(host);
  if(!runtime || typeof runtime.grant !== 'function') return {ok: false, error: 'external runtime is unavailable'};
  try {
    const granted: string[] = await runtime.grant(pluginId, [permission]);
    return {ok: true, granted};
  } catch(error) {
    return {ok: false, error: errorMessage(error)};
  }
}

export async function revokeExternalPermission(
  host: any,
  pluginId: string,
  permission: ExternalPermission
): Promise<PluginCenterActionResult> {
  const runtime = externalRuntimeOf(host);
  if(!runtime || typeof runtime.revoke !== 'function') return {ok: false, error: 'external runtime is unavailable'};
  try {
    const granted: string[] = await runtime.revoke(pluginId, [permission]);
    return {ok: true, granted};
  } catch(error) {
    return {ok: false, error: errorMessage(error)};
  }
}

export function parseExternalPackageJson(text: string): {ok: boolean; pkg?: any; error?: string} {
  if(typeof text !== 'string' || !text.trim()) return {ok: false, error: '请粘贴本地插件包的 JSON（{manifest, source}）'};
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch(error) {
    return {ok: false, error: `JSON 解析失败：${errorMessage(error)}`};
  }
  if(!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {ok: false, error: '插件包必须是 JSON 对象：{manifest, source}'};
  }
  if(!parsed.manifest || typeof parsed.manifest !== 'object' || Array.isArray(parsed.manifest)) {
    return {ok: false, error: '插件包缺少 manifest 对象'};
  }
  if(typeof parsed.source !== 'string' || !parsed.source) {
    return {ok: false, error: '插件包缺少入口源码 source 字符串'};
  }
  return {ok: true, pkg: parsed};
}

export async function installExternalPackage(
  host: any,
  rawPackage: any
): Promise<PluginCenterActionResult & {pluginId?: string}> {
  const runtime = externalRuntimeOf(host);
  if(!runtime || typeof runtime.installPackage !== 'function') {
    return {ok: false, error: 'external runtime is unavailable'};
  }
  try {
    const adapter = await runtime.installPackage(rawPackage, {grantedPermissions: []});
    return {ok: true, pluginId: adapter?.pluginId};
  } catch(error) {
    return {ok: false, error: errorMessage(error)};
  }
}

export async function uninstallExternalPackage(host: any, pluginId: string): Promise<PluginCenterActionResult> {
  const runtime = externalRuntimeOf(host);
  if(!runtime || typeof runtime.uninstall !== 'function') {
    return {ok: false, error: 'external runtime is unavailable'};
  }
  try {
    const removed = await runtime.uninstall(pluginId);
    return removed ? {ok: true} : {ok: false, error: `unknown external plugin "${pluginId}"`};
  } catch(error) {
    return {ok: false, error: errorMessage(error)};
  }
}
