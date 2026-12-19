/*
 * Event domains (P1.5) aligned with the service visibility tiers.
 *
 * Three domains mirror DSH's session/live/cap split:
 *   session/*  persistent facts (plugin lifecycle, A2UI actions)   -> external
 *   live/*     real-time interception / policy (before-send, ...)  -> trusted
 *   cap/*      privileged capability invocations                    -> internal
 *
 * The visibility boundary is checked with the same rank rule as services:
 * an external plugin can subscribe/emit session events, a trusted plugin can
 * additionally use live events, and only internal plugins may touch cap
 * events. Legacy `tweb/*` events keep their old names and map to the same
 * domains for the guarded host API.
 */

import type {ServiceVisibility} from './types';
import {
  isServiceVisibility,
  isServiceVisibleTo,
  PluginVisibilityError,
  type PluginIdentity
} from './visibility';

export type EventDomain = 'session' | 'live' | 'cap';

export const EVENT_DOMAINS: readonly EventDomain[] = ['session', 'live', 'cap'];

export const EVENT_DOMAIN_VISIBILITY: Record<EventDomain, ServiceVisibility> = {
  session: 'external',
  live: 'trusted',
  cap: 'internal'
};

export const EVENT_DOMAIN_PREFIX: Record<EventDomain, string> = {
  session: 'session/',
  live: 'live/',
  cap: 'cap/'
};

export const EVENT_DOMAIN_DESCRIPTION: Record<EventDomain, string> = {
  session: 'Persistent facts (plugin lifecycle, A2UI actions); visible to all tiers.',
  live: 'Real-time interception/policy hooks (before-send, render-message, permission-check); trusted and internal.',
  cap: 'Privileged capability invocations (service-call, storage, network); internal only.'
};

export type EventSemantics = 'emit' | 'waterfall' | 'bail' | 'serial';

export type EventDescriptor = {
  domain: EventDomain;
  visibility: ServiceVisibility;
  semantics: EventSemantics;
  canonical?: string;
};

export const EVENT_DESCRIPTORS: Record<string, EventDescriptor> = {
  'session/plugin-loaded': {domain: 'session', visibility: 'external', semantics: 'emit'},
  'session/plugin-unloaded': {domain: 'session', visibility: 'external', semantics: 'emit'},
  'session/plugin-error': {domain: 'session', visibility: 'external', semantics: 'emit'},
  'session/a2ui-action': {domain: 'session', visibility: 'external', semantics: 'emit'},
  'session/ui-action': {domain: 'session', visibility: 'external', semantics: 'emit'},
  'live/message-action': {domain: 'live', visibility: 'trusted', semantics: 'emit'},
  'live/before-send': {domain: 'live', visibility: 'trusted', semantics: 'waterfall'},
  'live/render-message': {domain: 'live', visibility: 'trusted', semantics: 'waterfall'},
  'live/permission-check': {domain: 'live', visibility: 'trusted', semantics: 'bail'},
  'cap/service-call': {domain: 'cap', visibility: 'internal', semantics: 'waterfall'},
  'cap/storage': {domain: 'cap', visibility: 'internal', semantics: 'waterfall'},
  'cap/network': {domain: 'cap', visibility: 'internal', semantics: 'waterfall'}
};

export const LEGACY_EVENT_DESCRIPTORS: Record<string, EventDescriptor> = {
  'tweb/plugin-loaded': {domain: 'session', visibility: 'external', semantics: 'emit', canonical: 'session/plugin-loaded'},
  'tweb/plugin-unloaded': {domain: 'session', visibility: 'external', semantics: 'emit', canonical: 'session/plugin-unloaded'},
  'tweb/plugin-error': {domain: 'session', visibility: 'external', semantics: 'emit', canonical: 'session/plugin-error'},
  'tweb/a2ui-action': {domain: 'session', visibility: 'external', semantics: 'emit', canonical: 'session/a2ui-action'},
  'tweb/message-action': {domain: 'live', visibility: 'trusted', semantics: 'emit', canonical: 'live/message-action'}
};

export type EventVisibilityOverrides = Record<string, ServiceVisibility>;

