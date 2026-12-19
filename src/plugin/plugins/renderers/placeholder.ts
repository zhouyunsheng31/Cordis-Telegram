/*
 * P5.2 renderer plugin: configurable safe placeholder for oversized messages.
 *
 * Declines everything by default (`maxChars: 0`, `maxLines: 0`) so stock
 * message rendering is unchanged. When a budget is configured, messages over
 * it render a bounded preview + placeholder mark instead of a huge DOM, useful
 * for low-memory profiles and defensive deployments.
 */
import type {Context} from 'cordis';
import type {BuiltinPlugin, MessageRenderContext, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';

export type PlaceholderOptions = {
  priority?: number;
  maxChars?: number;
  maxLines?: number;
  previewChars?: number;
  label?: string;
};

function exceedsLimits(text: string, options: PlaceholderOptions) {
  const maxChars = options.maxChars ?? 0;
  const maxLines = options.maxLines ?? 0;
  if(maxChars > 0 && text.length > maxChars) return {reason: 'chars', total: text.length};
  if(maxLines > 0) {
    const lines = text.split('\n').length;
    if(lines > maxLines) return {reason: 'lines', total: lines};
  }
  return undefined;
}

export function createPlaceholderRenderer(config: Record<string, any> = {}): MessageRenderer {
  const options: PlaceholderOptions = {
    priority: typeof config.priority === 'number' ? config.priority : 40,
    maxChars: typeof config.maxChars === 'number' ? config.maxChars : 0,
    maxLines: typeof config.maxLines === 'number' ? config.maxLines : 0,
    previewChars: typeof config.previewChars === 'number' ? config.previewChars : 280,
    label: typeof config.label === 'string' ? config.label : undefined
  };

  return {
    id: 'placeholder',
    title: '超大消息占位',
    pluginId: 'renderer.placeholder',
    priority: options.priority,
    match: (ctx) => !!exceedsLimits(ctx.text || '', options),
    render: (ctx) => {
      const text = ctx.text || '';
      const exceeded = exceedsLimits(text, options);
      if(!exceeded) return undefined;
      const container = document.createElement('div');
      container.className = 'tweb-placeholder-message';
      container.dataset.reason = exceeded.reason;
      container.dataset.total = String(exceeded.total);

      const preview = document.createElement('span');
      preview.className = 'tweb-placeholder-preview';
      preview.textContent = text.slice(0, Math.max(0, options.previewChars ?? 280));
      container.append(preview);

      const mark = document.createElement('span');
      mark.className = 'tweb-placeholder-mark';
      mark.textContent = options.label ?? `… (+${exceeded.total})`;
      container.append(mark);
      return container;
    }
  };
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="placeholder"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="placeholder"] .tweb-placeholder-preview { white-space: pre-wrap; overflow-wrap: anywhere; }
.tweb-plugin-message[data-plugin-renderer="placeholder"] .tweb-placeholder-mark { opacity: .7; margin-left: 4px; }
`;

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'renderer-placeholder', STYLE);
  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('renderer.placeholder: messageRenderers service is missing');
  ctx.effect(() => renderers.register(createPlaceholderRenderer(config)), 'renderer.placeholder:renderer');
}

export const manifest = {
  id: 'renderer.placeholder',
  name: '超大消息占位渲染',
  version: '0.1.0',
  description: '可配置安全占位（config.maxChars / maxLines，默认 0 不匹配）：超过预算的消息只渲染有界预览与占位标记。',
  inject: ['messageRenderers'],
  order: 34,
  visibility: 'external' as const,
  tags: ['message-renderer', 'p5b', 'placeholder', 'budget'],
  defaultConfig: {priority: 40, maxChars: 0, maxLines: 0, previewChars: 280}
};

export const placeholderPlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
