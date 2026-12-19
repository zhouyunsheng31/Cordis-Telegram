/*
 * P5.2 renderer plugin: Instant View block preview.
 *
 * Opt-in (`inlinePreview: true`, default false so the stock WebPageBox
 * rendering is untouched). When enabled it renders up to `maxBlocks` blocks
 * of `webPage.cached_page` (paragraph/header/list/quote/code/pre) as safe DOM
 * text nodes with size budgets.
 */
import type {Context} from 'cordis';
import type {BuiltinPlugin, MessageRenderContext, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';

export type InstantViewOptions = {
  priority?: number;
  inlinePreview?: boolean;
  maxBlocks?: number;
  maxBlockChars?: number;
};

function getCachedPage(ctx: MessageRenderContext): any {
  const media = ctx.media;
  if(media?._ !== 'messageMediaWebPage') return undefined;
  const webPage = media.webpage;
  if(!webPage || webPage._ !== 'webPage' || !webPage.cached_page) return undefined;
  return webPage.cached_page;
}

function richTextToString(text: any): string {
  if(!text) return '';
  if(typeof text === 'string') return text;
  if(text._ === 'textPlain') return String(text.text ?? '');
  if(text._ === 'textBold' || text._ === 'textItalic' || text._ === 'textUnderline' ||
    text._ === 'textStrike' || text._ === 'textMarker' || text._ === 'textSubscript' ||
    text._ === 'textSuperscript' || text._ === 'textSpoiler') {
    return richTextToString(text.text);
  }
  if(text._ === 'textConcat') return (text.texts || []).map(richTextToString).join('');
  if(text._ === 'textUrl') return richTextToString(text.text) || String(text.url ?? '');
  if(text._ === 'textEmail') return String(text.email ?? '');
  if(text._ === 'textEmpty') return '';
  return String(text.text?.text ?? text.text ?? '');
}

function appendBlock(container: HTMLElement, block: any, options: {maxBlockChars: number}) {
  if(!block || typeof block !== 'object') return;
  const clamp = (value: string) => {
    const text = String(value ?? '').trim();
    if(!text) return '';
    return text.length > options.maxBlockChars ? text.slice(0, options.maxBlockChars) + '…' : text;
  };
  const addText = (tag: string, className: string, value: string) => {
    const text = clamp(value);
    if(!text) return;
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    container.append(element);
  };

  switch(block._) {
    case 'pageBlockParagraph':
      addText('p', 'tweb-iv-paragraph', richTextToString(block.text));
      break;
    case 'pageBlockTitle':
      addText('div', 'tweb-iv-title', richTextToString(block.text));
      break;
    case 'pageBlockHeader':
    case 'pageBlockSubheader':
    case 'pageBlockSubtitle':
      addText('div', 'tweb-iv-header', richTextToString(block.text));
      break;
    case 'pageBlockQuote':
      addText('blockquote', 'tweb-iv-quote', [
        richTextToString(block.text),
        ...(block.blocks || []).map((child: any) => child?.text ? richTextToString(child.text) : '')
      ].filter(Boolean).join(' '));
      break;
    case 'pageBlockPreformatted':
      addText('pre', 'tweb-iv-code', richTextToString(block.text));
      break;
    case 'pageBlockCode':
      addText('pre', 'tweb-iv-code', block.text);
      break;
    case 'pageBlockList': {
      const list = document.createElement('ul');
      list.className = 'tweb-iv-list';
      for(const item of (block.items || []).slice(0, 8)) {
        const li = document.createElement('li');
        const value = item?.text ? richTextToString(item.text) : item?.blocks?.[0]?.text ?
          richTextToString(item.blocks[0].text) : '';
        const text = clamp(value);
        if(!text) continue;
        li.textContent = text;
        list.append(li);
      }
      if(list.childElementCount) container.append(list);
      break;
    }
    default: {
      if(block.text !== undefined) {
        addText('div', 'tweb-iv-block', richTextToString(block.text));
      }
    }
  }
}

export function createInstantViewRenderer(config: Record<string, any> = {}): MessageRenderer {
  const options: InstantViewOptions = {
    priority: typeof config.priority === 'number' ? config.priority : 70,
    inlinePreview: config.inlinePreview === true,
    maxBlocks: typeof config.maxBlocks === 'number' ? config.maxBlocks : 6,
    maxBlockChars: typeof config.maxBlockChars === 'number' ? config.maxBlockChars : 400
  };

  return {
    id: 'instant-view',
    title: 'Instant View 预览',
    pluginId: 'renderer.instant-view',
    priority: options.priority,
    match: (ctx) => {
      if(!options.inlinePreview) return false;
      const page = getCachedPage(ctx);
      return !!(page?.blocks?.length);
    },
    render: (ctx) => {
      if(!options.inlinePreview) return undefined;
      const page = getCachedPage(ctx);
      if(!page?.blocks?.length) return undefined;
      const container = document.createElement('div');
      container.className = 'tweb-iv-preview';
      container.dataset.blocks = String(page.blocks.length);
      const title = page.title ? richTextToString(page.title) : '';
      if(title) {
        const heading = document.createElement('div');
        heading.className = 'tweb-iv-title';
        heading.textContent = title;
        container.append(heading);
      }
      for(const block of page.blocks.slice(0, options.maxBlocks)) {
        appendBlock(container, block, {maxBlockChars: options.maxBlockChars});
      }
      return container;
    }
  };
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="instant-view"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="instant-view"] .tweb-iv-preview { display: flex; flex-direction: column; gap: 4px; }
.tweb-plugin-message[data-plugin-renderer="instant-view"] .tweb-iv-title { font-weight: 700; }
.tweb-plugin-message[data-plugin-renderer="instant-view"] .tweb-iv-quote { margin: 0; padding-left: 8px; border-left: 3px solid rgba(127,127,127,.4); }
.tweb-plugin-message[data-plugin-renderer="instant-view"] .tweb-iv-code { margin: 0; padding: 4px 6px; overflow-x: auto; font-family: ui-monospace, monospace; }
`;

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'renderer-instant-view', STYLE);
  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('renderer.instant-view: messageRenderers service is missing');
  ctx.effect(() => renderers.register(createInstantViewRenderer(config)), 'renderer.instant-view:renderer');
}

export const manifest = {
  id: 'renderer.instant-view',
  name: 'Instant View 块预览',
  version: '0.1.0',
  description: '可选（config.inlinePreview=true）把 webPage.cached_page 的 Instant View 块渲染为安全的轻量预览；默认关闭以保持原 WebPageBox 行为。',
  inject: ['messageRenderers'],
  order: 32,
  visibility: 'external' as const,
  tags: ['message-renderer', 'p5b', 'instant-view'],
  defaultConfig: {priority: 70, inlinePreview: false, maxBlocks: 6, maxBlockChars: 400}
};

export const instantViewPlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