export type EventDomainInfo = {
  event: string;
  domain?: EventDomain;
  visibility: ServiceVisibility;
  semantics?: EventSemantics;
  canonical?: string;
  legacy: boolean;
};

export function getEventDomainInfo(name: string, overrides?: EventVisibilityOverrides): EventDomainInfo {
  if(overrides && isServiceVisibility(overrides[name])) {
    const domain = domainFromName(name);
    return {event: name, domain, visibility: overrides[name], legacy: false};
  }
  if(EVENT_DESCRIPTORS[name]) {
    return {event: name, ...EVENT_DESCRIPTORS[name], legacy: false};
  }
  if(LEGACY_EVENT_DESCRIPTORS[name]) {
    return {event: name, ...LEGACY_EVENT_DESCRIPTORS[name], legacy: true};
  }
  const domain = domainFromName(name);
  if(domain) {
    return {
      event: name,
      domain,
      visibility: EVENT_DOMAIN_VISIBILITY[domain],
      semantics: 'emit',
      legacy: false
    };
  }
  // Conservative default for unknown/unclassified event names.
  return {event: name, visibility: 'internal', legacy: false};
}

function domainFromName(name: string): EventDomain | undefined {
  for(const domain of EVENT_DOMAINS) {
    if(name.startsWith(EVENT_DOMAIN_PREFIX[domain])) return domain;
  }
  return undefined;
}

export function getEventDomain(name: string): EventDomain | undefined {
  return getEventDomainInfo(name).domain;
}

export function getEventVisibility(name: string, overrides?: EventVisibilityOverrides): ServiceVisibility {
  return getEventDomainInfo(name, overrides).visibility;
}

export function isEventVisibleTo(
  eventName: string,
  pluginVisibility: ServiceVisibility,
  overrides?: EventVisibilityOverrides
): boolean {
  return isServiceVisibleTo(getEventVisibility(eventName, overrides), pluginVisibility);
}

export type EventAccessResult = {
  allowed: boolean;
  pluginId: string;
  pluginVisibility: ServiceVisibility;
  event: string;
  domain?: EventDomain;
  eventVisibility: ServiceVisibility;
  action: EventAccessAction;
  canonical?: string;
  reason?: string;
  error?: PluginVisibilityError;
};

export type EventAccessAction = 'on' | 'emit';

export function checkEventAccess(
  plugin: PluginIdentity,
  eventName: string,
  action: EventAccessAction = 'on',
  overrides?: EventVisibilityOverrides
): EventAccessResult {
  const info = getEventDomainInfo(eventName, overrides);
  const allowed = isServiceVisibleTo(info.visibility, plugin.visibility);
  if(allowed) {
    return {
      allowed: true,
      pluginId: plugin.id,
      pluginVisibility: plugin.visibility,
      event: eventName,
      domain: info.domain,
      eventVisibility: info.visibility,
      action,
      canonical: info.canonical
    };
  }
  const domainLabel = info.domain ? `, domain: ${info.domain}` : '';
  const message = `Plugin "${plugin.id}" (visibility: ${plugin.visibility}) cannot ${action} event "${eventName}" (visibility: ${info.visibility}${domainLabel}); requires ${info.visibility} visibility`;
  const error = new PluginVisibilityError(message, {
    code: 'VISIBILITY_EVENT_DENIED',
    pluginId: plugin.id,
    event: eventName,
    pluginVisibility: plugin.visibility,
    requiredVisibility: info.visibility,
    details: {action, domain: info.domain, legacy: info.legacy, canonical: info.canonical}
  });
  return {
    allowed: false,
    pluginId: plugin.id,
    pluginVisibility: plugin.visibility,
    event: eventName,
    domain: info.domain,
    eventVisibility: info.visibility,
    action,
    canonical: info.canonical,
    reason: message,
    error
  };
}

export function listEventDomains(): Array<{
  domain: EventDomain;
  visibility: ServiceVisibility;
  prefix: string;
  description: string;
}> {
  return EVENT_DOMAINS.map((domain) => ({
    domain,
    visibility: EVENT_DOMAIN_VISIBILITY[domain],
    prefix: EVENT_DOMAIN_PREFIX[domain],
    description: EVENT_DOMAIN_DESCRIPTION[domain]
  }));
}
