import type {BuiltinPlugin} from '../../types';
import {UI_PLUGIN_IDS} from './ids';
import {BUBBLE_UI_PLUGINS, bubbleTimePlugin, bubbleEditedPlugin, bubbleViewsPlugin, bubbleStatusPlugin, bubbleRepliesPlugin} from './bubble';
import {COMPOSER_UI_PLUGINS, composerToolbarFormattingPlugin, composerToolbarInsertPlugin, composerToolbarAiPlugin} from './composer';
import {SETTINGS_UI_PLUGINS, sidebarSectionHelpPlugin, settingsDomainsPlugin, settingsLanguagePlugin, settingsShortcutsPlugin} from './settings';
import {THEME_UI_PLUGINS, themeTokensPlugin} from './theme';
import {
  PANEL_UI_PLUGINS,
  settingsSubtabsAccountPlugin,
  settingsSubtabsDataPlugin,
  settingsSectionWalletPlugin,
  settingsSectionPremiumPlugin,
  emoticonsTabsCorePlugin,
  emoticonsTabsMediaPlugin,
  chatTopbarSearchPlugin,
  chatTopbarMenuPlugin,
  sidebarMenuMainPlugin,
  sidebarMenuDiscoveryPlugin,
  profileActionEditPlugin,
  profileActionMenuPlugin,
  popupClosePlugin
} from './panels';
import {settingsPluginCenterPlugin} from './pluginCenter';
import {P5A_UI_PLUGINS} from './p5a';
import {P5B_UI_PLUGINS, BUBBLE_PART_HOST_PLUGINS, BUBBLE_PART_PLUGIN_IDS} from './p5b';
import {P5C_UI_PLUGINS, P5C_UI_PLUGIN_IDS} from './p5c';
import {P5D_UI_PLUGINS, P5D_UI_PLUGIN_IDS, P5D_SLOT_KEYS} from './p5d';
import {P5E_UI_PLUGINS, P5E_UI_PLUGIN_IDS, P5E_SLOT_KEYS} from './p5e';

export const UI_PLUGINS: BuiltinPlugin[] = [
  ...BUBBLE_UI_PLUGINS,
  ...COMPOSER_UI_PLUGINS,
  ...SETTINGS_UI_PLUGINS,
  ...THEME_UI_PLUGINS,
  ...PANEL_UI_PLUGINS,
  settingsPluginCenterPlugin,
  ...P5A_UI_PLUGINS,
  ...P5B_UI_PLUGINS,
  ...P5C_UI_PLUGINS,
  ...P5D_UI_PLUGINS,
  ...P5E_UI_PLUGINS
];

// * keep UI_PLUGINS in the stable id order exposed to plans/tests
UI_PLUGINS.sort((left, right) => UI_PLUGIN_IDS.indexOf(left.manifest.id as any) - UI_PLUGIN_IDS.indexOf(right.manifest.id as any));

export {
  UI_PLUGIN_IDS,
  BUBBLE_UI_PLUGINS,
  COMPOSER_UI_PLUGINS,
  SETTINGS_UI_PLUGINS,
  THEME_UI_PLUGINS,
  PANEL_UI_PLUGINS,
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
  themeTokensPlugin,
  settingsPluginCenterPlugin,
  settingsSubtabsAccountPlugin,
  settingsSubtabsDataPlugin,
  settingsSectionWalletPlugin,
  settingsSectionPremiumPlugin,
  emoticonsTabsCorePlugin,
  emoticonsTabsMediaPlugin,
  chatTopbarSearchPlugin,
  chatTopbarMenuPlugin,
  sidebarMenuMainPlugin,
  sidebarMenuDiscoveryPlugin,
  profileActionEditPlugin,
  profileActionMenuPlugin,
  popupClosePlugin,
  P5A_UI_PLUGINS,
  P5B_UI_PLUGINS,
  P5C_UI_PLUGINS,
  P5C_UI_PLUGIN_IDS,
  P5D_UI_PLUGINS,
  P5D_UI_PLUGIN_IDS,
  P5D_SLOT_KEYS,
  P5E_UI_PLUGINS,
  P5E_UI_PLUGIN_IDS,
  P5E_SLOT_KEYS,
  BUBBLE_PART_HOST_PLUGINS,
  BUBBLE_PART_PLUGIN_IDS
};
