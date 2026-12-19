/*
 * Built-in UI plugin: theme token overrides via CSS custom properties.
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

export const themeTokensPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.theme.tokens',
  name: '主题变量覆盖',
  description: '通过 slot theme.tokens 向根元素写入自定义 CSS 变量（config.tokens，如 {"--primary-color":"#3390ec"}）；默认空对象，禁用后移除已写入变量。',
  tags: ['theme'],
  defaultConfig: {show: true, tokens: {}},
  contributions: [{
    slot: 'theme.tokens',
    id: 'tokens',
    title: '主题 CSS 变量',
    priority: 100,
    schema: {type: 'host', component: 'themeTokens'}
  }]
});

export const THEME_UI_PLUGINS: BuiltinPlugin[] = [themeTokensPlugin];
