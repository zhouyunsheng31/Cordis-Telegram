/*
 * LaTeX message renderer plugin.
 *
 * Matches `$...$`, `$$...$$`, `\(...\)`, `\[...\]` and ```latex / ```tex
 * blocks. Typesetting uses tweb's existing Temml loader (including the
 * macro/node budgets patched into tweb's Temml build). Until Temml loads (or if
 * it fails) the math node shows its source, so no message is lost.
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';

export type MathSegment =
  | {type: 'text'; text: string}
  | {type: 'math'; source: string; display: boolean; marker: string};

export type LatexRenderOptions = {
  loadTemml?: () => Promise<any>;
  maxExpandTokens?: number;
  maxNodes?: number;
  throwOnError?: boolean;
  breaks?: boolean;
};

const MAX_EXPAND_TOKENS = 100_000;
const MAX_NODES = 4_000;

/** Split a message into plain-text and math segments. */
export function splitMathSegments(input: string): MathSegment[] {
  const text = String(input ?? '');
  const segments: MathSegment[] = [];
  let buffer = '';

  const flush = () => {
    if(buffer) {
      segments.push({type: 'text', text: buffer});
      buffer = '';
    }
  };

  let i = 0;
  while(i < text.length) {
    // Fenced ```latex / ```tex block at the start of a line
    if((i === 0 || text[i - 1] === '\n')) {
      const fence = /^[ \t]*```(?:latex|tex)[ \t]*(?:\r?\n|$)/i.exec(text.slice(i));
      if(fence) {
        const bodyStart = i + fence[0].length;
        const closing = text.indexOf('```', bodyStart);
        if(closing !== -1) {
          const before = text.slice(0, i);
          if(before) {
            // `before` is already in buffer (or earlier segments); flush pending text
          }
          const source = text.slice(bodyStart, closing).trim();
          if(source) {
            flush();
            segments.push({type: 'math', source, display: true, marker: '```latex'});
          }
          i = closing + 3;
          if(text[i] === '\r') i++;
          if(text[i] === '\n') i++;
          continue;
        }
      }
    }

    if(text[i] === '\\' && (text[i + 1] === '(' || text[i + 1] === '[')) {
      const display = text[i + 1] === '[';
      const closeToken = display ? '\\]' : '\\)';
      const end = text.indexOf(closeToken, i + 2);
      if(end !== -1) {
        const source = text.slice(i + 2, end).trim();
        if(source) {
          flush();
          segments.push({type: 'math', source, display, marker: display ? '\\[' : '\\('});
          i = end + 2;
          continue;
        }
      }
    }

    if(text[i] === '$' && text[i + 1] === '$') {
      const end = text.indexOf('$$', i + 2);
      if(end !== -1) {
        const source = text.slice(i + 2, end).trim();
        if(source) {
          flush();
          segments.push({type: 'math', source, display: true, marker: '$$'});
          i = end + 2;
          continue;
        }
      }
    }

    if(text[i] === '$') {
      let end = -1;
      for(let j = i + 1; j < text.length; j++) {
        if(text[j] === '\n') break;
        if(text[j] === '$' && text[j - 1] !== '\\') {
          if(text[j - 1] && !/\s/.test(text[j - 1]) && j > i + 1) {
            end = j;
          }
          break;
        }
      }
      if(end !== -1) {
        const source = text.slice(i + 1, end);
        if(source && !/^\s/.test(source)) {
          flush();
          segments.push({type: 'math', source, display: false, marker: '$'});
          i = end + 1;
          continue;
        }
      }
    }

    buffer += text[i];
    i++;
  }

  flush();
  return segments;
}

async function defaultLoadTemml(): Promise<any> {
  const existing = (typeof window !== 'undefined' ? (window as any).temml : undefined) ??
    (globalThis as any).temml;
  if(existing && typeof existing.render === 'function') return existing;
  const mod: any = await import('@helpers/math/loadTemml');
  return mod.default();
}

