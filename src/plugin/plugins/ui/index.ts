import type {BuiltinPlugin} from '../../types';
import {UI_PLUGIN_IDS} from './ids';
import {BUBBLE_UI_PLUGINS, bubbleTimePlugin, bubbleEditedPlugin, bubbleViewsPlugin, bubbleStatusPlugin, bubbleRepliesPlugin} from './bubble';
import {COMPOSER_UI_PLUGINS, composerToolbarFormattingPlugin, composerToolbarInsertPlugin, composerToolbarAiPlugin} from './composer';
import {SETTINGS_UI_PLUGINS, sidebarSectionHelpPlugin, settingsDomainsPlugin, settingsLanguagePlugin, settingsShortcutsPlugin} from './settings';
import {THEME_UI_PLUGINS, themeTokensPlugin} from './theme';

export const UI_PLUGINS: BuiltinPlugin[] = [
  ...BUBBLE_UI_PLUGINS,
  ...COMPOSER_UI_PLUGINS,
  ...SETTINGS_UI_PLUGINS,
  ...THEME_UI_PLUGINS
];

// * keep UI_PLUGINS in the stable id order exposed to plans/tests
UI_PLUGINS.sort((left, right) => UI_PLUGIN_IDS.indexOf(left.manifest.id as any) - UI_PLUGIN_IDS.indexOf(right.manifest.id as any));

export {
  UI_PLUGIN_IDS,
  BUBBLE_UI_PLUGINS,
  COMPOSER_UI_PLUGINS,
  SETTINGS_UI_PLUGINS,
  THEME_UI_PLUGINS,
  bubbleTimePlugin,
  bubbleEditedPlugin,
  bubbleViewsPlugin,
  bubbleStatusPlugin,
  bubbleRepliesPlugin,
  composerToolbarFormattingPlugin,
  composerToolbarInsertPlugin,
  composerToolbarAiPlugin,
  settingsDomainsPlugin,
  settingsLanguagePlugin,
  settingsShortcutsPlugin,
  sidebarSectionHelpPlugin,
  themeTokensPlugin
};
