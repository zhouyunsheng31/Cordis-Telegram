/*
 * P5.2 renderer plugin: quote blocks.
 *
 * Matches a message whose whole body is a `messageEntityBlockquote` entity or
 * (when markdown does not claim it / is disabled) a `> ...` blockquote.
 * Uses `richQuote.ts` helpers to normalize quote fragments and renders the
 * same DOM-only quote classes as tweb's built-in rich text processor.
 */
import type {Context} from 'cordis';
import type {BuiltinPlugin, MessageRenderContext, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';
import {normalizeRichQuoteFragment} from '@lib/richQuote';

export type QuoteRendererOptions = {
  priority?: number;
  markdownQuotes?: boolean;
  maxChars?: number;
};

export function getBlockquoteEntity(ctx: Pick<MessageRenderContext, 'text' | 'entities'>): {text: string; collapsed: boolean} | undefined {
  const text = ctx.text || '';
  const entities = ctx.entities;
  if(!text || !entities?.length) return undefined;
  const quoteEntities = entities.filter((entity) => entity?._ === 'messageEntityBlockquote');
  if(!quoteEntities.length) return undefined;
  const covers = quoteEntities.some((entity) => entity.offset === 0 && entity.length >= text.length);
  if(!covers) return undefined;
  const first = quoteEntities[0] as any;
  return {text, collapsed: !!first.pFlags?.collapsed};
}

export function parseMarkdownQuote(text: string): {text: string} | undefined {
  const lines = String(text ?? '').split(/\r?\n/);
  if(lines.length < 1) return undefined;
  const stripped: string[] = [];
  for(const line of lines) {
    const match = /^ {0,3}>\s?(.*)$/.exec(line);
    if(!match) {
      if(!line.trim() && stripped.length) {
        stripped.push('');
        continue;
      }
      return undefined;
    }
    stripped.push(match[1]);
  }
  const content = stripped.join('\n').trim();
  if(!content) return undefined;
  return {text: content};
}

function buildQuoteBlock(text: string, collapsed: boolean): HTMLElement {
  const blockquote = document.createElement('blockquote');
  blockquote.classList.add(
    'quote',
    'quote-block',
    'quote-like',
    'quote-like-border',
    'quote-like-icon',
    'input-collapsible-quote',
    'tweb-quote-renderer'
  );
  if(collapsed) blockquote.classList.add('is-collapsed');
  // Normalize through richQuote's fragment helper: a single normalized plain text.
  let normalized = text;
  try {
    const normalizedRich = normalizeRichQuoteFragment({_: 'textPlain', text});
    if(normalizedRich?._ === 'textPlain') normalized = normalizedRich.text;
  } catch {}
  blockquote.textContent = normalized;
  return blockquote;
}

export function createQuoteRenderer(config: Record<string, any> = {}): MessageRenderer {
  const options: QuoteRendererOptions = {
    priority: typeof config.priority === 'number' ? config.priority : 55,
    markdownQuotes: config.markdownQuotes !== false,
    maxChars: typeof config.maxChars === 'number' ? config.maxChars : 4000
  };

  const resolve = (ctx: MessageRenderContext): {text: string; collapsed: boolean} | undefined => {
    const entity = getBlockquoteEntity(ctx);
    if(entity) return entity;
    if(options.markdownQuotes) {
      const md = parseMarkdownQuote(ctx.text);
      if(md) return {...md, collapsed: false};
    }
    return undefined;
  };

  return {
    id: 'quote',
    title: '引用块',
    pluginId: 'renderer.quote',
    priority: options.priority,
    match: (ctx) => {
      const quote = resolve(ctx);
      return !!quote && quote.text.length <= options.maxChars;
    },
    render: (ctx) => {
      const quote = resolve(ctx);
      if(!quote || quote.text.length > options.maxChars) return undefined;
      return buildQuoteBlock(quote.text, quote.collapsed);
    }
  };
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="quote"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="quote"] .tweb-quote-renderer { margin: 0; white-space: pre-wrap; }
`;

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'renderer-quote', STYLE);
  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('renderer.quote: messageRenderers service is missing');
  ctx.effect(() => renderers.register(createQuoteRenderer(config)), 'renderer.quote:renderer');
}

export const manifest = {
  id: 'renderer.quote',
  name: '引用块渲染',
  version: '0.1.0',
  description: '整条消息为 messageEntityBlockquote 或 Markdown 引用块时，用 richQuote 归一化并渲染安全 blockquote；优先级低于 markdown，默认不改变 Markdown 行为。',
  inject: ['messageRenderers'],
  order: 33,
  visibility: 'external' as const,
  tags: ['message-renderer', 'p5b', 'quote'],
  defaultConfig: {priority: 55, markdownQuotes: true, maxChars: 4000}
};

export const quotePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