/** Render one formula into `element` (already showing its source fallback). */
export async function fillLatexMath(
  element: HTMLElement,
  source: string,
  display: boolean,
  options: LatexRenderOptions = {}
): Promise<boolean> {
  const loader = options.loadTemml ?? defaultLoadTemml;
  try {
    const temml = await loader();
    if(!temml || typeof temml.render !== 'function') return false;
    temml.render(source, element, {
      displayMode: display,
      throwOnError: options.throwOnError ?? false,
      maxExpandTokens: options.maxExpandTokens ?? MAX_EXPAND_TOKENS,
      maxNodes: options.maxNodes ?? MAX_NODES
    });
    element.classList.add('tweb-math-ready');
    return true;
  } catch(error) {
    element.classList.add('tweb-math-error');
    return false;
  }
}

/** Build the LaTeX message DOM element; formula typesetting happens async. */
export function renderLatexMessage(text: string, options: LatexRenderOptions = {}): HTMLElement {
  const wrapper = document.createElement('span');
  wrapper.className = 'tweb-latex';
  const segments = splitMathSegments(text);
  const hasDisplay = segments.some((segment) => segment.type === 'math' && segment.display);
  if(hasDisplay) wrapper.classList.add('tweb-latex--block');

  for(const segment of segments) {
    if(segment.type === 'text') {
      const parts = segment.text.split('\n');
      parts.forEach((part, index) => {
        if(part) wrapper.appendChild(document.createTextNode(part));
        if(index < parts.length - 1) wrapper.appendChild(document.createElement('br'));
      });
      continue;
    }

    const math = document.createElement('span');
    math.className = `tweb-math${segment.display ? ' tweb-math--display' : ''}`;
    math.dataset.latexDisplay = String(segment.display);
    math.textContent = segment.display ? `$$${segment.source}$$` : `$${segment.source}$`;
    wrapper.appendChild(math);
    void fillLatexMath(math, segment.source, segment.display, options);
  }

  return wrapper;
}

export function matchLatex(text: string): boolean {
  if(!text || !text.includes('$') && !text.includes('\\(') && !text.includes('\\[') && !text.includes('```latex') && !text.includes('```tex')) {
    return false;
  }
  return splitMathSegments(text).some((segment) => segment.type === 'math');
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="latex"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="latex"] .tweb-latex { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="latex"] .tweb-math--display { display: block; margin: 4px 0; overflow-x: auto; overflow-y: hidden; text-align: center; }
.tweb-plugin-message[data-plugin-renderer="latex"] .tweb-math { font-size: 1.04em; }
.tweb-plugin-message[data-plugin-renderer="latex"] .tweb-math-error { color: #d9534f; }
`;

export function createLatexRenderer(config: Record<string, any> = {}): MessageRenderer {
  const options: LatexRenderOptions = {
    loadTemml: typeof config.loadTemml === 'function' ? config.loadTemml : undefined,
    maxExpandTokens: config.maxExpandTokens,
    maxNodes: config.maxNodes,
    throwOnError: config.throwOnError,
    breaks: config.breaks
  };
  let cachedText: string | undefined;
  let cachedMatch = false;

  return {
    id: 'latex',
    title: 'LaTeX',
    pluginId: 'latex',
    priority: typeof config.priority === 'number' ? config.priority : 80,
    match: (renderContext) => {
      if(renderContext.text !== cachedText) {
        cachedText = renderContext.text;
        cachedMatch = matchLatex(renderContext.text);
      }
      return cachedMatch;
    },
    render: (renderContext) => renderLatexMessage(renderContext.text, options)
  };
}

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'latex', STYLE);
  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('latex: messageRenderers service is missing');
  const renderer = createLatexRenderer(config);
  ctx.effect(() => renderers.register(renderer), 'latex:renderer');
}

export const manifest = {
  id: 'latex',
  name: 'LaTeX 公式渲染',
  version: '0.1.0',
  description: '识别 $...$、$$...$$、\\(...\\)、\\[...\\] 与 ```latex 代码块，用 tweb 自带 Temml 排版（带宏/节点预算）。',
  inject: ['messageRenderers'],
  order: 20,
  visibility: 'external' as const,
  tags: ['message-renderer', 'latex', 'temml'],
  defaultConfig: {priority: 80, breaks: true}
};

export const latexPlugin: BuiltinPlugin = {
  manifest,
  component: {name: 'latex', inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
