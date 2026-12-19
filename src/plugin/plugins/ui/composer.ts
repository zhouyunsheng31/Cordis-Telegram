/*
 * Built-in UI plugins: expanded composer toolbar buttons.
 * Slot `composer.toolbar` is keyed by button id (ai/plus/list/table/link/code/math).
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

const buttonsConfig = {show: true, hiddenKeys: [] as string[]};

export const composerToolbarFormattingPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.composer.toolbar.formatting',
  name: '输入栏格式按钮（菜单）',
  description: '富文本编辑器底部工具栏的 plus / list / table 按钮；config.hiddenKeys 可隐藏指定按钮。',
  tags: ['composer', 'toolbar'],
  defaultConfig: buttonsConfig,
  contributions: ['plus', 'list', 'table'].map((button) => ({
    slot: 'composer.toolbar',
    key: button,
    id: `toolbar.${button}`,
    title: `工具栏按钮 ${button}`,
    priority: 100,
    schema: {type: 'host' as const, component: 'toolbarButton', props: {button}}
  }))
});

export const composerToolbarInsertPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.composer.toolbar.insert',
  name: '输入栏插入按钮',
  description: '富文本编辑器底部工具栏的 link / code / math 按钮；config.hiddenKeys 可隐藏指定按钮。',
  tags: ['composer', 'toolbar'],
  defaultConfig: {show: true, hiddenKeys: []},
  contributions: ['link', 'code', 'math'].map((button) => ({
    slot: 'composer.toolbar',
    key: button,
    id: `toolbar.${button}`,
    title: `工具栏按钮 ${button}`,
    priority: 100,
    schema: {type: 'host' as const, component: 'toolbarButton', props: {button}}
  }))
});

export const composerToolbarAiPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.composer.toolbar.ai',
  name: '输入栏 AI 按钮',
  description: '富文本编辑器底部工具栏的 AI 按钮（slot composer.toolbar key ai）。',
  tags: ['composer', 'toolbar'],
  defaultConfig: {show: true, hiddenKeys: []},
  contributions: [{
    slot: 'composer.toolbar',
    key: 'ai',
    id: 'toolbar.ai',
    title: '工具栏按钮 ai',
    priority: 100,
    schema: {type: 'host', component: 'toolbarButton', props: {button: 'ai'}}
  }]
});

export const COMPOSER_UI_PLUGINS: BuiltinPlugin[] = [
  composerToolbarFormattingPlugin,
  composerToolbarInsertPlugin,
  composerToolbarAiPlugin
];
