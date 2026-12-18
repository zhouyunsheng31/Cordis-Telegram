/*
 * Dependency-free, DOM-only Markdown renderer.
 *
 * Every piece of message text becomes a Text node; raw HTML is never parsed
 * and no `innerHTML` is used, so `<script>`, event handlers and `javascript:`
 * links cannot survive. Links are limited to http/https/mailto/tg.
 */

export type MarkdownOptions = {
  breaks?: boolean;
};

const SAFE_URL_RE = /^(?:https?:\/\/|mailto:|tg:)/i;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*$/;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^ {0,3}>[ \t]?(.*)$/;
const LIST_RE = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$/;
const TABLE_SEP_RE = /^ {0,3}\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*$/;

const BLOCK_START_RE = /^ {0,3}(?:#{1,6}[ \t]|`{3,}|~{3,}|>|[ \t]*[-*+][ \t]+|[ \t]*\d+[.)][ \t]+|(?:[-*_][ \t]*){3,}$)/;

export function isSafeHref(href: string | null | undefined): boolean {
  if(!href) return false;
  const trimmed = String(href).trim();
  if(!trimmed || /[\u0000-\u001F\u007F\s]/.test(trimmed.replace(/%20/g, ''))) {
    // spaces are not allowed in URLs; control characters are rejected outright
    if(/[\u0000-\u001F\u007F]/.test(trimmed)) return false;
  }
  if(trimmed.startsWith('#')) return true;
  return SAFE_URL_RE.test(trimmed);
}

function createAnchor(href: string, text?: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.className = 'tweb-md-link';
  anchor.setAttribute('href', href);
  anchor.setAttribute('target', '_blank');
  anchor.setAttribute('rel', 'noopener noreferrer nofollow');
  anchor.textContent = text ?? href;
  return anchor;
}

function findClosing(text: string, from: number, delim: string, allowSpace: boolean): number {
  let index = from;
  while(index < text.length) {
    if(text[index] === '\\') {
      index += 2;
      continue;
    }
    if(text.startsWith(delim, index)) {
      if(index === from) return -1;
      if(allowSpace || !/\s/.test(text[index - 1])) return index;
    }
    index++;
  }
  return -1;
}

type ParsedLink = {
  label: string;
  href: string | null;
  next: number;
  image: boolean;
};

function parseLinkAt(text: string, start: number, image: boolean): ParsedLink | null {
  if(text[start] !== '[') return null;
  let depth = 0;
  let closeBracket = -1;
  for(let i = start; i < text.length; i++) {
    if(text[i] === '\\') {
      i++;
      continue;
    }
    if(text[i] === '[') depth++;
    else if(text[i] === ']') {
      depth--;
      if(depth === 0) {
        closeBracket = i;
        break;
      }
    }
  }
  if(closeBracket === -1 || text[closeBracket + 1] !== '(') return null;

  let parenDepth = 0;
  let closeParen = -1;
  for(let i = closeBracket + 1; i < text.length; i++) {
    if(text[i] === '\\') {
      i++;
      continue;
    }
    if(text[i] === '(') parenDepth++;
    else if(text[i] === ')') {
      parenDepth--;
      if(parenDepth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if(closeParen === -1) return null;

  const label = text.slice(start + 1, closeBracket);
  const target = text.slice(closeBracket + 2, closeParen).trim();
  const match = /^(\S+)(?:[ \t]+["'](.*)["'])?$/.exec(target);
  const rawHref = match ? match[1].replace(/^<|>$/g, '') : target;
  return {
    label,
    href: isSafeHref(rawHref) ? rawHref : null,
    next: closeParen + 1,
    image
  };
}

/** Append inline Markdown (links, code spans, emphasis, autolinks) to `parent`. */
export function appendInlineMarkdown(parent: Node, text: string, options: MarkdownOptions = {}, depth = 0): void {
  if(depth > 8) {
    parent.appendChild(document.createTextNode(text));
    return;
  }

  const flush = (buffer: string): string => {
    if(buffer) parent.appendChild(document.createTextNode(buffer));
    return '';
  };

  let buffer = '';
  let i = 0;
  while(i < text.length) {
    const ch = text[i];

    if(ch === '\n') {
      buffer = flush(buffer);
      if(options.breaks !== false) parent.appendChild(document.createElement('br'));
      else parent.appendChild(document.createTextNode(' '));
      i++;
      continue;
    }

    if(ch === '\\' && i + 1 < text.length && /[\\`*_{}\[\]()#+\-.!~|>]/.test(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    if(ch === '`') {
      let ticks = 0;
      while(text[i + ticks] === '`') ticks++;
      const fence = '`'.repeat(ticks);
      const end = text.indexOf(fence, i + ticks);
      if(end !== -1) {
        const inner = text.slice(i + ticks, end).replace(/^ | $/g, '');
        if(inner) {
          buffer = flush(buffer);
          const code = document.createElement('code');
          code.className = 'tweb-md-code';
          code.textContent = inner;
          parent.appendChild(code);
          i = end + ticks;
          continue;
        }
      }
    }

    if(ch === '!' && text[i + 1] === '[') {
      const link = parseLinkAt(text, i + 1, true);
      if(link) {
        buffer = flush(buffer);
        const span = document.createElement('span');
        span.className = 'tweb-md-image';
        span.textContent = `🖼 ${link.label || 'image'}`;
        parent.appendChild(span);
        if(link.href) {
          parent.appendChild(document.createTextNode(' '));
          parent.appendChild(createAnchor(link.href, link.href));
        }
        i = link.next;
        continue;
      }
    }

    if(ch === '[') {
      const link = parseLinkAt(text, i, false);
      if(link) {
        buffer = flush(buffer);
        const node = link.href ? createAnchor(link.href) : document.createElement('span');
        appendInlineMarkdown(node, link.label, options, depth + 1);
        parent.appendChild(node);
        i = link.next;
        continue;
      }
    }

    if(ch === '<') {
      const match = /^<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/.exec(text.slice(i));
      if(match && isSafeHref(match[1])) {
        buffer = flush(buffer);
        parent.appendChild(createAnchor(match[1]));
        i += match[0].length;
        continue;
      }
    }

    if((ch === 'h' || ch === 'w') &&
      (text.startsWith('http://', i) || text.startsWith('https://', i)) &&
      (i === 0 || /[\s(（「]/.test(text[i - 1]))) {
      const match = /^https?:\/\/[^\s<>"'）)】\]]+/.exec(text.slice(i));
      if(match) {
        let url = match[0];
        while(/[.,;:!?]$/.test(url)) url = url.slice(0, -1);
        if(url.length > 8) {
          buffer = flush(buffer);
          parent.appendChild(createAnchor(url));
          i += url.length;
          continue;
        }
      }
    }

    if(text.startsWith('**', i) || text.startsWith('__', i)) {
      const delim = text.slice(i, i + 2);
      const end = findClosing(text, i + 2, delim, true);
      if(end !== -1) {
        buffer = flush(buffer);
        const strong = document.createElement('strong');
        appendInlineMarkdown(strong, text.slice(i + 2, end), options, depth + 1);
        parent.appendChild(strong);
        i = end + 2;
        continue;
      }
    }

    if(text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2);
      if(end > i + 2) {
        buffer = flush(buffer);
        const del = document.createElement('del');
        appendInlineMarkdown(del, text.slice(i + 2, end), options, depth + 1);
        parent.appendChild(del);
        i = end + 2;
        continue;
      }
    }

    if(ch === '*' || ch === '_') {
      const intraword = ch === '_' && i > 0 && /[A-Za-z0-9]/.test(text[i - 1]);
      const next = text[i + 1];
      if(!intraword && next && next !== ch && !/\s/.test(next)) {
        const end = findClosing(text, i + 1, ch, false);
        if(end !== -1) {
          buffer = flush(buffer);
          const em = document.createElement('em');
          appendInlineMarkdown(em, text.slice(i + 1, end), options, depth + 1);
          parent.appendChild(em);
          i = end + 1;
          continue;
        }
      }
    }

    buffer += ch;
    i++;
  }

  flush(buffer);
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if(trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if(trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for(let i = 0; i < trimmed.length; i++) {
    if(trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if(trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function isBlockStart(line: string): boolean {
  return FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) || LIST_RE.test(line) || BLOCK_START_RE.test(line);
}

/** Parse Markdown text into a DocumentFragment. */
export function renderMarkdownToFragment(text: string, options: MarkdownOptions = {}): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  appendBlocks(fragment, lines, options, 0);
  return fragment;
}

function appendBlocks(parent: Node, lines: string[], options: MarkdownOptions, depth: number): void {
  if(depth > 8) {
    parent.appendChild(document.createTextNode(lines.join('\n')));
    return;
  }

  let i = 0;
  while(i < lines.length) {
    const line = lines[i];

    if(!line.trim()) {
      i++;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if(fence) {
      const marker = fence[1][0];
      const markerLength = fence[1].length;
      const lang = fence[2];
      const codeLines: string[] = [];
      i++;
      while(i < lines.length) {
        const closing = FENCE_RE.exec(lines[i]);
        if(closing && closing[1][0] === marker && closing[1].length >= markerLength && !closing[2]) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      const pre = document.createElement('pre');
      pre.className = 'tweb-md-pre';
      const code = document.createElement('code');
      if(lang && /^[a-z0-9+#._-]+$/i.test(lang)) code.dataset.lang = lang;
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      parent.appendChild(pre);
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if(heading) {
      const level = Math.min(6, Math.max(1, heading[1].length));
      const node = document.createElement(`h${level}`);
      node.className = 'tweb-md-heading';
      appendInlineMarkdown(node, heading[2], options, depth + 1);
      parent.appendChild(node);
      i++;
      continue;
    }

    if(HR_RE.test(line)) {
      parent.appendChild(document.createElement('hr'));
      i++;
      continue;
    }

    if(BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while(i < lines.length) {
        const match = BLOCKQUOTE_RE.exec(lines[i]);
        if(!match) break;
        quoteLines.push(match[1]);
        i++;
      }
      const quote = document.createElement('blockquote');
      quote.className = 'tweb-md-quote';
      appendBlocks(quote, quoteLines, options, depth + 1);
      parent.appendChild(quote);
      continue;
    }

    if(LIST_RE.test(line)) {
      const first = LIST_RE.exec(lines[i]);
      const ordered = /\d/.test(first[2]);
      const list = document.createElement(ordered ? 'ol' : 'ul');
      list.className = 'tweb-md-list';
      while(i < lines.length) {
        const match = LIST_RE.exec(lines[i]);
        if(!match) {
          // continuation lines belonging to the current item
          if(lines[i].trim() && !isBlockStart(lines[i]) && list.lastChild) {
            appendInlineMarkdown(list.lastChild, '\n' + lines[i].trim(), options, depth + 1);
            i++;
            continue;
          }
          break;
        }
        const itemOrdered = /\d/.test(match[2]);
        if(itemOrdered !== ordered) break;
        const item = document.createElement('li');
        appendInlineMarkdown(item, match[3], options, depth + 1);
        list.appendChild(item);
        i++;
      }
      parent.appendChild(list);
      continue;
    }

    if(line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = splitTableRow(line);
      const table = document.createElement('table');
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for(const header of headers) {
        const th = document.createElement('th');
        appendInlineMarkdown(th, header, options, depth + 1);
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);
      i += 2;
      const tbody = document.createElement('tbody');
      while(i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const row = document.createElement('tr');
        const cells = splitTableRow(lines[i]);
        for(let column = 0; column < headers.length; column++) {
          const td = document.createElement('td');
          appendInlineMarkdown(td, cells[column] ?? '', options, depth + 1);
          row.appendChild(td);
        }
        tbody.appendChild(row);
        i++;
      }
      table.appendChild(tbody);
      const wrap = document.createElement('div');
      wrap.className = 'tweb-md-table-wrap';
      wrap.appendChild(table);
      parent.appendChild(wrap);
      continue;
    }

    const paragraphLines: string[] = [];
    while(i < lines.length && lines[i].trim() && (paragraphLines.length === 0 || !isBlockStart(lines[i]))) {
      paragraphLines.push(lines[i]);
      i++;
    }
    const paragraph = document.createElement('p');
    paragraph.className = 'tweb-md-paragraph';
    appendInlineMarkdown(paragraph, paragraphLines.join('\n'), options, depth + 1);
    parent.appendChild(paragraph);
  }
}

const MARKDOWN_BLOCK_RE = /(^|\n)[ \t]{0,3}(?:#{1,6}[ \t]+\S|`{3,}|~{3,}|>[ \t]?\S|[-*+][ \t]+\S|\d+[.)][ \t]+\S|\|.+\|)/;
const MARKDOWN_INLINE_RE = /\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]+\]\([^)\n]+\)|\*[^*\s][^*\n]*\*/;

/** True when `text` contains Markdown syntax worth rendering with this plugin. */
export function matchMarkdown(text: string): boolean {
  if(!text || !text.trim()) return false;
  return MARKDOWN_BLOCK_RE.test(text) || MARKDOWN_INLINE_RE.test(text);
}
