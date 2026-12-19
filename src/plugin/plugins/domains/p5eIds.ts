/**
 * Stable ids of the P5e (P5.5) kernel-gap and remaining-domain service plugins.
 * Kept dependency-free so config/plan/visibility can reference them without
 * importing plugin implementations (avoids cycles).
 */
export const P5E_DOMAIN_PLUGIN_IDS = [
  'svc.langpack',
  'svc.themes',
  'svc.storage-indexeddb',
  'svc.storage-cache',
  'svc.storage-runtime',
  'svc.worker-port',
  'svc.telemetry',
  'svc.stories-viewer',
  'svc.stories-albums',
  'svc.stories-stealth',
  'svc.group-calls',
  'svc.rtmp',
  'svc.premium',
  'svc.stars-balance',
  'svc.profiles',
  'svc.boosts'
] as const;

export type P5eDomainPluginId = typeof P5E_DOMAIN_PLUGIN_IDS[number];
