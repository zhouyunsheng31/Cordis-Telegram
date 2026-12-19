/*
 * P5.2 renderer plugin: safe code-block highlighting for messages whose body
 * is a single `messageEntityPre` code block (or an opt-in fenced block).
 *
 * Uses tweb's Prism wrapper (`@/codeLanguages`: language alias map, Prism
 * import, `highlightCode`) with a strict size budget and sanitizes the
 * highlighted HTML into allowlisted `span.prism-*` nodes before touching DOM.
 */
import type {Context} from 'cordis';
import type {BuiltinPlugin, MessageRenderContext, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';
import {CodeLanguageAliases, highlightCode} from '@/codeLanguages';
import {createCodeHeaderButton} from '@helpers/dom/codeBlockClick';
import {i18n} from '@lib/langPack';

export type CodeHighlightOptions = {
  priority?: number;
  maxCodeLength?: number;
  maxLines?: number;
  fenced?: boolean;
  autoDetect?: boolean;
  highlighter?: (code: string, language: string) => string | Promise<string | undefined>;
};

type PreInfo = {code: string; language: string};

export function getPreCodeInfo(ctx: Pick<MessageRenderContext, 'text' | 'entities'>): PreInfo | undefined {
  const text = ctx.text || '';
  const entities = ctx.entities;
  if(!text || !entities?.length) return undefined;
  const pre = entities.find((entity) => entity?._ === 'messageEntityPre' &&
    entity.offset === 0 && entity.length === text.length);
  if(!pre) return undefined;
  return {code: text, language: String((pre as any).language || '')};
}

export function matchFencedCode(text: string): PreInfo | undefined {
  if(!text) return undefined;
  const match = /^```([A-Za-z0-9_+#.-]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```[ \t]*$/.exec(text);
  if(!match) return undefined;
  return {code: match[2], language: match[1] || ''};
}

/** Sanitize Prism highlight HTML into an allowlisted DOM fragment (spans + text only). */
export function sanitizeHighlightHtml(html: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  if(!html) return fragment;
  const template = document.createElement('template');
  template.innerHTML = html;

  const append = (parent: Node, source: Node) => {
    if(source.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(source.textContent || ''));
      return;
    }
    if(source.nodeType !== Node.ELEMENT_NODE) return;
    const element = source as HTMLElement;
    const tag = element.tagName.toLowerCase();
    if(tag === 'br') {
      parent.appendChild(document.createElement('br'));
      return;
    }
    if(tag === 'span') {
      const span = document.createElement('span');
      const classes = (element.getAttribute('class') || '').split(/\s+/)
        .filter((name) => /^(?:prism-|token(?:-|$))/i.test(name));
      if(classes.length) span.className = classes.join(' ');
      for(const child of Array.from(source.childNodes)) append(span, child);
      parent.appendChild(span);
      return;
    }
    // Any unexpected element: keep only its text content, never its markup.
    parent.appendChild(document.createTextNode(element.textContent || ''));
  };

  for(const child of Array.from(template.content.childNodes)) append(fragment, child);
  return fragment;
}

function buildCodeBlock(info: PreInfo, options: CodeHighlightOptions): HTMLElement {
  const container = document.createElement('pre');
  container.classList.add('quote-like', 'quote-like-border', 'code', 'tweb-code-highlight');

  const header = document.createElement('div');
  header.classList.add('code-header');

  const language = info.language.toLowerCase();
  const languageName = language ? CodeLanguageAliases[language] : undefined;

  const headerName = document.createElement('span');
  headerName.classList.add('code-header-name');
  headerName.append(languageName || i18n('CopyCode'));

  const wrapButton = createCodeHeaderButton('menu', 'code-header-toggle-wrap');
  const copyButton = createCodeHeaderButton('copy_alt', 'code-header-copy');
  header.append(headerName, wrapButton, copyButton);
  container.append(header);

  const content = document.createElement('div');
  content.classList.add('code-content');
  content.dir = 'ltr';

  const code = document.createElement('code');
  code.classList.add('code-code');
  if(language) code.dataset.language = info.language;
  code.textContent = info.code;
  content.append(code);
  container.append(content);

  const maxCodeLength = options.maxCodeLength ?? 20000;
  const maxLines = options.maxLines ?? 400;
  const lineCount = info.code.split('\n').length;
  const canHighlight = info.code.length <= maxCodeLength && lineCount <= maxLines;
  const highlighter = options.highlighter ?? ((source: string, target: string) => highlightCode(source, target) as any);
  if(canHighlight && languageName) {
    try {
      const result = highlighter(info.code, languageName);
      if(typeof result === 'string') {
        code.replaceChildren(sanitizeHighlightHtml(result));
      } else if(result && typeof (result as any).then === 'function') {
        (result as Promise<string | undefined>).then((html) => {
          if(html) code.replaceChildren(sanitizeHighlightHtml(html));
        }, () => {});
      }
    } catch {}
  }

  return container;
}

export function createCodeHighlightRenderer(config: Record<string, any> = {}): MessageRenderer {
  const options: CodeHighlightOptions = {
    priority: typeof config.priority === 'number' ? config.priority : 90,
    maxCodeLength: typeof config.maxCodeLength === 'number' ? config.maxCodeLength : 20000,
    maxLines: typeof config.maxLines === 'number' ? config.maxLines : 400,
    fenced: config.fenced === true,
    autoDetect: config.autoDetect !== false,
    highlighter: typeof config.highlighter === 'function' ? config.highlighter : undefined
  };

  const preInfo = (ctx: MessageRenderContext): PreInfo | undefined => {
    const info = getPreCodeInfo(ctx);
    if(info) return info;
    if(options.fenced) return matchFencedCode(ctx.text);
    return undefined;
  };

  return {
    id: 'code-highlight',
    title: '代码高亮',
    pluginId: 'renderer.code-highlight',
    priority: options.priority,
    match: (ctx) => !!preInfo(ctx),
    render: (ctx) => {
      const info = preInfo(ctx);
      if(!info) return undefined;
      return buildCodeBlock(info, options);
    }
  };
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="code-highlight"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="code-highlight"] .tweb-code-highlight { margin: 0; }
.tweb-plugin-message[data-plugin-renderer="code-highlight"] .code-header { display: flex; align-items: center; gap: 6px; }
.tweb-plugin-message[data-plugin-renderer="code-highlight"] .code-content { overflow-x: auto; }
.tweb-plugin-message[data-plugin-renderer="code-highlight"] .code-code { white-space: pre; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
`;

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'renderer-code-highlight', STYLE);
  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('renderer.code-highlight: messageRenderers service is missing');
  ctx.effect(() => renderers.register(createCodeHighlightRenderer(config)), 'renderer.code-highlight:renderer');
}

export const manifest = {
  id: 'renderer.code-highlight',
  name: '代码块高亮渲染',
  version: '0.1.0',
  description: '整条消息为单个 messageEntityPre 代码块时，用 Prism（tweb codeLanguages）高亮并安全净化 DOM；带长度/行数预算。',
  inject: ['messageRenderers'],
  order: 31,
  visibility: 'external' as const,
  tags: ['message-renderer', 'p5b', 'code-highlight', 'prism'],
  defaultConfig: {priority: 90, maxCodeLength: 20000, maxLines: 400, fenced: false, autoDetect: true}
};

export const codeHighlightPlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
