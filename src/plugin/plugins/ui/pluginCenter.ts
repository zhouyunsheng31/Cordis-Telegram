/*
 * Built-in UI plugin: settings row opening the P3b Plugin Center panel.
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

export const settingsPluginCenterPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.pluginCenter',
  name: '设置页插件中心入口',
  description: '设置页的插件中心入口条目（slot settings.page key pluginCenter），打开插件管理/权限界面。',
  tags: ['settings', 'plugin-center'],
  contributions: [{
    slot: 'settings.page',
    key: 'pluginCenter',
    id: 'page.pluginCenter',
    title: '插件中心',
    priority: 100,
    schema: {type: 'host', component: 'settingsRow', props: {row: 'pluginCenter'}}
  }]
});
