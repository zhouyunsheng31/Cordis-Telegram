/*
 * Markdown message renderer plugin.
 * Matches messages containing Markdown syntax and renders them with the
 * DOM-only safe parser in renderMarkdown.ts (no innerHTML, no remote images).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';
import {matchMarkdown, renderMarkdownToFragment} from './renderMarkdown';

export const manifest = {
  id: 'markdown',
  name: 'Markdown 渲染',
  version: '0.1.0',
  description: '安全 Markdown 渲染：标题、粗斜体、代码、列表、引用、表格、链接；纯 DOM 构建，无 innerHTML。',
  inject: ['messageRenderers'],
  order: 10,
  visibility: 'external' as const,
  tags: ['message-renderer', 'markdown'],
  defaultConfig: {priority: 60, breaks: true}
};

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="markdown"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-paragraph { margin: 0 0 4px; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-paragraph:last-child { margin-bottom: 0; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-heading { margin: 4px 0 2px; font-weight: 700; line-height: 1.25; }
.tweb-plugin-message[data-plugin-renderer="markdown"] h1.tweb-md-heading { font-size: 1.25em; }
.tweb-plugin-message[data-plugin-renderer="markdown"] h2.tweb-md-heading { font-size: 1.15em; }
.tweb-plugin-message[data-plugin-renderer="markdown"] h3.tweb-md-heading { font-size: 1.05em; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-pre { margin: 4px 0; padding: 6px 8px; border-radius: 6px; overflow-x: auto; background: rgba(127,127,127,.16); font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-code { padding: 1px 4px; border-radius: 4px; background: rgba(127,127,127,.18); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-quote { margin: 4px 0; padding: 2px 8px; border-left: 3px solid rgba(127,127,127,.5); color: inherit; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-list { margin: 4px 0; padding-left: 20px; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-link { color: #2f7fe0; text-decoration: underline; word-break: break-word; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-table-wrap { overflow-x: auto; margin: 4px 0; }
.tweb-plugin-message[data-plugin-renderer="markdown"] table { border-collapse: collapse; width: 100%; }
.tweb-plugin-message[data-plugin-renderer="markdown"] th,
.tweb-plugin-message[data-plugin-renderer="markdown"] td { border: 1px solid rgba(127,127,127,.35); padding: 3px 6px; text-align: left; vertical-align: top; }
.tweb-plugin-message[data-plugin-renderer="markdown"] .tweb-md-image { opacity: .85; }
.tweb-plugin-message[data-plugin-renderer="markdown"] hr { border: 0; border-top: 1px solid rgba(127,127,127,.35); margin: 6px 0; }
`;

export function createMarkdownRenderer(config: Record<string, any> = {}): MessageRenderer {
  const breaks = config.breaks !== false;
  const priority = typeof config.priority === 'number' ? config.priority : 60;
  return {
    id: 'markdown',
    title: 'Markdown',
    pluginId: 'markdown',
    priority,
    match: (renderContext) => matchMarkdown(renderContext.text),
    render: (renderContext) => renderMarkdownToFragment(renderContext.text, {breaks})
  };
}

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'markdown', STYLE);
  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('markdown: messageRenderers service is missing');
  const renderer = createMarkdownRenderer(config);
  ctx.effect(() => renderers.register(renderer), 'markdown:renderer');
}

export const markdownPlugin: BuiltinPlugin = {
  manifest,
  component: {name: 'markdown', inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
