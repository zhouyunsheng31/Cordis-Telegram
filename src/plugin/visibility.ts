/*
 * Service / plugin visibility policy (P1.5).
 *
 * Three tiers, from most privileged to least:
 *   internal (0)  kernel + core bridge (rootScope/managers/events/lang/...)
 *   trusted  (1)  built-in domain services (app.storage/network/.../messages)
 *   external (2)  narrow plugin-facing APIs (messageRenderers, a2ui, ...)
 *
 * A plugin at tier P may access a service at tier S iff rank(S) >= rank(P).
 * External plugins therefore cannot inject or read trusted/internal services.
 *
 * The plugin manifest declares its visibility *requirement*; the host passes
 * the actual *grant* when registering a plugin (`registerPlugin(plugin, grant)`
 * or `defaultPluginVisibility`). A requirement more privileged than the grant
 * is rejected; the effective tier is the stricter of the two, so a manifest
 * can never self-upgrade.
 */

import type {ServiceVisibility} from './types';
import {APP_SERVICE_DEFINITIONS, DOMAIN_SERVICE_DEFINITIONS, FINE_DOMAIN_DEFINITIONS, P5E_DOMAIN_DEFINITIONS} from './services/defs';

export const SERVICE_VISIBILITY_TIERS: readonly ServiceVisibility[] = ['internal', 'trusted', 'external'];

const VISIBILITY_RANK: Record<ServiceVisibility, number> = {
  internal: 0,
  trusted: 1,
  external: 2
};

export const DEFAULT_SERVICE_VISIBILITY: ServiceVisibility = 'trusted';
export const DEFAULT_PLUGIN_VISIBILITY: ServiceVisibility = 'trusted';

export function isServiceVisibility(value: any): value is ServiceVisibility {
  return value === 'internal' || value === 'trusted' || value === 'external';
}

export function normalizeServiceVisibility(value: any, fallback: ServiceVisibility = DEFAULT_SERVICE_VISIBILITY): ServiceVisibility {
  return isServiceVisibility(value) ? value : fallback;
}

export function visibilityRank(value: ServiceVisibility): number {
  return VISIBILITY_RANK[value] ?? VISIBILITY_RANK.trusted;
}

/** Rank comparison: is `value` at least as privileged as `minimum`? */
export function isVisibilityAtLeast(value: ServiceVisibility, minimum: ServiceVisibility): boolean {
  return visibilityRank(value) <= visibilityRank(minimum);
}

/** True when a plugin at `pluginVisibility` may access a service at `serviceVisibility`. */
export function isServiceVisibleTo(serviceVisibility: ServiceVisibility, pluginVisibility: ServiceVisibility): boolean {
  return visibilityRank(serviceVisibility) >= visibilityRank(pluginVisibility);
}

/** Stricter (least-privileged) of two tiers. */
export function stricterVisibility(left: ServiceVisibility, right: ServiceVisibility): ServiceVisibility {
  return visibilityRank(left) >= visibilityRank(right) ? left : right;
}

/** True when the plugin requirement asks for more privilege than the host grant. */
export function isRequirementAboveGrant(requirement: ServiceVisibility, grant: ServiceVisibility): boolean {
  return visibilityRank(requirement) < visibilityRank(grant);
}

/** Effective tier of a plugin: stricter of declared requirement and host grant. */
export function effectivePluginVisibility(declared: ServiceVisibility, granted: ServiceVisibility): ServiceVisibility {
  return stricterVisibility(declared, granted);
}

const LEGACY_INTERNAL_TOKENS = [
  'app.rootScope',
  'app.managers',
  'app.peers',
  'app.events',
  'app.lang',
  'app.stickers',
  'app.notifications',
  'app.calls',
  'app.stories',
  'app.theme',
  'app.drafts',
  'tg.rootScope',
  'tg.managers',
  'tg.events',
  'tg.lang'
];

const KERNEL_SERVICE_VISIBILITY: Record<string, ServiceVisibility> = {
  // Cordis / kernel internals
  events: 'internal',
  logger: 'internal',
  reflect: 'internal',
  registry: 'internal',
  fiber: 'internal',
  std: 'internal',
  pluginManager: 'internal',
  // External-safe plugin extension points
  messageRenderers: 'external',
  uiContributions: 'external',
  a2ui: 'external',
  // Kernel-owned raw UI slot registry (native render callbacks, trusted+)
  uiSlots: 'trusted'
};

const BUILTIN_SERVICE_VISIBILITY: Record<string, ServiceVisibility> = (() => {
  const map: Record<string, ServiceVisibility> = {...KERNEL_SERVICE_VISIBILITY};
  for(const token of LEGACY_INTERNAL_TOKENS) map[token] = 'internal';
  for(const definition of APP_SERVICE_DEFINITIONS) {
    map[definition.token] = definition.visibility ?? 'trusted';
  }
  for(const definition of DOMAIN_SERVICE_DEFINITIONS) {
    map[definition.token] = definition.visibility ?? 'trusted';
  }
  for(const definition of FINE_DOMAIN_DEFINITIONS) {
    map[definition.token] = definition.visibility ?? 'trusted';
  }
  for(const definition of P5E_DOMAIN_DEFINITIONS) {
    map[definition.token] = definition.visibility ?? 'trusted';
  }
  return map;
})();

export type ServiceVisibilityOverrides = Record<string, ServiceVisibility>;

/**
 * Classify a service token.
 * Order: host override -> built-in map (legacy internal, domain defs trusted,
 * kernel external APIs) -> unknown default `trusted` (never external by
 * accident; internal sensitive services must be classified explicitly).
 */
