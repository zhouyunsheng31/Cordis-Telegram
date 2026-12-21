/*
 * Free-form HTML sandbox block renderer (Intelligent UI M1-H).
 *
 * Security model:
 * - iframe sandbox is exactly `allow-scripts`: no same-origin, popups,
 *   top navigation, forms, downloads etc. The iframe cannot read Telegram
 *   host DOM/storage due to the unique opaque origin.
 * - srcdoc gets a forced CSP meta before any model content:
 *   default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';
 *   img-src data: blob:; font-src data:; connect-src 'none';
 *   media-src data: blob:; form-action 'none'; frame-src 'none';
 *   base-uri 'none'. No 'unsafe-eval': model HTML cannot use eval/new Function.
 * - A tiny host-injected bridge script exposes window.twebSubmit(data) and
 *   window.twebCopy(text) and reports resize/ready via postMessage. The host
 *   validates event.source === iframe.contentWindow plus a random per-iframe
 *   token/channel/blockId before doing anything.
 * - twebSubmit never sends directly: it opens a host confirmation panel and
 *   only user confirmation calls actions.sendText + emits the structured
 *   tweb/intelligent-ui-action event. twebCopy is local clipboard only.
 * - HTML auto-execution is gated by message provenance (see classifyHtmlTrust
 *   in envelope.ts): only the trusted @a2uibot sender ID (9089737807) runs
 *   automatically; forwarded/outgoing/unknown/teaching/other senders show the
 *   title + fallback + explicit "run anyway" button instead of an iframe.
 */

import type {EnvelopeHtmlBlock, EnvelopeTrust} from './envelope';

export const HTML_SANDBOX_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "media-src data: blob:",
  "form-action 'none'",
  "frame-src 'none'",
  "base-uri 'none'"
].join('; ');

export const HTML_BRIDGE_CHANNEL = 'tweb-intelligent-ui';
export const HTML_LIMITS = Object.freeze({
  minHeight: 80,
  maxHeight: 1600,
  maxSubmitJsonChars: 12000,
  maxCopyChars: 10000,
  maxFallbackChars: 400
});

export type HtmlBlockDiagnostic = {
  kind: 'html-block' | 'html-bridge';
  message: string;
  blockId: string;
  detail?: any;
};

export type HtmlBlockCallbacks = {
  getRenderContext: () => any;
  getMessageId: () => string;
  emitAction: (payload: Record<string, any>, renderContext: any) => void;
  onDiagnostic: (diagnostic: HtmlBlockDiagnostic) => void;
  /** M2 adapter mode: confirmed submit is POSTed to /v1/actions (never sendText). */
  adapterSubmit?: (input: {blockId: string; data: any; json: string}) => boolean;
  /** M2 contract: submit requires envelope block bridge.events to include "submit". */
  getSubmitBlockedReason?: () => string | null;
  onSubmitBlocked?: (reason: string) => void;
};

