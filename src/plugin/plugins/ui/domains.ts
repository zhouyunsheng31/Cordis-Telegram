/*
 * Built-in UI plugin: settings row summarizing P3a business-domain plugins.
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

export const settingsDomainsPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.domains',
  name: '设置页领域插件状态',
  description: '设置页的领域插件状态条目（slot settings.page key domains）；禁用领域插件时显示降级提示。',
  tags: ['settings', 'domains'],
  contributions: [{
    slot: 'settings.page',
    key: 'domains',
    id: 'page.domains',
    title: '领域插件状态',
    priority: 100,
    schema: {type: 'host', component: 'settingsRow', props: {row: 'domains'}}
  }]
});
