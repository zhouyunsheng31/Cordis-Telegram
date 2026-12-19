/*
 * Built-in UI plugins: settings sidebar rows and the help section.
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';
import {settingsDomainsPlugin} from './domains';
export {settingsDomainsPlugin};

export const sidebarSectionHelpPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.sidebar.section.help',
  name: '设置侧栏帮助分区',
  description: '设置页底部的 FAQ / Ask a question 分区（slot sidebar.section key help）。',
  tags: ['sidebar', 'settings'],
  contributions: [{
    slot: 'sidebar.section',
    key: 'help',
    id: 'section.help',
    title: '帮助与提问分区',
    priority: 100,
    schema: {type: 'host', component: 'settingsHelpSection'}
  }]
});

export const settingsLanguagePlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.language',
  name: '设置页语言条目',
  description: '设置页的语言（Language）条目（slot settings.page key language）。',
  tags: ['settings'],
  contributions: [{
    slot: 'settings.page',
    key: 'language',
    id: 'page.language',
    title: '语言设置条目',
    priority: 100,
    schema: {type: 'host', component: 'settingsRow', props: {row: 'language'}}
  }]
});

export const settingsShortcutsPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.shortcuts',
  name: '设置页快捷键条目',
  description: '设置页的键盘快捷键（Keyboard shortcuts）条目（slot settings.page key shortcuts）。',
  tags: ['settings'],
  contributions: [{
    slot: 'settings.page',
    key: 'shortcuts',
    id: 'page.shortcuts',
    title: '快捷键设置条目',
    priority: 100,
    schema: {type: 'host', component: 'settingsRow', props: {row: 'shortcuts'}}
  }]
});

export const SETTINGS_UI_PLUGINS: BuiltinPlugin[] = [
  settingsDomainsPlugin,
  settingsLanguagePlugin,
  settingsShortcutsPlugin,
  sidebarSectionHelpPlugin
];
