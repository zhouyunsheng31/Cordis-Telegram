/**
 * Stable ids of the built-in UI slot plugins (P2a + P3b).
 * Kept in a dependency-free module so config/plan can reference them without
 * importing plugin implementations (avoids cycles).
 */
export const UI_PLUGIN_IDS = [
  'ui.bubble.edited',
  'ui.bubble.replies',
  'ui.bubble.status',
  'ui.bubble.time',
  'ui.bubble.views',
  'ui.chat.topbar.menu',
  'ui.chat.topbar.search',
  'ui.composer.toolbar.ai',
  'ui.composer.toolbar.formatting',
  'ui.composer.toolbar.insert',
  'ui.emoticons.tabs.core',
  'ui.emoticons.tabs.media',
  'ui.popups.close',
  'ui.profile.actions.edit',
  'ui.profile.actions.menu',
  'ui.settings.domains',
  'ui.settings.language',
  'ui.settings.pluginCenter',
  'ui.settings.section.premium',
  'ui.settings.section.wallet',
  'ui.settings.shortcuts',
  'ui.settings.subtabs.account',
  'ui.settings.subtabs.data',
  'ui.sidebar.menu.discovery',
  'ui.sidebar.menu.main',
  'ui.sidebar.section.help',
  'ui.theme.tokens'
] as const;

export type UIPluginId = typeof UI_PLUGIN_IDS[number];