export function getServiceVisibility(token: string, overrides?: ServiceVisibilityOverrides): ServiceVisibility {
  if(overrides && isServiceVisibility(overrides[token])) return overrides[token];
  if(isServiceVisibility(BUILTIN_SERVICE_VISIBILITY[token])) return BUILTIN_SERVICE_VISIBILITY[token];
  return DEFAULT_SERVICE_VISIBILITY;
}

export function listServiceVisibilities(overrides?: ServiceVisibilityOverrides): Record<string, ServiceVisibility> {
  const result: Record<string, ServiceVisibility> = {...BUILTIN_SERVICE_VISIBILITY};
  if(overrides) {
    for(const [token, visibility] of Object.entries(overrides)) {
      if(isServiceVisibility(visibility)) result[token] = visibility;
    }
  }
  return result;
}

export type VisibilityViolationCode =
  | 'VISIBILITY_REQUIREMENT_UNSATISFIED'
  | 'VISIBILITY_SERVICE_DENIED'
  | 'VISIBILITY_PROVIDE_DENIED'
  | 'VISIBILITY_EVENT_DENIED'
  | 'VISIBILITY_UI_DENIED';

export class PluginVisibilityError extends Error {
  code: VisibilityViolationCode;
  pluginId?: string;
  service?: string;
  event?: string;
  declaredVisibility?: ServiceVisibility;
  grantedVisibility?: ServiceVisibility;
  pluginVisibility?: ServiceVisibility;
  serviceVisibility?: ServiceVisibility;
  requiredVisibility?: ServiceVisibility;
  details?: Record<string, any>;

  constructor(message: string, details: {
    code: VisibilityViolationCode;
    pluginId?: string;
    service?: string;
    event?: string;
    declaredVisibility?: ServiceVisibility;
    grantedVisibility?: ServiceVisibility;
    pluginVisibility?: ServiceVisibility;
    serviceVisibility?: ServiceVisibility;
    requiredVisibility?: ServiceVisibility;
    details?: Record<string, any>;
  }) {
    super(message);
    this.name = 'PluginVisibilityError';
    this.code = details.code;
    this.pluginId = details.pluginId;
    this.service = details.service;
    this.event = details.event;
    this.declaredVisibility = details.declaredVisibility;
    this.grantedVisibility = details.grantedVisibility;
    this.pluginVisibility = details.pluginVisibility;
    this.serviceVisibility = details.serviceVisibility;
    this.requiredVisibility = details.requiredVisibility;
    this.details = details.details;
  }
}

export type PluginIdentity = {
  id: string;
  visibility: ServiceVisibility;
};

export type ServiceAccessResult = {
  allowed: boolean;
  pluginId: string;
  pluginVisibility: ServiceVisibility;
  service: string;
  serviceVisibility: ServiceVisibility;
  reason?: string;
  error?: PluginVisibilityError;
};

export function checkServiceAccess(
  plugin: PluginIdentity,
  serviceToken: string,
  overrides?: ServiceVisibilityOverrides,
  action: 'access' | 'provide' = 'access'
): ServiceAccessResult {
  const serviceVisibility = getServiceVisibility(serviceToken, overrides);
  const pluginVisibility = plugin.visibility;
  const allowed = isServiceVisibleTo(serviceVisibility, pluginVisibility);
  if(allowed) {
    return {allowed: true, pluginId: plugin.id, pluginVisibility, service: serviceToken, serviceVisibility};
  }
  const verb = action === 'provide' ? 'provide' : 'access';
  const message = action === 'provide' ?
    `Plugin "${plugin.id}" (visibility: ${pluginVisibility}) cannot provide service "${serviceToken}" (visibility: ${serviceVisibility}); requires ${serviceVisibility} visibility` :
    `Plugin "${plugin.id}" (visibility: ${pluginVisibility}) cannot access service "${serviceToken}" (visibility: ${serviceVisibility}); requires ${serviceVisibility} visibility`;
  const error = new PluginVisibilityError(message, {
    code: action === 'provide' ? 'VISIBILITY_PROVIDE_DENIED' : 'VISIBILITY_SERVICE_DENIED',
    pluginId: plugin.id,
    service: serviceToken,
    pluginVisibility,
    serviceVisibility,
    requiredVisibility: serviceVisibility,
    details: {action: verb}
  });
  return {
    allowed: false,
    pluginId: plugin.id,
    pluginVisibility,
    service: serviceToken,
    serviceVisibility,
    reason: message,
    error
  };
}

export function assertServiceAccess(
  plugin: PluginIdentity,
  serviceToken: string,
  overrides?: ServiceVisibilityOverrides,
  action: 'access' | 'provide' = 'access'
): void {
  const result = checkServiceAccess(plugin, serviceToken, overrides, action);
  if(!result.allowed) throw result.error;
}

export function checkVisibilityRequirement(
  pluginId: string,
  declared: ServiceVisibility,
  granted: ServiceVisibility
): PluginVisibilityError | undefined {
  if(!isRequirementAboveGrant(declared, granted)) return undefined;
  const message = `Plugin "${pluginId}" requires ${declared} visibility but host grants ${granted}`;
  return new PluginVisibilityError(message, {
    code: 'VISIBILITY_REQUIREMENT_UNSATISFIED',
    pluginId,
    declaredVisibility: declared,
    grantedVisibility: granted,
    pluginVisibility: effectivePluginVisibility(declared, granted),
    requiredVisibility: declared,
    details: {declared, granted}
  });
}
