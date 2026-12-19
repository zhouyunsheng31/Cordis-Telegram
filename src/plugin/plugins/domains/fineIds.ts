/**
 * Stable ids of the P5a fine-grained domain service plugins.
 * Kept dependency-free so config/plan/visibility can reference them without
 * importing plugin implementations (avoids cycles).
 */
export const FINE_DOMAIN_PLUGIN_IDS = [
  'svc.docs',
  'svc.photos',
  'svc.web-files',
  'svc.downloads',
  'svc.uploads',
  'svc.chat-rights',
  'svc.communities',
  'svc.message-utils',
  'svc.reactions',
  'svc.polls',
  'svc.rich-message',
  'svc.translation',
  'svc.privacy',
  'svc.gifts',
  'svc.bots',
  'svc.inline-bots',
  'svc.attach-menu',
  'svc.news',
  'svc.payments',
  'svc.text-utils',
  'svc.emoji-text',
  'svc.theme-utils',
  'svc.shortcuts',
  'svc.settings-search',
  'svc.peers',
  'svc.dialogs',
  'svc.users-util',
  'svc.search-index'
] as const;

export type FineDomainPluginId = typeof FINE_DOMAIN_PLUGIN_IDS[number];
