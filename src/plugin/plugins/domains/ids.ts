/**
 * Stable ids of the P3a business-domain service plugins.
 * Kept dependency-free so config/plan/visibility can reference them without
 * importing plugin implementations (avoids cycles).
 */
export const DOMAIN_PLUGIN_IDS = [
  'svc.media',
  'svc.stickers',
  'svc.search',
  'svc.stories',
  'svc.calls',
  'svc.notifications',
  'svc.drafts',
  'svc.filters',
  'svc.contacts'
] as const;

export type DomainPluginId = typeof DOMAIN_PLUGIN_IDS[number];
