/**
 * Stable ids of the built-in UI slot plugins (P2a).
 * Kept in a dependency-free module so config/plan can reference them without
 * importing plugin implementations (avoids cycles).
 */
export const UI_PLUGIN_IDS = [
  'ui.bubble.edited',
  'ui.bubble.replies',
  'ui.bubble.status',
  'ui.bubble.time',
  'ui.bubble.views',
  'ui.composer.toolbar.ai',
  'ui.composer.toolbar.formatting',
  'ui.composer.toolbar.insert',
  'ui.settings.domains',
  'ui.settings.language',
  'ui.settings.shortcuts',
  'ui.sidebar.section.help',
  'ui.theme.tokens'
] as const;

export type UIPluginId = typeof UI_PLUGIN_IDS[number];
