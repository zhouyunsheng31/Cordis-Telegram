import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {
  createCodeHighlightRenderer,
  createInstantViewRenderer,
  createPlaceholderRenderer,
  createQuoteRenderer,
  sanitizeHighlightHtml
} from '@/plugin/plugins/renderers';
import {buildMessageRenderContext} from '@/plugin/tweb/messagePartSlots';
import {EXTRA_RENDERER_PLUGIN_IDS} from '@/plugin/plugins/renderers/ids';
import {PluginMessageMount} from '@/plugin/tweb/PluginMessageMount';
import {render} from 'solid-js/web';

function createFakeScope() {
  return {
    managers: {},
    myId: 42,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getMyId: vi.fn(() => 42)
  } as any;
}

let hosts: TwebPluginHost[] = [];

async function bootHost(options: Record<string, any> = {}) {
  resetPluginRuntime();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => createFakeScope(),
    ...options
  });
  for(const plugin of options.plugins ?? BUILTIN_PLUGINS) host.registerPlugin(plugin);
  await host.boot();
  hosts.push(host);
  setActivePluginHost(host);
  return host;
}

afterEach(async() => {
  resetPluginRuntime();
  for(const host of hosts.reverse()) {
    try { await host.dispose(); } catch {}
  }
  hosts = [];
  document.body.innerHTML = '';
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
});