function safeJsValue(value: string): string {
  return JSON.stringify(String(value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Does the model HTML declare a color scheme of its own?
 *
 * Static, conservative scan of the raw HTML: a `<meta name="color-scheme">`
 * tag, a `color-scheme:` declaration (in a `<style>` block or inline style)
 * or a `light-dark(` usage all count as a declaration. A false positive (the
 * text appears in a script string) only keeps the pre-fix behaviour: the
 * host theme is injected and the document follows it. A document that truly
 * declares a scheme must follow the host theme so M3-style fixtures keep
 * dark-bg/light-text on dark hosts; a document without any declaration must
 * NOT get a forced scheme (forcing dark would turn default text white and
 * make light cards such as q1's `.c{background:#eee}` unreadable) and instead
 * gets the default-readable background fallback (see buildBridgeScript).
 */
export function htmlDeclaresColorScheme(html: string): boolean {
  const source = String(html ?? '');
  if(/<meta\b[^>]*\bname\s*=\s*["']?\s*color-scheme/i.test(source)) return true;
  if(/color-scheme\s*:/i.test(source)) return true;
  if(/light-dark\s*\(/i.test(source)) return true;
  return false;
}

/**
 * Parse `rgb(r,g,b[,a])` from a computed color string and return its WCAG
 * relative luminance; `undefined` when unparseable or effectively transparent
 * (alpha <= 0.05). Used by the host-side luminance fallback below.
 */
export function parseComputedColorLuminance(value: string): number | undefined {
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(String(value ?? '').trim());
  if(!match) return undefined;
  const alpha = match[4] === undefined ? 1 : parseFloat(match[4]);
  if(!Number.isFinite(alpha) || alpha <= 0.05) return undefined;
  const linear = (channel: number) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(parseFloat(match[1])) + 0.7152 * linear(parseFloat(match[2])) + 0.0722 * linear(parseFloat(match[3]));
}

/** Luminance at or below this counts the host as dark when nothing else declares a theme. */
export const HOST_DARK_LUMINANCE = 0.45;

/**
 * Sandbox-side fallback that makes documents WITHOUT any color-scheme
 * declaration readable on every host theme.
 *
 * Such documents are never given a forced `color-scheme` (they keep the UA
 * default light rendering, so explicitly styled light cards keep dark text).
 * Only when BOTH `html` and `body` have fully transparent background colors
 * and neither has a background image (gradients included) do we add a canvas.
 * Otherwise we keep the model's background. Without a canvas, default black
 * text over a dark host can be unreadable (q1 measured 1.12:1).
 * Dark body text gets `#ffffff` and light body text gets `#111111`.
 * We never change text colors or backgrounds of descendant elements.
 *
 * Checks at DOM ready and again at `load`; once the fallback is in place
 * the canvas is no longer transparent, so the second check leaves it alone.
 */
function defaultReadableScript(): string {
  return `
function twebParseColor(v){
  var m=/^rgba?\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*(?:,\\s*([\\d.]+)\\s*)?\\)$/i.exec(String(v==null?'':v).trim());
  if(!m)return null;
  var a=m[4]===undefined?1:parseFloat(m[4]);
  if(isNaN(a)||a<=0.05)return null;
  return {r:+m[1],g:+m[2],b:+m[3],a:a};
}
function twebColorLum(c){
  function lin(v){v=v/255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}
  return 0.2126*lin(c.r)+0.7152*lin(c.g)+0.0722*lin(c.b);
}
function twebHasBackgroundColor(v){
  // Only treat known zero-alpha computed colors as transparent. A modern CSS
  // color can fail the RGB text parser without being transparent.
  return v!=='transparent'&&!/^rgba\\([^,]+,[^,]+,[^,]+,\\s*0\\)$/.test(v)&&!/\\/\\s*0\\)$/.test(v);
}
function twebApplyDefaultReadable(){
  try{
    var html=document.documentElement,body=document.body;
    if(!html||!body)return;
    var hs=getComputedStyle(html),bs=getComputedStyle(body);
    if(hs.backgroundImage!=='none'||bs.backgroundImage!=='none')return;
    var hb=twebHasBackgroundColor(hs.backgroundColor);
    var bb=twebHasBackgroundColor(bs.backgroundColor);
    if(hb||bb)return;
    var tc=twebParseColor(bs.color)||{r:0,g:0,b:0,a:1};
    var bg=twebColorLum(tc)>0.5?'#111111':'#ffffff';
    html.style.backgroundColor=bg;
    body.style.backgroundColor=bg;
  }catch(e){}
}
(function(){
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',twebApplyDefaultReadable);}
  else{twebApplyDefaultReadable();}
  window.addEventListener('load',twebApplyDefaultReadable);
})();
`;
}

/** Minimal host bridge injected before model scripts in srcdoc. */
export function buildBridgeScript(token: string, blockId: string, hostTheme?: 'dark' | 'light', applyDefaultReadable?: boolean): string {
  return `(function(){
var CHANNEL=${safeJsValue(HTML_BRIDGE_CHANNEL)},TOKEN=${safeJsValue(token)},BLOCK_ID=${safeJsValue(blockId)};
${hostTheme ? `document.documentElement.style.colorScheme=${safeJsValue(hostTheme)};` : ''}
${applyDefaultReadable ? defaultReadableScript() : ''}
var lastH=-1;
function send(type,extra){
  try{
    var msg={channel:CHANNEL,token:TOKEN,blockId:BLOCK_ID,type:type};
    if(extra){for(var k in extra){if(Object.prototype.hasOwnProperty.call(extra,k))msg[k]=extra[k];}}
    parent.postMessage(msg,'*');
  }catch(e){}
}
function measure(){
  try{
    var d=document.documentElement,b=document.body;
    var h=Math.max(d?d.scrollHeight:0,d?d.offsetHeight:0,b?b.scrollHeight:0,b?b.offsetHeight:0);
    if(h>0&&Math.abs(h-lastH)>=2){lastH=h;send('resize',{height:h});}
  }catch(e){}
}
window.twebSubmit=function(data){send('submit',{data:data===undefined?null:data});};
window.twebCopy=function(text){send('copy',{text:String(text==null?'':text)});};
send('ready',{});
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',measure);}
window.addEventListener('load',measure);
window.addEventListener('resize',measure);
if(typeof ResizeObserver==='function'){
  try{var ro=new ResizeObserver(function(){measure();});if(document.documentElement)ro.observe(document.documentElement);if(document.body)ro.observe(document.body);}catch(e){}
}
setInterval(measure,400);
measure();
})();`;
}

/**
 * Effective host theme for the sandbox injection, in priority order:
 *
 * 1. explicit `<meta name="color-scheme">` on the host page (dark/light);
 * 2. tweb's dark-theme marker `html.night`;
 * 3. fallback: WCAG relative luminance of the host's computed
 *    `body`/`html` background-color — a dark canvas (<= HOST_DARK_LUMINANCE)
 *    counts as dark, a light one as light, transparent/unparseable hosts
 *    return `undefined` (no injection). This makes test harnesses that only
 *    paint a dark background (no meta/night class) still get a dark host
 *    theme, without touching the document itself.
 *
 * Only consulted for HTML that declares a color scheme of its own (see
 * htmlDeclaresColorScheme); undeclared documents never get a forced scheme.
 */
export function hostColorScheme(root: Document = document): 'dark' | 'light' | undefined {
  try {
    const meta = root.head?.querySelector?.('meta[name="color-scheme"]')?.getAttribute?.('content');
    if(meta === 'dark' || meta === 'light') return meta;
    if(root.documentElement?.classList?.contains('night')) return 'dark';
    for(const element of [root.body, root.documentElement]) {
      if(!element) continue;
      const background = root.defaultView?.getComputedStyle?.(element)?.backgroundColor ?? '';
      const luminance = parseComputedColorLuminance(background);
      if(luminance !== undefined) return luminance < HOST_DARK_LUMINANCE ? 'dark' : 'light';
    }
  } catch {}
  return undefined;
}

/**
 * Inject forced CSP meta + bridge script at the start of the document head.
 *
 * `hostTheme` is only injected when the caller decided the document declares
 * a color scheme (see appendFrame): the bridge then forces
 * `color-scheme: <hostTheme>` on the root so light-dark()/scheme-aware
 * documents follow the host. `applyDefaultReadable` (undeclared documents)
 * enables the bridge-side transparent-background fallback instead; it never
 * overrides model-declared backgrounds or text colors.
 */
export function buildSandboxSrcdoc(html: string, token: string, blockId: string, hostTheme?: 'dark' | 'light', applyDefaultReadable?: boolean): string {
  const source = String(html ?? '');
  const inject = `<meta http-equiv="Content-Security-Policy" content="${HTML_SANDBOX_CSP}"><script>${buildBridgeScript(token, blockId, hostTheme, applyDefaultReadable)}</script>`;
  const headOpen = /<head\b[^>]*>/i.exec(source);
  if(headOpen && headOpen.index !== undefined) {
    const at = headOpen.index + headOpen[0].length;
    return `${source.slice(0, at)}${inject}${source.slice(at)}`;
  }
  const htmlOpen = /<html\b[^>]*>/i.exec(source);
  if(htmlOpen && htmlOpen.index !== undefined) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${source.slice(0, at)}<head>${inject}</head>${source.slice(at)}`;
  }
  const body = source.replace(/^\s*<!doctype[^>]*>/i, '');
  return `<!doctype html><html><head>${inject}</head><body>${body}</body></html>`;
}

function randomToken(): string {
  try {
    const cryptoObj = (globalThis as any).crypto;
    if(cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      cryptoObj.getRandomValues(bytes);
      let out = '';
      for(const byte of bytes) out += byte.toString(16).padStart(2, '0');
      if(out) return out;
    }
  } catch {}
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    const clipboard = (globalThis as any).navigator?.clipboard;
    if(clipboard && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    if(typeof document !== 'undefined' && document.body) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = typeof (document as any).execCommand === 'function' ?
        !!(document as any).execCommand('copy') : false;
      area.remove();
      return ok;
    }
  } catch {}
  return false;
}

function el(tag: string, className?: string, attrs?: Record<string, string>): HTMLElement {
  const node = document.createElement(tag);
  if(className) node.className = className;
  if(attrs) {
    for(const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  }
  return node;
}

export class HtmlBlockView {
  readonly node: HTMLElement;
  private block: EnvelopeHtmlBlock;
  private trust: EnvelopeTrust;
  private callbacks: HtmlBlockCallbacks;
  private key: string;
  private iframe: HTMLIFrameElement | null = null;
  private token = '';
  private messageListener: ((event: MessageEvent) => void) | null = null;
  private pendingSubmit: {data: any; json: string; text: string} | null = null;
  private confirmEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private fallbackEl: HTMLElement | null = null;
  private statusTimer: any;
  private disposed = false;

  constructor(block: EnvelopeHtmlBlock, trust: EnvelopeTrust, callbacks: HtmlBlockCallbacks) {
    this.block = block;
    this.trust = trust;
    this.callbacks = callbacks;
    this.node = el('div', 'iui-html-block');
    this.key = '';
    this.rebuild(block, trust);
  }

  /** Update in place; identical content + trust leaves the iframe untouched. */
  update(block: EnvelopeHtmlBlock, trust: EnvelopeTrust): boolean {
    if(this.disposed) return false;
    const nextKey = this.computeKey(block, trust);
    if(nextKey === this.key) {
      this.updateMeta(block, trust);
      return false;
    }
    this.rebuild(block, trust);
    return true;
  }

  private updateMeta(block: EnvelopeHtmlBlock, trust: EnvelopeTrust): void {
    this.block = block;
    this.trust = trust;
    this.node.dataset.htmlTrust = trust.reason;
    if(block.title) {
      if(!this.titleEl) {
        this.titleEl = el('div', 'iui-html-block__title');
        this.titleEl.dataset.role = 'html-title';
        this.node.insertBefore(this.titleEl, this.node.firstChild);
      }
      this.titleEl.textContent = block.title;
      this.titleEl.style.display = '';
    } else if(this.titleEl) {
      this.titleEl.style.display = 'none';
    }
    if(block.fallback) {
      if(!this.fallbackEl) {
        this.fallbackEl = this.buildFallback(block.fallback);
        this.node.appendChild(this.fallbackEl);
      }
      this.fallbackEl.textContent = block.fallback;
      this.fallbackEl.style.display = '';
    } else if(this.fallbackEl) {
      this.fallbackEl.style.display = 'none';
    }
  }

  dispose(): void {
    if(this.disposed) return;
    this.disposed = true;
    this.clearBridge();
    if(this.statusTimer) clearTimeout(this.statusTimer);
    this.statusTimer = undefined;
    this.pendingSubmit = null;
    this.confirmEl = null;
    this.statusEl = null;
    this.titleEl = null;
    this.fallbackEl = null;
    this.node.replaceChildren();
  }

  get hasFrame(): boolean {
    return !!this.iframe;
  }

  private computeKey(block: EnvelopeHtmlBlock, trust: EnvelopeTrust): string {
    return [
      block.html, block.error ?? '',
      String(!!block.sourceOnly),
      trust.trusted ? trust.reason : `untrusted:${trust.reason}`
    ].join('\u0000');
  }

  /**
   * Build the srcdoc for this block. Documents that declare a color scheme of
   * their own follow the host theme (hostColorScheme, e.g. M3 fixtures keep
   * dark-bg/light-text on dark hosts); undeclared documents keep the default
   * light scheme and get the bridge-side default-readable background fallback
   * instead (never overriding model-declared backgrounds/colors).
   */
  private buildSrcdoc(block: EnvelopeHtmlBlock): string {
    const declares = htmlDeclaresColorScheme(block.html);
    const theme = declares ? hostColorScheme() : undefined;
    return buildSandboxSrcdoc(block.html, this.token, block.id, theme, !declares);
  }

  private clearBridge(): void {
    if(this.messageListener) {
      window.removeEventListener('message', this.messageListener);
      this.messageListener = null;
    }
    this.iframe = null;
    this.token = '';
    this.pendingSubmit = null;
    this.confirmEl = null;
  }

  private rebuild(block: EnvelopeHtmlBlock, trust: EnvelopeTrust): void {
    this.clearBridge();
    this.block = block;
    this.trust = trust;
    this.key = this.computeKey(block, trust);
    this.node.replaceChildren();
    this.node.dataset.htmlTrust = trust.reason;
    this.node.dataset.htmlState = 'idle';
    delete this.node.dataset.htmlReady;
    delete this.node.dataset.htmlUserRan;
    this.titleEl = null;
    this.fallbackEl = null;
    this.statusEl = null;

    if(block.title) {
      const titleEl = el('div', 'iui-html-block__title');
      titleEl.dataset.role = 'html-title';
      titleEl.textContent = block.title;
      this.titleEl = titleEl;
      this.node.appendChild(titleEl);
    }

    if(block.error) {
      const errorEl = el('div', 'a2ui-error iui-html-block__error');
      errorEl.setAttribute('role', 'alert');
      errorEl.dataset.role = 'html-error';
      errorEl.textContent = `⚠ ${block.error}`;
      this.node.appendChild(errorEl);
      if(block.fallback) {
        this.fallbackEl = this.buildFallback(block.fallback);
        this.node.appendChild(this.fallbackEl);
      }
      return;
    }

    if(trust.trusted) {
      this.appendFrame();
    } else {
      this.appendGate(trust, block);
    }

    this.statusEl = el('div', 'iui-html-block__status');
    this.statusEl.dataset.role = 'html-status';
    this.statusEl.setAttribute('aria-live', 'polite');
    this.node.appendChild(this.statusEl);

    if(block.fallback) {
      this.fallbackEl = this.buildFallback(block.fallback);
      this.node.appendChild(this.fallbackEl);
    }
  }

  private buildFallback(fallback: string): HTMLElement {
    const fallbackEl = el('div', 'iui-html-block__fallback');
    fallbackEl.dataset.role = 'html-fallback';
    fallbackEl.textContent = fallback;
    return fallbackEl;
  }

  private appendGate(trust: EnvelopeTrust, block: EnvelopeHtmlBlock): void {
    const gate = el('div', 'iui-html-gate');
    gate.dataset.role = 'html-gate';
    gate.dataset.reason = trust.reason;
    const note = el('div', 'iui-html-gate__note');
    note.textContent = `⚠ ${trust.label}。显示文字摘要；是否运行由你决定。`;
    gate.appendChild(note);
    if(block.fallback) {
      const summary = el('div', 'iui-html-gate__summary');
      summary.textContent = block.fallback;
      gate.appendChild(summary);
    }
    const run = el('button', 'a2ui-btn a2ui-btn--tonal iui-html-gate__run');
    run.setAttribute('type', 'button');
    run.dataset.role = 'html-run-anyway';
    run.textContent = '仍要运行此交互内容（沙箱）';
    run.addEventListener('click', () => {
      if(this.disposed || this.iframe) return;
      gate.remove();
      this.appendFrame();
      this.node.dataset.htmlUserRan = 'true';
    });
    gate.appendChild(run);
    this.node.appendChild(gate);
  }

  private appendFrame(): void {
    const block = this.block;
    const token = randomToken();
    this.token = token;
    const iframe = document.createElement('iframe');
    iframe.className = 'iui-html-frame';
    // Only scripts: no allow-same-origin, popups, top-navigation or forms.
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('title', block.title || '交互 HTML 内容');
    iframe.setAttribute('data-block-id', block.id);
    iframe.setAttribute('data-html-frame', '');
    iframe.setAttribute('height', String(block.height));
    iframe.dataset.htmlHeight = String(block.height);
    iframe.style.width = '100%';
    iframe.style.border = '0';
    iframe.style.display = 'block';
    iframe.style.height = `${block.height}px`;
    iframe.setAttribute('srcdoc', this.buildSrcdoc(block));
    this.iframe = iframe;
    this.node.dataset.htmlState = 'running';

    const listener = (event: MessageEvent) => this.onWindowMessage(event, iframe, token, block.id);
    this.messageListener = listener;
    window.addEventListener('message', listener);
    this.node.appendChild(iframe);
  }

  private onWindowMessage(event: MessageEvent, iframe: HTMLIFrameElement, token: string, blockId: string): void {
    if(this.disposed || this.iframe !== iframe) return;
    if(!iframe.contentWindow || event.source !== iframe.contentWindow) return;
    const data: any = event.data;
    if(data === null || typeof data !== 'object' || Array.isArray(data)) {
      this.diagnostic('bridge 收到非法消息（不是对象）');
      return;
    }
    if(data.channel !== HTML_BRIDGE_CHANNEL || data.blockId !== blockId || data.token !== token) {
      this.diagnostic('bridge 消息校验失败（channel/token/blockId 不匹配），已忽略');
      return;
    }
    const type = data.type;
    if(type === 'ready') {
      this.node.dataset.htmlReady = 'true';
      if(iframe) iframe.dataset.htmlReady = 'true';
      return;
    }
    if(type === 'resize') {
      const raw = Number(data.height);
      if(!Number.isFinite(raw)) {
        this.diagnostic(`bridge resize 高度非法：${String(data.height)}`);
        return;
      }
      const height = Math.max(HTML_LIMITS.minHeight, Math.min(HTML_LIMITS.maxHeight, Math.round(raw)));
      iframe.style.height = `${height}px`;
      iframe.setAttribute('height', String(height));
      iframe.dataset.htmlHeight = String(height);
      return;
    }
    if(type === 'submit') {
      this.handleSubmit(data.data);
      return;
    }
    if(type === 'copy') {
      if(typeof data.text !== 'string') {
        this.diagnostic('bridge copy 的 text 必须是字符串');
        return;
      }
      if(data.text.length > HTML_LIMITS.maxCopyChars) {
        this.diagnostic('bridge copy 文本超过上限');
        return;
      }
      void this.handleCopy(data.text);
      return;
    }
    this.diagnostic(`bridge 未知消息类型：${String(type)}`);
  }

  private diagnostic(message: string, detail?: any): void {
    try {
      this.callbacks.onDiagnostic({kind: 'html-bridge', message, blockId: this.block.id, detail});
    } catch {}
  }

  private setStatus(text: string): void {
    if(this.statusTimer) clearTimeout(this.statusTimer);
    if(!this.statusEl) return;
    this.statusEl.textContent = text;
    if(!text) return;
    this.statusTimer = setTimeout(() => {
      if(this.statusEl) this.statusEl.textContent = '';
    }, 1600);
  }

  private handleSubmit(data: any): void {
    const blockedReason = this.callbacks.getSubmitBlockedReason?.();
    if(blockedReason) {
      this.callbacks.onSubmitBlocked?.(blockedReason);
      this.setStatus(blockedReason);
      return;
    }
    let json: string;
    try {
      json = JSON.stringify(data === undefined ? null : data);
    } catch (error) {
      this.diagnostic(`bridge submit 数据无法序列化：${String((error as any)?.message ?? error)}`);
      return;
    }
    if(typeof json !== 'string') {
      this.diagnostic('bridge submit 数据无法序列化为 JSON');
      return;
    }
    if(json.length > HTML_LIMITS.maxSubmitJsonChars) {
      this.diagnostic(`bridge submit 数据超过上限（${json.length} > ${HTML_LIMITS.maxSubmitJsonChars} 字符）`);
      this.setStatus('提交内容过大，未发送');
      return;
    }
    const messageId = this.callbacks.getMessageId();
    const blockId = this.block.id;
    const text = `[IntelligentUI:${messageId}:${blockId}] submit ${json}`;
    const parsed = JSON.parse(json);
    this.pendingSubmit = {data: parsed, json, text};
    this.renderConfirmPanel(parsed, json, text);
  }

  private renderConfirmPanel(data: any, json: string, text: string): void {
    if(this.confirmEl) this.confirmEl.remove();
    const panel = el('div', 'iui-html-confirm');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '确认发送');
    panel.dataset.role = 'html-submit-confirm';

    const title = el('div', 'iui-html-confirm__title');
    title.textContent = `确认发送 HTML 块「${this.block.title || this.block.id}」的结果？`;
    panel.appendChild(title);

    const summary = el('div', 'iui-html-confirm__summary');
    summary.dataset.role = 'html-submit-summary';
    const preview = json.length > 120 ? `${json.slice(0, 120)}…` : json;
    summary.textContent = `将发送到对话：${preview}`;
    panel.appendChild(summary);

    const pre = el('pre', 'iui-html-confirm__preview');
    pre.dataset.role = 'html-submit-preview';
    pre.textContent = json.length > 2000 ? `${json.slice(0, 2000)}…` : json;
    panel.appendChild(pre);

    const actions = el('div', 'iui-html-confirm__actions');
    const cancel = el('button', 'a2ui-btn a2ui-btn--tonal iui-html-confirm__cancel');
    cancel.setAttribute('type', 'button');
    cancel.dataset.role = 'html-confirm-cancel';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => {
      if(this.pendingSubmit) this.pendingSubmit = null;
      this.removeConfirmPanel();
      this.setStatus('已取消发送');
    });
    const confirm = el('button', 'a2ui-btn a2ui-btn--primary iui-html-confirm__send');
    confirm.setAttribute('type', 'button');
    confirm.dataset.role = 'html-confirm-send';
    confirm.textContent = '确认发送';
    confirm.addEventListener('click', () => this.confirmPendingSubmit());
    actions.appendChild(cancel);
    actions.appendChild(confirm);
    panel.appendChild(actions);

    this.confirmEl = panel;
    this.node.appendChild(panel);
    // Keep DOM order: confirm panel before status/fallback if they exist.
    if(this.statusEl && this.statusEl.parentNode === this.node) this.node.insertBefore(panel, this.statusEl);
    else if(this.node.lastChild !== panel) this.node.appendChild(panel);
  }

  private removeConfirmPanel(): void {
    if(this.confirmEl) {
      this.confirmEl.remove();
      this.confirmEl = null;
    }
  }

  private confirmPendingSubmit(): void {
    const pending = this.pendingSubmit;
    this.pendingSubmit = null;
    this.removeConfirmPanel();
    if(!pending) return;
    if(this.callbacks.adapterSubmit) {
      const handled = this.callbacks.adapterSubmit({blockId: this.block.id, data: pending.data, json: pending.json});
      if(handled) return;
    }
    const renderContext = this.callbacks.getRenderContext();
    const messageId = this.callbacks.getMessageId();
    const blockId = this.block.id;
    const payload = {
      type: 'submit',
      action: 'submit',
      source: 'html',
      kind: 'html',
      messageId,
      blockId,
      title: this.block.title,
      payload: pending.data,
      json: pending.json,
      text: pending.text,
      confirmed: true,
      at: Date.now()
    };
    try {
      const send = renderContext?.actions?.sendText;
      if(typeof send === 'function') {
        const result = send(pending.text, {
          source: 'intelligent-ui-html',
          messageId,
          blockId,
          intelligentUi: {type: 'submit', blockId, messageId}
        });
        if(result && typeof (result as any).then === 'function') {
          (result as Promise<any>).catch(() => {});
        }
      }
    } catch (error) {
      this.diagnostic(`sendText 调用失败：${String((error as any)?.message ?? error)}`);
    }
    try {
      this.callbacks.emitAction(payload, renderContext);
    } catch {}
    this.setStatus('已发送');
  }

  private async handleCopy(text: string): Promise<void> {
    const copied = await copyTextToClipboard(text);
    this.setStatus(copied ? '已复制' : '复制失败');
    const renderContext = this.callbacks.getRenderContext();
    try {
      this.callbacks.emitAction({
        type: 'copy',
        action: 'copy',
        source: 'html',
        kind: 'html',
        messageId: this.callbacks.getMessageId(),
        blockId: this.block.id,
        text,
        copied,
        at: Date.now()
      }, renderContext);
    } catch {}
  }
}