describe('P5b renderer plugins', () => {
  test('boots four new renderer plugins with expected registry ids and priorities', async() => {
    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of EXTRA_RENDERER_PLUGIN_IDS) {
      expect(rows.get(id)?.enabled, id).toBe(true);
    }
    expect([...EXTRA_RENDERER_PLUGIN_IDS].sort()).toEqual([
      'renderer.code-highlight',
      'renderer.instant-view',
      'renderer.placeholder',
      'renderer.quote'
    ]);
    const host = await bootHost();
    const renderers = host.listRenderers();
    expect(renderers.map((renderer) => renderer.id)).toEqual([
      'a2ui',
      'code-highlight',
      'latex',
      'instant-view',
      'markdown',
      'quote',
      'placeholder'
    ]);
    expect(renderers.map((renderer) => renderer.priority)).toEqual([100, 90, 80, 70, 60, 55, 40]);
    for(const id of EXTRA_RENDERER_PLUGIN_IDS) {
      const info = host.getPluginInfo(id)!;
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject, id).toEqual(['messageRenderers']);
    }
  });

  test('code-highlight matches a single pre entity, sanitizes highlight HTML and enforces budgets', () => {
    const text = 'const answer = 42;';
    const entities = [{_: 'messageEntityPre', offset: 0, length: text.length, language: 'js'}] as any;
    const ctx = {text, entities};
    const highlighter = vi.fn(() => '<span class="prism-keyword">const</span> <span class="bad on-x">answer</span><script>alert(1)</script><img src=x onerror="boom">');
    const renderer = createCodeHighlightRenderer({highlighter});
    expect(renderer.match(ctx)).toBe(true);
    expect(renderer.match({text, entities: []})).toBe(false);
    expect(renderer.match({text: 'plain text', entities: [{_: 'messageEntityPre', offset: 0, length: 5, language: 'js'}] as any})).toBe(false);

    const node = renderer.render(ctx) as HTMLElement;
    expect(node.tagName).toBe('PRE');
    expect(node.classList.contains('code')).toBe(true);
    expect(node.querySelector('.code-header-name')?.textContent).toBe('JavaScript');
    expect(node.querySelector('.code-header-copy')).toBeTruthy();
    expect(node.querySelector('.code-header-toggle-wrap')).toBeTruthy();
    const code = node.querySelector('code.code-code') as HTMLElement;
    expect(code.dataset.language).toBe('js');
    expect(code.querySelector('span.prism-keyword')?.textContent).toBe('const');
    expect(code.querySelector('span.bad')).toBeNull();
    expect(code.querySelector('script')).toBeNull();
    expect(code.querySelector('img')).toBeNull();
    expect(code.textContent).toContain('alert(1)');
    expect(highlighter).toHaveBeenCalledTimes(1);

    // budget: over maxCodeLength skips highlighting, keeps safe text
    const spy = vi.fn(() => '<span class="prism-keyword">const</span>');
    const budgeted = createCodeHighlightRenderer({maxCodeLength: 4, highlighter: spy});
    const small = budgeted.render({text, entities}) as HTMLElement;
    expect(spy).not.toHaveBeenCalled();
    expect(small.querySelector('code.code-code')?.textContent).toBe(text);
  });

  test('sanitizeHighlightHtml keeps only allowlisted spans/text', () => {
    const fragment = sanitizeHighlightHtml('<span class="prism-string" data-x="1" onclick="evil()">ok</span><b>bold</b><a href="javascript:alert(1)">link</a>');
    const container = document.createElement('div');
    container.append(fragment);
    expect(container.querySelectorAll('span')).toHaveLength(1);
    expect(container.querySelector('span')?.className).toBe('prism-string');
    expect(container.querySelector('b')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('[onclick]')).toBeNull();
    expect(container.textContent).toContain('ok');
    expect(container.textContent).toContain('bold');
  });

  test('code-highlight plugin registers in host registry, honors fenced opt-in and falls back when disabled', async() => {
    const host = await bootHost();
    const text = 'const x = 1;';
    const entities = [{_: 'messageEntityPre', offset: 0, length: text.length, language: 'js'}] as any;
    expect(host.getMessageRenderers().select({text, entities})?.id).toBe('code-highlight');
    expect(host.getMessageRenderers().select({text: 'plain text', entities: []})).toBeUndefined();

    await host.disable('renderer.code-highlight');
    expect(host.getMessageRenderers().select({text, entities})).toBeUndefined();
    await host.enable('renderer.code-highlight');

    await host.setPluginConfig('renderer.code-highlight', {fenced: true});
    const fencedText = '```json\n{"a": 1}\n```';
    expect(host.getMessageRenderers().select({text: fencedText, entities: []})?.id).toBe('code-highlight');
    await host.setPluginConfig('renderer.code-highlight', {fenced: false});
    expect(host.getMessageRenderers().select({text: fencedText, entities: []})?.id).toBe('markdown');
  });

  test('quote renderer renders entity blockquotes and markdown quotes, and loses to markdown by default', async() => {
    const host = await bootHost();
    const entityCtx = {
      text: 'quoted text',
      entities: [{_: 'messageEntityBlockquote', offset: 0, length: 11, pFlags: {collapsed: true}}] as any
    };
    const quote = createQuoteRenderer();
    expect(quote.match(entityCtx)).toBe(true);
    const blockquote = quote.render(entityCtx) as HTMLElement;
    expect(blockquote.tagName).toBe('BLOCKQUOTE');
    expect(blockquote.classList.contains('quote-block')).toBe(true);
    expect(blockquote.classList.contains('is-collapsed')).toBe(true);
    expect(blockquote.textContent).toBe('quoted text');

    const mdCtx = {text: '> line one\n> line two', entities: [] as any[]};
    expect(quote.match(mdCtx)).toBe(true);
    expect((quote.render(mdCtx) as HTMLElement).textContent).toBe('line one\nline two');

    // markdown has higher priority and claims markdown quotes by default
    expect(host.getMessageRenderers().select(mdCtx)?.id).toBe('markdown');
    expect(host.getMessageRenderers().select(entityCtx)?.id).toBe('quote');
    await host.disable('markdown');
    expect(host.getMessageRenderers().select(mdCtx)?.id).toBe('quote');
    await host.disable('renderer.quote');
    expect(host.getMessageRenderers().select(entityCtx)).toBeUndefined();
    await host.enable('markdown');
    await host.enable('renderer.quote');
    expect(host.getMessageRenderers().select(entityCtx)?.id).toBe('quote');
  });

  test('placeholder renderer declines by default, renders bounded preview when configured', async() => {
    const host = await bootHost();
    const longText = 'x'.repeat(50);
    expect(host.getMessageRenderers().select({text: longText})).toBeUndefined();
    const renderer = createPlaceholderRenderer({maxChars: 20, previewChars: 5, label: '…trimmed'});
    expect(renderer.match({text: 'short'})).toBe(false);
    expect(renderer.match({text: longText})).toBe(true);
    const node = renderer.render({text: longText}) as HTMLElement;
    expect(node.className).toBe('tweb-placeholder-message');
    expect(node.dataset.reason).toBe('chars');
    expect(node.dataset.total).toBe('50');
    expect(node.querySelector('.tweb-placeholder-preview')?.textContent).toBe('xxxxx');
    expect(node.querySelector('.tweb-placeholder-mark')?.textContent).toBe('…trimmed');

    const lineRenderer = createPlaceholderRenderer({maxLines: 2});
    expect(lineRenderer.match({text: 'a\nb\nc'})).toBe(true);
    expect(lineRenderer.match({text: 'a\nb'})).toBe(false);

    await host.setPluginConfig('renderer.placeholder', {maxChars: 10});
    const result = host.getMessageRenderers().render({text: longText});
    expect(result?.rendererId).toBe('placeholder');
    expect((result?.output as HTMLElement).querySelector('.tweb-placeholder-mark')).toBeTruthy();
    await host.disable('renderer.placeholder');
    expect(host.getMessageRenderers().select({text: longText})).toBeUndefined();
  });

  test('instant-view renderer is opt-in, renders safe cached-page blocks and disables cleanly', async() => {
    const host = await bootHost();
    const ctx = {
      text: '',
      media: {
        _: 'messageMediaWebPage',
        webpage: {
          _: 'webPage',
          cached_page: {
            blocks: [
              {_: 'pageBlockTitle', text: {_: 'textPlain', text: 'IV Title'}},
              {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Hello IV'}},
              {_: 'pageBlockPreformatted', text: {_: 'textPlain', text: 'code block'}},
              {_: 'pageBlockHtml', text: {_: 'textPlain', text: '<script>alert(1)</script>'}}
            ]
          }
        }
      }
    };
    expect(createInstantViewRenderer().match(ctx)).toBe(false);
    expect(host.getMessageRenderers().select(ctx as any)).toBeUndefined();

    await host.setPluginConfig('renderer.instant-view', {inlinePreview: true, maxBlocks: 3});
    const result = host.getMessageRenderers().render(ctx as any);
    expect(result?.rendererId).toBe('instant-view');
    const node = result?.output as HTMLElement;
    expect(node.className).toBe('tweb-iv-preview');
    expect(node.dataset.blocks).toBe('4');
    expect(node.querySelectorAll('.tweb-iv-title')).toHaveLength(1);
    expect(node.querySelector('.tweb-iv-paragraph')?.textContent).toBe('Hello IV');
    expect(node.querySelector('.tweb-iv-code')?.textContent).toBe('code block');
    expect(node.querySelectorAll('script')).toHaveLength(0);
    // maxBlocks=3 stops before the generic html block
    expect(node.children).toHaveLength(3);

    await host.disable('renderer.instant-view');
    expect(host.getMessageRenderers().select(ctx as any)).toBeUndefined();
  });

  test('buildMessageRenderContext exposes read-only entities/media/peer/richMessage fields', () => {
    const media = {_: 'messageMediaPhoto', photo: {_: 'photo'}};
    const entities = [{_: 'messageEntityBold', offset: 0, length: 4}];
    const message = {
      _: 'message',
      peerId: 'user:7',
      mid: 9,
      date: 1700000000,
      message: 'bold',
      entities,
      media,
      rich_message: {_: 'richMessage', blocks: [] as any[]},
      views: 12
    };
    const ctx = buildMessageRenderContext({text: 'bold', message});
    expect(ctx.message).toBe(message);
    expect(ctx.messageId).toBe('user:7:9');
    expect(ctx.peerId).toBe('user:7');
    expect(ctx.mid).toBe(9);
    expect(ctx.entities).toEqual(entities);
    expect(ctx.entities).not.toBe(entities);
    expect(ctx.media).toBe(media);
    expect(ctx.attachments).toEqual([media]);
    expect(ctx.peer).toEqual({id: 'user:7', type: 'user'});
    expect(ctx.richMessage).toEqual({_: 'richMessage', blocks: []});
    expect(ctx.date).toBe(1700000000);
    expect(ctx.views).toBe(12);
  });

  test('config tree excludes new renderer plugins via URL and plans minimal/renderers bundle', async() => {
    const filtered = applyUrlFilter(DEFAULT_PLUGIN_CONFIG, '?plugins=-renderer.quote,-ui.bubble.poll');
    const byId = Object.fromEntries(filtered.map((row) => [row.id, row]));
    expect(byId['renderer.quote'].enabled).toBe(false);
    expect(byId['ui.bubble.poll'].enabled).toBe(false);
    expect(byId['renderer.code-highlight'].enabled).toBe(true);
    expect(byId['ui.bubble.reply'].enabled).toBe(true);

    const {resolvePluginPlan, PLUGIN_BUNDLES} = await import('@/plugin/plan');
    const base = {
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: ''
    };
    const minimal = resolvePluginPlan({...base, profile: 'minimal'});
    for(const id of EXTRA_RENDERER_PLUGIN_IDS) {
      expect(minimal.disabled[id], id).toBe('config:profile');
    }
    expect(PLUGIN_BUNDLES.renderers.plugins?.map((row: any) => row.id)).toEqual([...EXTRA_RENDERER_PLUGIN_IDS]);
    const standard = resolvePluginPlan({...base, profile: 'standard'});
    for(const id of EXTRA_RENDERER_PLUGIN_IDS) {
      expect(standard.enabled, id).toContain(id);
    }
  });

  test('PluginMessageMount passes extended context fields to renderers', async() => {
    await bootHost();
    const entities = [{_: 'messageEntityBold', offset: 0, length: 5}];
    const media = {_: 'messageMediaWebPage', webpage: {_: 'webPage', cached_page: {blocks: [] as any[]}}};
    const message = {
      _: 'message',
      peerId: 'channel:5',
      mid: 12,
      date: 1700000000,
      message: 'hello',
      entities,
      media,
      rich_message: {_: 'richMessage', blocks: [] as any[]},
      views: 7
    };
    let captured: any;
    const renderer: any = {
      id: 'capture',
      pluginId: 'test.capture',
      priority: 10,
      render: (ctx: any) => {
        captured = ctx;
        const span = document.createElement('span');
        span.className = 'captured';
        return span;
      }
    };
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => PluginMessageMount({
      renderer,
      text: () => 'hello',
      message: () => message as any
    }), container);
    expect(container.querySelector('.captured')).toBeTruthy();
    expect(captured.text).toBe('hello');
    expect(captured.peerId).toBe('channel:5');
    expect(captured.mid).toBe(12);
    expect(captured.messageId).toBe('channel:5:12');
    expect(captured.entities).toEqual(entities);
    expect(captured.media).toBe(media);
    expect(captured.richMessage).toEqual({_: 'richMessage', blocks: []});
    expect(captured.peer).toEqual({id: 'channel:5', type: 'channel'});
    expect(captured.attachments).toEqual([media]);
    expect(captured.views).toBe(7);
    expect(captured.date).toBe(1700000000);
    dispose();
  });

  test('existing markdown/latex/a2ui renderers remain intact alongside P5b renderers', async() => {
    const host = await bootHost();
    const registry = host.getMessageRenderers();
    expect(registry.select({text: '**bold**'})?.id).toBe('markdown');
    expect(registry.select({text: 'Use $x^2$ here'})?.id).toBe('latex');
    const a2uiText = '```a2ui\n' + JSON.stringify({a2ui: {version: 'v1.0', surfaceId: 's1', messages: [{createSurface: {surfaceId: 's1', catalogId: 'loom.basic.v1', components: [{id: 'root', component: 'Text', text: 'hi'}]}}]}}) + '\n```';
    expect(registry.select({text: a2uiText})?.id).toBe('a2ui');
    await host.disable('renderer.quote');
    await host.disable('renderer.code-highlight');
    expect(registry.select({text: '**bold**'})?.id).toBe('markdown');
  });

  test('quote renderer respects maxChars budget', () => {
    const quote = createQuoteRenderer({maxChars: 5});
    expect(quote.match({text: '> 12345', entities: []})).toBe(true);
    expect(quote.match({text: '> 123456', entities: []})).toBe(false);
    expect(quote.render({text: '> 123456', entities: []})).toBeUndefined();
  });
});


import {applyUrlPluginFilter} from '@/plugin/config';
function applyUrlFilter(rows: any[], search: string) {
  return applyUrlPluginFilter(rows, search);
}
