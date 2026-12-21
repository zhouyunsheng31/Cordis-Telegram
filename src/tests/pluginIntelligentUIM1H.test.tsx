import {afterEach, describe, expect, test, vi} from 'vitest';
import fixture from '../../docs/plugin-intelligentui-m1h-trig-example.json';

vi.mock('@lib/richTextProcessor/wrapRichText', () => ({
  default: (text: string) => {
    const fragment = document.createDocumentFragment();
    fragment.append(document.createTextNode(text));
    return fragment;
  }
}));

import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {ENVELOPE_LIMITS, TRUSTED_HTML_BOT_IDS, classifyHtmlTrust, htmlBlockContentKey, parseIntelligentEnvelope} from '@/plugin/plugins/a2ui/envelope';
import {HTML_BRIDGE_CHANNEL, HTML_SANDBOX_CSP, HOST_DARK_LUMINANCE, buildSandboxSrcdoc, hostColorScheme, htmlDeclaresColorScheme, parseComputedColorLuminance} from '@/plugin/plugins/a2ui/htmlBlock';
import {getEnvelopeDiagnostics} from '@/plugin/plugins/a2ui/envelopeView';
import {evaluateExpression, parseExpression} from '@/plugin/plugins/a2ui/expr';
import {resetSurfaceStateMemoryForTests} from '@/plugin/plugins/a2ui/stateStore';

function createFakeScope() {
  const listeners = new Map<string, Set<(...args: any[]) => any>>();
  const sent: any[] = [];
  const scope: any = {
    sent,
    managers: {
      appMessagesManager: {
        sendText: vi.fn(async (options: any) => {
          sent.push(options);
        })
      }
    },
    myId: 42,
    addEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      if(!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    }),
    removeEventListener: vi.fn(),
    getMyId: vi.fn(() => 42)
  };
  return scope;
}

let hosts: TwebPluginHost[] = [];
let controllers: Array<{dispose: () => void}> = [];

async function bootHost() {
  resetPluginRuntime();
  resetSurfaceStateMemoryForTests();
  const scope = createFakeScope();
  const host = new TwebPluginHost({silent: true, getRootScope: () => scope});
  for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
  await host.boot();
  hosts.push(host);
  setActivePluginHost(host);
  return {host, scope};
}

const flush = async() => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

async function waitFor(check: () => boolean, timeout = 8000, label = 'condition') {
  const started = Date.now();
  while(!check()) {
    if(Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

async function mountText(text: string, message: any = {peerId: 1, mid: 2}) {
  const {createSolidMessageText} = await import('@components/chat/bubbleParts/solidMessageText');
  const element = document.createElement('div');
  document.body.appendChild(element);
  const controller = createSolidMessageText(element, {
    sourceRevision: 1,
    source: {_: 'textWithEntities', text, entities: []},
    phase: 'final'
  }, {message: () => message});
  controllers.push(controller);
  return {element, controller};
}

function updateText(controller: any, text: string, revision = 2) {
  return controller.update({
    sourceRevision: revision,
    source: {_: 'textWithEntities', text, entities: []},
    phase: 'final'
  });
}

const A2UI_BOT_ID = 9089737807;

function trustedMessage(mid: number, extra: Record<string, any> = {}) {
  return {peerId: 1, mid, fromId: A2UI_BOT_ID, ...extra};
}

function makeEnvelope(blocks: any[], extra: Record<string, any> = {}) {
  return {version: '1.0', id: extra.id ?? 'reply-test', revision: extra.revision ?? 1, blocks, ...(extra.teaching ? {teaching: true} : {})};
}

function htmlBlock(id: string, html: string, extra: Record<string, any> = {}) {
  return {id, kind: 'html', title: `标题 ${id}`, fallback: `摘要 ${id}`, height: 360, html, ...extra};
}

function tokenFromSrcdoc(srcdoc: string): string {
  const match = /TOKEN=("(?:[^"\\]|\\.)*")/.exec(srcdoc);
  expect(match, 'bridge token in srcdoc').toBeTruthy();
  return JSON.parse(match![1]);
}

function readBlockIdFromSrcdoc(srcdoc: string): string {
  const match = /BLOCK_ID=("(?:[^"\\]|\\.)*")/.exec(srcdoc);
  expect(match, 'bridge blockId in srcdoc').toBeTruthy();
  return JSON.parse(match![1]);
}

function sendBridgeMessage(iframe: HTMLIFrameElement, data: any) {
  const source = iframe.contentWindow;
  window.dispatchEvent(new MessageEvent('message', {source: source as any, data}));
}

function lastBridgeToken(iframe: HTMLIFrameElement): {token: string; blockId: string} {
  const srcdoc = iframe.getAttribute('srcdoc') ?? '';
  return {token: tokenFromSrcdoc(srcdoc), blockId: readBlockIdFromSrcdoc(srcdoc)};
}

afterEach(async() => {
  for(const controller of controllers) {
    try { controller.dispose(); } catch {}
  }
  controllers = [];
  resetPluginRuntime();
  resetSurfaceStateMemoryForTests();
  for(const host of hosts.reverse()) {
    try { await host.dispose(); } catch {}
  }
  hosts = [];
  document.body.innerHTML = '';
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  vi.unstubAllGlobals();
});

describe('Intelligent UI @expr engine', () => {
  test('arithmetic, precedence, logic, ternary, functions and radians', () => {
    expect(evaluateExpression('1 + 2 * 3')).toBe(7);
    expect(evaluateExpression('(1 + 2) * 3')).toBe(9);
    expect(evaluateExpression('2 ** 3 ** 2')).toBe(512);
    expect(evaluateExpression('-2 ** 2')).toBe(-4);
    expect(evaluateExpression('7 % 4 + 10 / 4')).toBe(5.5);
    expect(evaluateExpression('"a" + "b" + 1')).toBe('ab1');
    expect(evaluateExpression('true && !false')).toBe(true);
    expect(evaluateExpression('false || (1 < 2 && 2 <= 2)')).toBe(true);
    expect(evaluateExpression('3 != 4 ? "yes" : "no"')).toBe('yes');
    expect(evaluateExpression('null == null')).toBe(true);
    expect(evaluateExpression('2 == "2"')).toBe(true);
    expect(evaluateExpression('"b" > "a"')).toBe(true);
    expect(evaluateExpression('min(3, 1, 2)')).toBe(1);
    expect(evaluateExpression('max(3, 1, 2)')).toBe(3);
    expect(evaluateExpression('abs(-4.5)')).toBe(4.5);
    expect(evaluateExpression('round(1.236, 2)')).toBe(1.24);
    expect(evaluateExpression('floor(1.9) + ceil(1.1)')).toBe(3);
    expect(evaluateExpression('sqrt(9)')).toBe(3);
    expect(evaluateExpression('pow(2, 10)')).toBe(1024);
    expect(evaluateExpression('clamp(15, 0, 10)')).toBe(10);
    expect(evaluateExpression('len("abc") + len("de")')).toBe(5);
    expect(evaluateExpression('len(path("/arr")) + len(path("/obj"))', {dataModel: {arr: [1, 2, 3], obj: {a: 1, b: 2}}})).toBe(5);
    expect(evaluateExpression('if(path("/ok"), "on", "off")', {dataModel: {ok: false}})).toBe('off');
    // Trigonometry is radians; pi/e constants are available.
    expect(evaluateExpression('sin(pi / 2)')).toBeCloseTo(1, 10);
    expect(evaluateExpression('cos(pi)')).toBeCloseTo(-1, 10);
    expect(evaluateExpression('tan(pi / 4)')).toBeCloseTo(1, 10);
    expect(evaluateExpression('asin(1)')).toBeCloseTo(Math.PI / 2, 10);
    expect(evaluateExpression('acos(0)')).toBeCloseTo(Math.PI / 2, 10);
    expect(evaluateExpression('atan2(1, 1)')).toBeCloseTo(Math.PI / 4, 10);
    expect(evaluateExpression('sin(0) + cos(0)')).toBe(1);
  });

  test('path(), Repeat item scope and diagnostics on invalid expressions', () => {
    const dataModel = {cpu: 4, memory: 2, items: [{name: '甲', qty: 2}], nested: {ok: true}};
    expect(evaluateExpression('path("/cpu") * 5 + path("/nested/ok")', {dataModel})).toBeUndefined();
    expect(evaluateExpression('path("/cpu") * 5', {dataModel})).toBe(20);
    expect(evaluateExpression('false ? 1 : path("/cpu") > 2 ? "big" : "small"', {dataModel})).toBe('big');
    expect(evaluateExpression('path("/missing")', {dataModel})).toBeUndefined();
    const ctx = {dataModel, hasItem: true, item: {name: '甲', qty: 3}, index: 1};
    expect(evaluateExpression('path("@item.name")', ctx)).toBe('甲');
    expect(evaluateExpression('path("@item")', ctx)).toEqual({name: '甲', qty: 3});
    expect(evaluateExpression('path("@index")', ctx)).toBe(1);
    expect(evaluateExpression('item("qty") * 2', ctx)).toBe(6);
    expect(evaluateExpression('item()', ctx)).toEqual({name: '甲', qty: 3});
    expect(evaluateExpression('index() + 1', ctx)).toBe(2);
    expect(evaluateExpression('item("name")', {dataModel})).toBeUndefined();
    expect(evaluateExpression('@item.name', ctx)).toBeUndefined();

    const diagnostics: any[] = [];
    const onDiagnostic = (diagnostic: any) => diagnostics.push(diagnostic);
    expect(evaluateExpression('1 / 0', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('5 % 0', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('sqrt(-1)', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('tan(pi / 2)', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('unknownFn(1)', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('eval("1+1")', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('constructor("return 1")()', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('1 +', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('path("/cpu") / path("/zero")', {dataModel: {cpu: 4, zero: 0}, onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('/cpu + 1', {onDiagnostic})).toBeUndefined();
    expect(evaluateExpression('1 + 2', {onDiagnostic})).toBe(3);
    expect(diagnostics.length).toBeGreaterThanOrEqual(10);
    expect(diagnostics.every((entry) => typeof entry.message === 'string' && entry.message.length > 0)).toBe(true);
    expect(() => parseExpression('1 +')).toThrow();
    // No eval/Function in the evaluator source.
    expect(evaluateExpression('(function(){return 1})()', {onDiagnostic})).toBeUndefined();
  });
});

describe('Intelligent UI mixed envelope + HTML sandbox', () => {
  test('renders markdown + trusted HTML + single-layer A2UI block in order and isolates surfaces', async() => {
    const {host, scope} = await bootHost();
    const actions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));

    const a2uiBlock = {
      version: 'v1.0',
      surfaceId: 'inner',
      catalogId: 'intelligent.ui.v1',
      messages: [{
        createSurface: {
          surfaceId: 'inner',
          catalogId: 'intelligent.ui.v1',
          dataModel: {n: 2},
          components: [
            {id: 'root', component: 'Column', children: ['title', 'val', 'submit']},
            {id: 'title', component: 'Heading', text: '块内 A2UI', level: 2},
            {id: 'val', component: 'Text', text: {'@expr': 'path("/n") * 3'}, prefix: 'n×3='},
            {
              id: 'submit',
              component: 'Button',
              text: '提交块内值',
              action: {event: {name: 'inner_submit', context: {n: {'@path': '/n'}, tripled: {'@expr': 'path("/n") * 3'}}}}
            }
          ]
        }
      }]
    };
    const envelope = makeEnvelope([
      {id: 'b1', kind: 'markdown', text: '说明文字 **安全** <b>不解析</b>'},
      htmlBlock('b2', '<!doctype html><html><body><div id="demo">hello</div><script>window.twebSubmit&&0</script></body></html>'),
      {id: 'b3', kind: 'a2ui', a2ui: a2uiBlock}
    ]);
    const text = JSON.stringify(envelope);
    const {element} = await mountText(text, trustedMessage(501));
    await waitFor(() => !!element.querySelector('.iui-block[data-block-id="b3"] .a2ui-surface'), 10000, 'a2ui block surface');
    await waitFor(() => !!element.querySelector('[data-node-id="val"]'), 5000, 'a2ui block content');

    const blocks = [...element.querySelectorAll('.intelligent-ui-envelope > .iui-block')];
    expect(blocks.map((node) => [node.getAttribute('data-block-id'), node.getAttribute('data-block-kind'), node.getAttribute('data-block-index')])).toEqual([
      ['b1', 'markdown', '0'],
      ['b2', 'html', '1'],
      ['b3', 'a2ui', '2']
    ]);
    const md = blocks[0] as HTMLElement;
    expect(md.querySelector('strong')?.textContent).toBe('安全');
    expect(md.querySelector('b')).toBeNull();
    expect(md.textContent).toContain('<b>不解析</b>');

    const htmlWrap = blocks[1];
    expect(htmlWrap.getAttribute('data-html-trust')).toBe('trusted-bot');
    const iframe = htmlWrap.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.hasAttribute('allow')).toBe(false);
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.getAttribute('title')).toContain('标题');
    expect(iframe.style.height).toBe('360px');
    const srcdoc = iframe.getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain(`content="${HTML_SANDBOX_CSP}"`);
    expect(srcdoc).toContain("script-src 'unsafe-inline'");
    expect(srcdoc).not.toContain('unsafe-eval');
    expect(srcdoc).toContain('window.twebSubmit');
    expect(srcdoc).toContain('window.twebCopy');
    const cspIdx = srcdoc.indexOf('Content-Security-Policy');
    const scriptIdx = srcdoc.indexOf('window.twebSubmit');
    expect(cspIdx).toBeGreaterThan(-1);
    expect(scriptIdx).toBeGreaterThan(cspIdx);
    expect(srcdoc.indexOf('window.twebSubmit')).toBeLessThan(srcdoc.indexOf('id="demo"'));
    expect(htmlWrap.querySelector('[data-role="html-fallback"]')?.textContent).toContain('摘要 b2');

    const a2uiWrap = blocks[2];
    expect(a2uiWrap.querySelector('.a2ui-surface')?.getAttribute('data-surface-id')).toBe('inner');
    expect(a2uiWrap.querySelector('h2')?.textContent).toBe('块内 A2UI');
    // Technical Chrome (surface id / catalog id / renderer mark) is not shown to users.
    expect(a2uiWrap.querySelector('.a2ui-chrome')).toBeNull();
    expect(a2uiWrap.textContent).not.toContain('intelligent.ui.v1');
    expect(a2uiWrap.querySelector('.a2ui-surface')?.getAttribute('data-catalog-id')).toBe('intelligent.ui.v1');
    await waitFor(() => a2uiWrap.querySelector('[data-node-id="val"]')?.textContent === 'n×3=6', 5000, 'expr text render');
    const button = a2uiWrap.querySelector('[data-node-id="submit"]') as HTMLButtonElement;
    expect(button).toBeTruthy();
    button.click();
    await flush();
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      surfaceId: 'inner',
      messageId: '1:501#b3',
      name: 'inner_submit',
      context: {n: 2, tripled: 6}
    });
    expect(scope.sent.map((entry: any) => entry.text)).toEqual(['[A2UI:inner] inner_submit {"n":2,"tripled":6}']);

    const service = host.getService<any>('a2ui');
    const blockSurface = service.getSurface('inner', '1:501#b3');
    expect(blockSurface).toBeTruthy();
    // Old top-level message with the same surfaceId stays separate from the block.
    const old = await mountText(JSON.stringify({
      a2ui: {
        version: 'v1.0',
        surfaceId: 'inner',
        messages: [{createSurface: {surfaceId: 'inner', catalogId: 'loom.basic.v1', components: [
          {id: 'root', component: 'Column', children: ['t']},
          {id: 't', component: 'Text', text: '旧消息'}
        ]}}]
      }
    }), {peerId: 1, mid: 502});
    await waitFor(() => old.element.querySelector('.a2ui-surface')?.textContent?.includes('旧消息'), 5000, 'old surface');
    expect(service.getSurface('inner')?.surfaceId).toBe('inner');
    expect(service.listSurfaces().filter((entry: any) => entry.surfaceId === 'inner')).toHaveLength(2);
    expect(service.getSurface('inner', '1:502')?.getData('')).toEqual({});
    expect(service.getSurface('inner', '1:501#b3')?.getData('/n')).toBe(2);
  });

  test('HTML bridge validates source/token and handles resize, copy, submit confirmation, cancel and diagnostics', async() => {
    const {host, scope} = await bootHost();
    const intelligentActions: any[] = [];
    host.root.on('tweb/intelligent-ui-action' as any, (payload: any) => intelligentActions.push(payload));

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true});

    const envelope = makeEnvelope([
      {id: 'b1', kind: 'markdown', text: 'HTML 桥测试'},
      htmlBlock('b2', '<!doctype html><html><body><button id="x">x</button></body></html>', {title: '桥测试', fallback: '桥测试摘要'})
    ]);
    const {element} = await mountText(JSON.stringify(envelope), trustedMessage(502));
    await waitFor(() => !!element.querySelector('iframe'), 5000, 'iframe rendered');
    const iframe = element.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    const {token, blockId} = lastBridgeToken(iframe);
    expect(token.length).toBeGreaterThanOrEqual(16);
    expect(blockId).toBe('b2');

    // Another message's iframe gets a different random token; a token from
    // the first iframe cannot be replayed by the second iframe.
    const second = await mountText(JSON.stringify(envelope), trustedMessage(503));
    await waitFor(() => !!second.element.querySelector('iframe'), 5000, 'second iframe');
    const secondIframe = second.element.querySelector('iframe') as HTMLIFrameElement;
    const secondToken = lastBridgeToken(secondIframe).token;
    expect(secondToken).not.toBe(token);
    sendBridgeMessage(secondIframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 510});
    expect(secondIframe.style.height).toBe('360px');

    // Wrong source (not this iframe) is ignored.
    window.dispatchEvent(new MessageEvent('message', {source: window as any, data: {
      channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 510
    }}));
    expect(iframe.style.height).toBe('360px');

    // Right source, wrong channel/token/blockId is ignored and recorded.
    const send = (data: any) => sendBridgeMessage(iframe, data);
    send({channel: HTML_BRIDGE_CHANNEL, token: 'forged-token', blockId, type: 'resize', height: 510});
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId: 'other', type: 'resize', height: 510});
    send({channel: 'wrong-channel', token, blockId, type: 'resize', height: 510});
    expect(iframe.style.height).toBe('360px');
    let diagnostics = getEnvelopeDiagnostics(element);
    expect(diagnostics.filter((entry) => entry.kind === 'html-bridge' && entry.message.includes('校验失败')).length).toBeGreaterThanOrEqual(1);

    // Resize clamps to [80, 1600] and ignores non-finite values.
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'ready'});
    expect(element.querySelector('.iui-html-block')?.getAttribute('data-html-ready')).toBe('true');
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 500});
    expect(iframe.style.height).toBe('500px');
    expect(iframe.dataset.htmlHeight).toBe('500');
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 5000});
    expect(iframe.style.height).toBe('1600px');
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 10});
    expect(iframe.style.height).toBe('80px');
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 'bad'});
    expect(iframe.style.height).toBe('80px');
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'mystery', foo: 1});
    diagnostics = getEnvelopeDiagnostics(element);
    expect(diagnostics.some((entry) => entry.message.includes('未知消息类型'))).toBe(true);
    expect(diagnostics.some((entry) => entry.message.includes('resize 高度非法'))).toBe(true);

    // Copy is local only: no chat message, no submit event.
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'copy', text: '复制这段'});
    await flush();
    await waitFor(() => writeText.mock.calls.length === 1, 2000, 'clipboard write');
    expect(writeText).toHaveBeenCalledWith('复制这段');
    expect(scope.sent).toHaveLength(0);
    expect(intelligentActions.filter((entry) => entry.type === 'submit')).toHaveLength(0);
    expect(intelligentActions.some((entry) => entry.type === 'copy' && entry.copied === true && entry.text === '复制这段')).toBe(true);
    expect(element.querySelector('[data-role="html-status"]')?.textContent).toBe('已复制');

    // Submit never sends directly: confirmation layer first; cancel sends nothing.
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'submit', data: {angle: 45, values: [1, 2]}});
    await flush();
    expect(scope.sent).toHaveLength(0);
    expect(intelligentActions.filter((entry) => entry.type === 'submit')).toHaveLength(0);
    const confirm = element.querySelector('[data-role="html-submit-confirm"]');
    expect(confirm).toBeTruthy();
    expect(confirm?.querySelector('[data-role="html-submit-summary"]')?.textContent).toContain('{"angle":45');
    (confirm?.querySelector('[data-role="html-confirm-cancel"]') as HTMLButtonElement).click();
    await flush();
    expect(element.querySelector('[data-role="html-submit-confirm"]')).toBeNull();
    expect(scope.sent).toHaveLength(0);
    expect(intelligentActions.filter((entry) => entry.type === 'submit')).toHaveLength(0);

    // Confirmed submit calls sendText with fixed format + emits structured event.
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'submit', data: {angle: 90, sin: 1}});
    await flush();
    const confirm2 = element.querySelector('[data-role="html-submit-confirm"]') as HTMLElement;
    expect(confirm2).toBeTruthy();
    (confirm2.querySelector('[data-role="html-confirm-send"]') as HTMLButtonElement).click();
    await flush();
    expect(scope.sent.map((entry: any) => entry.text)).toEqual(['[IntelligentUI:1:502:b2] submit {"angle":90,"sin":1}']);
    expect(scope.sent[0].peerId).toBe(1);
    expect(intelligentActions.filter((entry) => entry.type === 'submit')).toHaveLength(1);
    expect(intelligentActions.find((entry) => entry.type === 'submit')).toMatchObject({
      kind: 'html',
      source: 'html',
      type: 'submit',
      messageId: '1:502',
      blockId: 'b2',
      payload: {angle: 90, sin: 1},
      confirmed: true
    });
    expect(element.querySelector('[data-role="html-submit-confirm"]')).toBeNull();

    // Oversized submit payload is rejected without showing confirm/sending.
    send({channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'submit', data: {big: 'x'.repeat(13000)}});
    await flush();
    expect(element.querySelector('[data-role="html-submit-confirm"]')).toBeNull();
    expect(scope.sent).toHaveLength(1);
    expect(getEnvelopeDiagnostics(element).some((entry) => entry.message.includes('submit 数据超过上限'))).toBe(true);
  });

  test('HTML auto-run gate blocks forwarded, outgoing, unknown-origin and code-teaching messages', async() => {
    const {scope} = await bootHost();
    const envelope = makeEnvelope([
      {id: 'm1', kind: 'markdown', text: '说明'},
      htmlBlock('h1', '<!doctype html><html><body><svg id="g"></svg></body></html>', {title: '门禁标题', fallback: '门禁摘要'})
    ]);
    const text = JSON.stringify(envelope);

    const forwarded = await mountText(text, {peerId: 1, mid: 601, fromId: 777, fwd_from: {from_id: 9}});
    await waitFor(() => !!forwarded.element.querySelector('.iui-html-block'), 5000, 'forwarded block');
    expect(forwarded.element.querySelector('iframe')).toBeNull();
    expect(forwarded.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('forwarded');
    expect(forwarded.element.querySelector('[data-role="html-fallback"]')?.textContent).toBe('门禁摘要');
    expect(forwarded.element.querySelector('[data-role="html-title"]')?.textContent).toBe('门禁标题');
    expect(forwarded.element.querySelector('[data-role="html-gate"]')?.textContent).toContain('转发');
    // Explicit click runs it in the sandbox.
    (forwarded.element.querySelector('[data-role="html-run-anyway"]') as HTMLButtonElement).click();
    await waitFor(() => !!forwarded.element.querySelector('iframe'), 2000, 'run anyway iframe');
    const iframe = forwarded.element.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect((iframe.getAttribute('srcdoc') ?? '')).toContain(HTML_SANDBOX_CSP);
    expect(forwarded.element.querySelector('.iui-html-block')?.getAttribute('data-html-user-ran')).toBe('true');

    const outgoing = await mountText(text, {peerId: 1, mid: 602, fromId: 42, pFlags: {out: true}});
    expect(outgoing.element.querySelector('iframe')).toBeNull();
    expect(outgoing.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('outgoing');

    const outFlag = await mountText(text, {peerId: 1, mid: 603, fromId: 42, out: true});
    expect(outFlag.element.querySelector('iframe')).toBeNull();
    expect(outFlag.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('outgoing');

    const unknown = await mountText(text, {peerId: 1, mid: 604});
    expect(unknown.element.querySelector('iframe')).toBeNull();
    expect(unknown.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('unknown-origin');

    const noMessage = await mountText(text, null);
    expect(noMessage.element.querySelector('iframe')).toBeNull();
    expect(noMessage.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('unknown-origin');

    const fwdFromId = await mountText(text, {peerId: 1, mid: 605, fromId: 777, fwdFromId: 9});
    expect(fwdFromId.element.querySelector('iframe')).toBeNull();
    expect(fwdFromId.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('forwarded');

    // Code-teaching: markdown block containing an html code fence gates HTML blocks.
    const teaching = makeEnvelope([
      {id: 't1', kind: 'markdown', text: '教学示例：\n```html\n<div>hi</div>\n```'},
      htmlBlock('h2', '<!doctype html><html><body><p>demo</p></body></html>')
    ]);
    const teachingView = await mountText(JSON.stringify(teaching), trustedMessage(606));
    expect(teachingView.element.querySelector('iframe')).toBeNull();
    expect(teachingView.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('teaching');

    const explicitTeaching = makeEnvelope([htmlBlock('h3', '<!doctype html><html><body><p>demo</p></body></html>')], {teaching: true});
    const teachingView2 = await mountText(JSON.stringify(explicitTeaching), trustedMessage(607));
    expect(teachingView2.element.querySelector('iframe')).toBeNull();
    expect(teachingView2.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('teaching');

    // Only the exact original sender @a2uibot ID auto-runs HTML. Another
    // fromId (even with a viaBotId) must stay manual.
    const otherSender = await mountText(text, {peerId: 1, mid: 608, fromId: 777});
    expect(otherSender.element.querySelector('iframe')).toBeNull();
    expect(otherSender.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('untrusted-sender');
    expect(otherSender.element.querySelector('[data-role="html-fallback"]')?.textContent).toBe('门禁摘要');
    expect(otherSender.element.querySelector('[data-role="html-title"]')?.textContent).toBe('门禁标题');
    expect(otherSender.element.querySelector('[data-role="html-gate"]')?.textContent).toContain('白名单');
    expect(otherSender.element.querySelector('.iui-html-block')?.getAttribute('data-html-trust')).toBe('untrusted-sender');

    const otherWithViaBot = await mountText(text, {peerId: 1, mid: 609, fromId: 777, viaBotId: A2UI_BOT_ID});
    expect(otherWithViaBot.element.querySelector('iframe')).toBeNull();
    expect(otherWithViaBot.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('untrusted-sender');

    const viaBotWithoutFromId = await mountText(text, {peerId: 1, mid: 610, viaBotId: A2UI_BOT_ID});
    expect(viaBotWithoutFromId.element.querySelector('iframe')).toBeNull();
    expect(viaBotWithoutFromId.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('unknown-origin');

    // Trusted ID works both as number and string; forwarded/outgoing from the
    // trusted ID still stay manual.
    const trustedString = await mountText(text, {peerId: 1, mid: 611, fromId: String(A2UI_BOT_ID)});
    await waitFor(() => !!trustedString.element.querySelector('iframe'), 3000, 'trusted string fromId auto-run');
    expect(trustedString.element.querySelector('.iui-html-block')?.getAttribute('data-html-trust')).toBe('trusted-bot');
    const trustedNumber = await mountText(text, trustedMessage(612));
    await waitFor(() => !!trustedNumber.element.querySelector('iframe'), 3000, 'trusted number fromId auto-run');
    expect(trustedNumber.element.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');

    const trustedForwarded = await mountText(text, trustedMessage(613, {fwd_from: {from_id: 9}}));
    expect(trustedForwarded.element.querySelector('iframe')).toBeNull();
    expect(trustedForwarded.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('forwarded');
    const trustedOutgoing = await mountText(text, trustedMessage(614, {pFlags: {out: true}}));
    expect(trustedOutgoing.element.querySelector('iframe')).toBeNull();
    expect(trustedOutgoing.element.querySelector('[data-role="html-gate"]')?.getAttribute('data-reason')).toBe('outgoing');

    // No message calls reach sendText; gating is purely local.
    expect(scope.sent).toHaveLength(0);

    // Pure classification helper matches the context-derived fields.
    expect(TRUSTED_HTML_BOT_IDS).toEqual(['9089737807']);
    expect(classifyHtmlTrust({fromId: A2UI_BOT_ID, message: {fromId: A2UI_BOT_ID}}, null, null)).toEqual({trusted: true, reason: 'trusted-bot', label: ''});
    expect(classifyHtmlTrust({fromId: String(A2UI_BOT_ID), message: {fromId: String(A2UI_BOT_ID)}}, null, null)).toEqual({trusted: true, reason: 'trusted-bot', label: ''});
    expect(classifyHtmlTrust({fromId: 777, message: {fromId: 777}}, null, null).reason).toBe('untrusted-sender');
    expect(classifyHtmlTrust({fromId: 777, viaBotId: A2UI_BOT_ID, message: {fromId: 777, viaBotId: A2UI_BOT_ID}}, null, null).reason).toBe('untrusted-sender');
    expect(classifyHtmlTrust({message: {viaBotId: A2UI_BOT_ID}}, null, null).reason).toBe('unknown-origin');
    expect(classifyHtmlTrust({forwarded: true, fromId: A2UI_BOT_ID, message: {fromId: A2UI_BOT_ID}}, null, null).reason).toBe('forwarded');
    expect(classifyHtmlTrust({fromMe: true, fromId: A2UI_BOT_ID, message: {fromId: A2UI_BOT_ID}}, null, null).reason).toBe('outgoing');
    expect(classifyHtmlTrust({}, null, null).reason).toBe('unknown-origin');
    // Config override supports custom trusted bot IDs (number or string).
    expect(classifyHtmlTrust({fromId: 12345, message: {fromId: 12345}}, null, null, ['12345'])).toEqual({trusted: true, reason: 'trusted-bot', label: ''});
    expect(classifyHtmlTrust({fromId: A2UI_BOT_ID, message: {fromId: A2UI_BOT_ID}}, null, null, []).reason).toBe('untrusted-sender');
  });

  test('envelope limits, truncation, unknown blocks and malformed fallbacks do not white-screen', async() => {
    const {host} = await bootHost();
    // Long title/fallback are truncated and oversized HTML renders fallback + error, no iframe.
    const tooBig = makeEnvelope([
      htmlBlock('big', 'x'.repeat(ENVELOPE_LIMITS.maxHtmlChars + 5), {title: 'T'.repeat(300), fallback: 'F'.repeat(600)}),
      htmlBlock('empty', ''),
      {id: 'u1', kind: 'mystery', title: '未知块标题', fallback: '未知块摘要', text: '未知块文本'},
      {id: 'm1', kind: 'markdown', text: '仍然后面正常渲染'}
    ]);
    const parsedBig = parseIntelligentEnvelope(JSON.stringify(tooBig));
    expect(parsedBig).toBeTruthy();
    const bigHtmlBlock = parsedBig!.blocks[0];
    expect(bigHtmlBlock.kind).toBe('html');
    if(bigHtmlBlock.kind === 'html') {
      expect(bigHtmlBlock.title.length).toBeLessThanOrEqual(ENVELOPE_LIMITS.maxTitleChars);
      expect(bigHtmlBlock.fallback.length).toBeLessThanOrEqual(ENVELOPE_LIMITS.maxFallbackChars);
      expect(bigHtmlBlock.error).toContain('长度超过上限');
      expect(bigHtmlBlock.html).toBe('');
    }
    const view = await mountText(JSON.stringify(tooBig), trustedMessage(701));
    await waitFor(() => !!view.element.querySelector('.intelligent-ui-envelope'), 5000, 'oversized envelope');
    const blocks = [...view.element.querySelectorAll('.intelligent-ui-envelope > .iui-block')];
    expect(blocks.map((node) => node.getAttribute('data-block-id'))).toEqual(['big', 'empty', 'u1', 'm1']);
    expect(blocks[0].querySelector('iframe')).toBeNull();
    expect(blocks[0].querySelector('[data-role="html-error"]')?.textContent).toContain('超过上限');
    expect(blocks[0].querySelector('[data-role="html-fallback"]')?.textContent?.startsWith('F')).toBe(true);
    expect(blocks[1].querySelector('[data-role="html-error"]')?.textContent).toContain('缺少 html');
    expect(blocks[2].querySelector('[data-role="block-error"]')?.textContent).toContain('未知块类型');
    expect(blocks[2].querySelector('[data-role="block-title"]')?.textContent).toBe('未知块标题');
    expect(blocks[2].querySelector('[data-role="block-fallback"]')?.textContent).toBe('未知块摘要');
    expect(blocks[3].textContent).toContain('仍然后面正常渲染');

    // M2 source rules: inline html + source together is a format error and
    // degrades the block with fallback; source-only is M2-only in M1-H.
    const validSha = 'a'.repeat(64);
    const validSrc = {url: `/v1/blocks/${validSha}`, sha256: validSha, bytes: 10, mime: 'text/html'};
    const sourceConflict = makeEnvelope([
      htmlBlock('both', '<!doctype html><html><body>x</body></html>', {source: {url: 'https://example.com/a.html'}, title: '冲突标题', fallback: '冲突摘要'}),
      htmlBlock('onlySrc', '', {html: undefined, source: validSrc, title: '来源标题', fallback: '来源摘要'}),
      htmlBlock('emptyInlineSrc', '', {source: {url: '/b.html'}, title: '空内联与来源', fallback: '空内联摘要'}),
      {id: 'after', kind: 'markdown', text: '冲突块之后正常'}
    ]);
    const parsedConflict = parseIntelligentEnvelope(JSON.stringify(sourceConflict));
    expect(parsedConflict).toBeTruthy();
    const bothBlock = parsedConflict!.blocks[0] as any;
    expect(bothBlock.kind).toBe('html');
    expect(bothBlock.html).toBe('');
    expect(bothBlock.error).toContain('同时包含内联 html 与 source');
    const sourceBlock = parsedConflict!.blocks[1] as any;
    expect(sourceBlock.kind).toBe('html');
    expect(sourceBlock.html).toBe('');
    expect(sourceBlock.error).toBeUndefined();
    expect(sourceBlock.source).toBeTruthy();
    const emptyInlineSource = parsedConflict!.blocks[2] as any;
    expect(emptyInlineSource.kind).toBe('html');
    expect(emptyInlineSource.html).toBe('');
    expect(emptyInlineSource.error).toContain('同时包含内联 html 与 source');
    const conflictView = await mountText(JSON.stringify(sourceConflict), trustedMessage(706));
    await waitFor(() => !!conflictView.element.querySelector('.intelligent-ui-envelope'), 5000, 'source conflict envelope');
    const conflictBlocks = [...conflictView.element.querySelectorAll('.intelligent-ui-envelope > .iui-block')];
    expect(conflictBlocks.map((node) => node.getAttribute('data-block-id'))).toEqual(['both', 'onlySrc', 'emptyInlineSrc', 'after']);
    for(const index of [0, 1, 2]) {
      expect(conflictBlocks[index].querySelector('iframe')).toBeNull();
      expect(conflictBlocks[index].querySelector('[data-role="html-fallback"]')).toBeTruthy();
    }
    expect(conflictBlocks[0].querySelector('[data-role="html-error"]')?.textContent).toContain('同时包含内联 html 与 source');
    expect(conflictBlocks[0].querySelector('[data-role="html-fallback"]')?.textContent).toBe('冲突摘要');
    expect(conflictBlocks[1].querySelector('[data-role="html-error"]')?.textContent).toContain('M2');
    expect(conflictBlocks[1].querySelector('[data-role="html-fallback"]')?.textContent).toBe('来源摘要');
    expect(conflictBlocks[2].querySelector('[data-role="html-error"]')?.textContent).toContain('同时包含内联 html 与 source');
    expect(conflictBlocks[2].querySelector('[data-role="html-fallback"]')?.textContent).toBe('空内联摘要');
    expect(conflictBlocks[3].textContent).toContain('冲突块之后正常');

    // Blocks count limit: 42 blocks -> 40 + one limit notice, no crash.
    const many = makeEnvelope(Array.from({length: 42}, (_, i) => ({id: `b${i}`, kind: 'markdown', text: `行 ${i}`})));
    const parsedMany = parseIntelligentEnvelope(JSON.stringify(many));
    expect(parsedMany!.blocks).toHaveLength(ENVELOPE_LIMITS.maxBlocks + 1);
    const lastManyBlock = parsedMany!.blocks[parsedMany!.blocks.length - 1];
    expect(lastManyBlock.kind).toBe('unknown');
    expect((lastManyBlock as any).fallback).toContain('超过上限');
    const manyView = await mountText(JSON.stringify(many), trustedMessage(702));
    await waitFor(() => !!manyView.element.querySelector('.intelligent-ui-envelope'), 5000, 'many blocks');
    expect(manyView.element.querySelectorAll('.intelligent-ui-envelope > .iui-block')).toHaveLength(ENVELOPE_LIMITS.maxBlocks + 1);

    // Not envelopes: empty blocks, arbitrary JSON, malformed fence -> original renderer path.
    expect(parseIntelligentEnvelope(JSON.stringify({version: '1.0', blocks: []}))).toBeNull();
    expect(parseIntelligentEnvelope('{"hello":"world"}')).toBeNull();
    expect(parseIntelligentEnvelope('```intelligentui\n{"version":"1.0","blocks":[\n```')).toBeNull();
    expect(parseIntelligentEnvelope(JSON.stringify({a2ui: {surfaceId: 'x', messages: []}}))).toBeNull();
    const emptyBlocks = await mountText(JSON.stringify({version: '1.0', blocks: []}), trustedMessage(703));
    expect(emptyBlocks.element.querySelector('.intelligent-ui-envelope')).toBeNull();
    expect(emptyBlocks.element.textContent).toContain('"blocks"');
    const badFence = await mountText('```intelligentui\n{"version":"1.0","blocks":[\n```', trustedMessage(704));
    expect(badFence.element.querySelector('.intelligent-ui-envelope')).toBeNull();
    expect(badFence.element.querySelector('.tweb-plugin-message[data-plugin-renderer="markdown"]')).toBeTruthy();

    // Old A2UI payload keeps working through the same renderer id.
    const old = await mountText(JSON.stringify({
      a2ui: {
        version: 'v1.0',
        surfaceId: 'legacy-still',
        messages: [{createSurface: {surfaceId: 'legacy-still', catalogId: 'loom.basic.v1', components: [
          {id: 'root', component: 'Column', children: ['t']},
          {id: 't', component: 'Heading', text: '旧格式兼容'}
        ]}}]
      }
    }), trustedMessage(705));
    await waitFor(() => old.element.querySelector('.a2ui-surface h2')?.textContent === '旧格式兼容', 5000, 'legacy');
    const service = host.getService<any>('a2ui');
    expect(service.parseEnvelope(JSON.stringify(makeEnvelope([{id: 'x', kind: 'markdown', text: 'hi'}])))?.id).toBe('reply-test');
    expect(service.htmlSandboxCsp).toBe(HTML_SANDBOX_CSP);
    expect(service.trustedHtmlBotIds).toEqual(['9089737807']);
  });

  test('revision merge preserves identical HTML iframe state, replaces changed HTML, ignores stale revisions and keeps block ids', async() => {
    const {host} = await bootHost();
    const surfaceEnvelope = (title: string, revision: number, htmlText: string, markdownText: string) => makeEnvelope([
      {id: 'intro', kind: 'markdown', text: markdownText},
      htmlBlock('demo', `<!doctype html><html><body><div id="marker">${htmlText}</div></body></html>`),
      {
        id: 'ui',
        kind: 'a2ui',
        a2ui: {
          version: 'v1.0',
          surfaceId: 'inside',
          catalogId: 'intelligent.ui.v1',
          messages: [{
            createSurface: {
              surfaceId: 'inside',
              catalogId: 'intelligent.ui.v1',
              dataModel: {n: 1},
              components: [
                {id: 'root', component: 'Column', children: ['title', 'val']},
                {id: 'title', component: 'Heading', text: title, level: 3},
                {id: 'val', component: 'Text', text: {'@expr': 'path("/n") + 1'}}
              ]
            }
          }]
        }
      }
    ], {id: 'reply-stable', revision});

    const {element, controller} = await mountText(JSON.stringify(surfaceEnvelope('UI v1', 1, 'HTML-V1', '正文 v1')), trustedMessage(801));
    await waitFor(() => !!element.querySelector('iframe') && !!element.querySelector('.iui-block[data-block-id="ui"] .a2ui-surface'), 10000, 'initial envelope');
    await waitFor(() => element.querySelector('[data-node-id="title"]')?.textContent === 'UI v1', 5000, 'v1 heading');
    const iframe1 = element.querySelector('iframe') as HTMLIFrameElement;
    const md1 = element.querySelector('.iui-block[data-block-id="intro"]') as HTMLElement;
    const surface1 = element.querySelector('.iui-block[data-block-id="ui"] .a2ui-surface') as HTMLElement;
    (iframe1 as any).__keepState = 'alive';
    iframe1.dataset.marker = 'keep';
    // Simulate local drag state / custom property on the iframe node.
    expect(tokenFromSrcdoc(iframe1.getAttribute('srcdoc')!)).toBeTruthy();

    // Revision 2: markdown + a2ui title change, HTML block identical -> same iframe untouched.
    expect(updateText(controller, JSON.stringify(surfaceEnvelope('UI v2', 2, 'HTML-V1', '正文 v2')), 2)).toBe(true);
    await flush();
    await waitFor(() => element.querySelector('[data-node-id="title"]')?.textContent === 'UI v2', 5000, 'v2 heading');
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision')).toBe('2');
    expect(element.querySelector('.iui-block[data-block-id="intro"]')).toBe(md1);
    expect(md1.textContent).toContain('正文 v2');
    expect(element.querySelector('iframe')).toBe(iframe1);
    expect((iframe1 as any).__keepState).toBe('alive');
    expect(iframe1.dataset.marker).toBe('keep');
    expect(element.querySelector('.iui-block[data-block-id="ui"] .a2ui-surface')).toBe(surface1);
    expect(element.querySelector('[data-node-id="val"]')?.textContent).toBe('2');

    // Revision 3: HTML content changes -> only that block's iframe is replaced.
    expect(updateText(controller, JSON.stringify(surfaceEnvelope('UI v3', 3, 'HTML-V2', '正文 v2')), 3)).toBe(true);
    await flush();
    await waitFor(() => element.querySelector('iframe') !== iframe1, 5000, 'iframe replaced');
    const iframe2 = element.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe2).not.toBe(iframe1);
    expect((iframe2 as any).__keepState).toBeUndefined();
    expect(iframe2.getAttribute('srcdoc')).toContain('HTML-V2');
    expect(iframe2.getAttribute('srcdoc')).not.toContain('HTML-V1');
    expect(element.querySelector('.iui-block[data-block-id="intro"]')).toBe(md1);
    expect(element.querySelector('.a2ui-surface')).toBe(surface1);
    await waitFor(() => element.querySelector('[data-node-id="title"]')?.textContent === 'UI v3', 5000, 'v3 heading');

    // Stale revision 2 arriving later is ignored entirely.
    expect(updateText(controller, JSON.stringify(surfaceEnvelope('UI stale', 2, 'HTML-OLD', '旧正文')), 4)).toBe(true);
    await flush();
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision')).toBe('3');
    expect(element.querySelector('iframe')).toBe(iframe2);
    expect(element.querySelector('[data-node-id="title"]')?.textContent).toBe('UI v3');

    // Same revision but changed HTML content is merged (content-key based).
    expect(updateText(controller, JSON.stringify(surfaceEnvelope('UI v3', 3, 'HTML-V3', '正文 v2')), 5)).toBe(true);
    await flush();
    await waitFor(() => (element.querySelector('iframe')?.getAttribute('srcdoc') ?? '').includes('HTML-V3'), 5000, 'same revision html update');
    const iframe3 = element.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe3).not.toBe(iframe2);

    // Removing a block removes its node; remaining blocks survive.
    const withoutHtml = makeEnvelope([
      {id: 'ui', kind: 'a2ui', a2ui: (surfaceEnvelope('UI v4', 4, 'HTML-V3', '正文 v2') as any).blocks[2].a2ui}
    ], {id: 'reply-stable', revision: 4});
    expect(updateText(controller, JSON.stringify(withoutHtml), 6)).toBe(true);
    await flush();
    expect(element.querySelector('iframe')).toBeNull();
    expect(element.querySelector('.iui-block[data-block-id="intro"]')).toBeNull();
    expect(element.querySelector('.iui-block[data-block-id="ui"] .a2ui-surface')).toBe(surface1);
    await waitFor(() => element.querySelector('[data-node-id="title"]')?.textContent === 'UI v4', 5000, 'v4 heading');

    // Block order / ids are stable; changed envelope id forces a full remount.
    const reordered = makeEnvelope([
      {id: 'tail', kind: 'markdown', text: '尾部'},
      {id: 'intro', kind: 'markdown', text: '开头'}
    ], {id: 'reply-stable', revision: 5});
    expect(updateText(controller, JSON.stringify(reordered), 7)).toBe(true);
    await flush();
    const ordered = [...element.querySelectorAll('.intelligent-ui-envelope > .iui-block')];
    expect(ordered.map((node) => node.getAttribute('data-block-id'))).toEqual(['tail', 'intro']);
    const introNode = ordered[1];
    expect(introNode.textContent).toContain('开头');
    expect(host.getService<any>('a2ui').getSurface('inside', '1:801#ui')).toBeFalsy();

    // A different envelope id is not merged in place: the mount layer remounts it.
    const previousNode = element.querySelector('.intelligent-ui-envelope');
    expect(updateText(controller, JSON.stringify(makeEnvelope([
      {id: 'fresh', kind: 'markdown', text: '新消息包'}
    ], {id: 'reply-other', revision: 1})), 8)).toBe(true);
    await flush();
    await waitFor(() => element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-id') === 'reply-other', 5000, 'id remount');
    expect(element.querySelector('.intelligent-ui-envelope')).not.toBe(previousNode);
    expect(element.querySelector('.intelligent-ui-envelope')?.textContent).toContain('新消息包');
  });

  test('fixture: compact unit-circle HTML example is valid, within wire limits and renders in the real chain', async() => {
    const raw = JSON.stringify(fixture);
    const fixtureEnvelope: any = fixture;
    const html = fixtureEnvelope.blocks.find((block: any) => block.kind === 'html').html as string;
    expect(html.length).toBeLessThanOrEqual(2500);
    expect(raw.length).toBeLessThan(4096);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).toContain('twebSubmit');
    expect(html).toContain('M.sin');
    expect(html).toContain('pointerdown');
    expect(html).not.toContain('eval(');
    expect(html).not.toContain('new Function');

    const envelope = parseIntelligentEnvelope(raw);
    expect(envelope).toBeTruthy();
    expect(envelope!.id).toBe('reply-trig-unit-circle');
    expect(envelope!.blocks.map((block) => block.kind)).toEqual(['markdown', 'html', 'markdown']);
    const htmlBlockParsed = envelope!.blocks[1];
    expect(htmlBlockParsed.kind).toBe('html');
    // Fixture HTML must be a complete self-contained document.
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('</html>');

    const {host} = await bootHost();
    const {element} = await mountText(raw, trustedMessage(901, {peerId: 1}));
    await waitFor(() => !!element.querySelector('.intelligent-ui-envelope'), 5000, 'fixture envelope');
    const blocks = [...element.querySelectorAll('.intelligent-ui-envelope > .iui-block')];
    expect(blocks.map((node) => node.getAttribute('data-block-id'))).toEqual(['b1', 'b2', 'b3']);
    expect(blocks[0].textContent).toContain('拖动单位圆');
    expect(blocks[2].textContent).toContain('tan');
    const iframe = blocks[1].querySelector('iframe') as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.hasAttribute('allow')).toBe(false);
    const srcdoc = iframe.getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain(HTML_SANDBOX_CSP);
    expect(srcdoc).not.toContain('unsafe-eval');
    expect(srcdoc.indexOf('Content-Security-Policy')).toBeLessThan(srcdoc.indexOf('<style>'));
    expect(srcdoc).toContain('id="s"');
    expect(srcdoc).toContain('viewBox="0 0 280 280"');
    expect(srcdoc).toContain('把当前角度发给助手');
    // M3 fixture fixes: quoted SVG attrs (no swallowed self-closing slash),
    // explicit geometry elements with non-zero boxes, light/dark theme tokens,
    // no float narrow-layout clipping.
    const svgMarkup = html.slice(html.indexOf('<svg'), html.indexOf('</svg>') + 6);
    expect(svgMarkup).not.toMatch(/\s[a-zA-Z-]+=(?!["'])/);
    expect(svgMarkup).toMatch(/<rect id="co"[^>]*\/>/);
    expect(svgMarkup).toMatch(/<rect id="ra"[^>]*\/>/);
    expect(svgMarkup).toMatch(/<rect id="si"[^>]*\/>/);
    expect(svgMarkup).toMatch(/<rect id="ta"[^>]*\/>/);
    expect(svgMarkup).toContain('<circle id="p"');
    expect(html).toContain('color-scheme:light dark');
    expect(html).toContain('light-dark(');
    expect(html).toContain('color:light-dark(#fff,#111)');
    expect(html).not.toContain('float:');
    expect(html).toContain('touch-action:none');
    // Declared color-scheme documents follow the injected host theme (M3
    // trig fixture keeps dark-bg/light-text on dark hosts); undeclared
    // documents get NO forced scheme and instead the bridge-side
    // default-readable background fallback.
    expect(buildSandboxSrcdoc('<html><head></head><body>x</body></html>', 'tok2', 'b2', 'dark')).toContain('colorScheme="dark"');
    expect(buildSandboxSrcdoc('<html><head></head><body>x</body></html>', 'tok2', 'b2', 'light')).toContain('colorScheme="light"');
    // The trig fixture HTML itself declares a color scheme, so appendFrame
    // would keep injecting the host theme for it.
    expect(htmlDeclaresColorScheme(html)).toBe(true);
    // No host theme + default-readable flag: no colorScheme injection, but
    // the transparent-background fallback is present and keyed on the text
    // color (light text -> #111 canvas, dark text -> #fff canvas).
    const undeclaredDoc = buildSandboxSrcdoc('<html><head></head><body>x</body></html>', 'tok2', 'b2', undefined, true);
    expect(undeclaredDoc).not.toContain('colorScheme=');
    expect(undeclaredDoc).toContain('twebApplyDefaultReadable');
    expect(undeclaredDoc).toContain('if(hb||bb)return;');
    expect(undeclaredDoc).not.toContain('if(!hb||!bb)return;');
    expect(undeclaredDoc).toContain("if(hs.backgroundImage!=='none'||bs.backgroundImage!=='none')return;");
    expect(undeclaredDoc).toContain("twebColorLum(tc)>0.5?'#111111':'#ffffff'");
    expect(undeclaredDoc).toContain('DOMContentLoaded');
    // With a host theme AND the default-readable flag the bridge carries
    // both paths (the flag is only ever set for undeclared docs in
    // appendFrame, but the builder must not drop it).
    expect(buildSandboxSrcdoc('<html><head></head><body>x</body></html>', 'tok2', 'b2', 'dark', false)).not.toContain('twebApplyDefaultReadable');
    expect(blocks[1].querySelector('[data-role="html-fallback"]')?.textContent).toContain('单位圆交互演示');
    expect(host.getService<any>('a2ui').parseEnvelope(raw)?.blocks.length).toBe(3);
    // buildSandboxSrcdoc handles headless fragments and preserves model scripts.
    const fragmentDoc = buildSandboxSrcdoc('<div id="f">x</div><script>1+1</script>', 'tok', 'b');
    expect(fragmentDoc).toContain('Content-Security-Policy');
    expect(fragmentDoc).toContain('<body><div id="f">x</div>');
    expect(fragmentDoc).toContain('tok');
    expect(htmlBlockContentKey(htmlBlockParsed as any, {trusted: true, reason: 'trusted-bot', label: ''})).toContain('<!doctype html>');
    expect(htmlBlockContentKey(htmlBlockParsed as any, {trusted: true, reason: 'trusted-bot', label: ''})).toContain('trusted-bot');
  });
});

describe('Intelligent UI sandbox default readable colors (undeclared color-scheme documents)', () => {
  test('htmlDeclaresColorScheme detects meta color-scheme, color-scheme: declarations and light-dark()', () => {
    expect(htmlDeclaresColorScheme('<!doctype html><html><head><meta name="color-scheme" content="dark"></head><body>x</body></html>')).toBe(true);
    expect(htmlDeclaresColorScheme('<html><head><meta content="light dark" name="color-scheme"></head><body>x</body></html>')).toBe(true);
    expect(htmlDeclaresColorScheme('<style>:root{color-scheme:light dark;}</style><div>x</div>')).toBe(true);
    expect(htmlDeclaresColorScheme('<div style="color-scheme: dark">x</div>')).toBe(true);
    expect(htmlDeclaresColorScheme('<style>.c{color:light-dark(#fff,#111)}</style>')).toBe(true);
    expect(htmlDeclaresColorScheme('<style>.c{background:#eee}</style><h3>单位圆</h3>')).toBe(false);
    expect(htmlDeclaresColorScheme('<div id="nt">no scheme at all</div>')).toBe(false);
    expect(htmlDeclaresColorScheme('')).toBe(false);
  });

  test('parseComputedColorLuminance parses rgb/rgba and rejects transparent/unparseable', () => {
    expect(parseComputedColorLuminance('rgb(255, 255, 255)')).toBeCloseTo(1, 5);
    expect(parseComputedColorLuminance('rgb(0, 0, 0)')).toBeCloseTo(0, 5);
    expect(parseComputedColorLuminance('rgb(11, 18, 32)')).toBeLessThan(HOST_DARK_LUMINANCE);
    expect(parseComputedColorLuminance('rgb(238, 238, 238)')).toBeGreaterThan(HOST_DARK_LUMINANCE);
    expect(parseComputedColorLuminance('rgba(0, 0, 0, 0)')).toBeUndefined();
    expect(parseComputedColorLuminance('rgba(255, 255, 255, 0.03)')).toBeUndefined();
    expect(parseComputedColorLuminance('rgba(255, 255, 255, 0.5)')).toBeCloseTo(1, 5);
    expect(parseComputedColorLuminance('transparent')).toBeUndefined();
    expect(parseComputedColorLuminance('')).toBeUndefined();
  });

  test('hostColorScheme: meta > night > computed background luminance > undefined', () => {
    // jsdom's document: no meta, no night class, transparent default body.
    expect(hostColorScheme(document)).toBeUndefined();

    const meta = document.createElement('meta');
    meta.setAttribute('name', 'color-scheme');
    meta.setAttribute('content', 'dark');
    document.head.appendChild(meta);
    expect(hostColorScheme(document)).toBe('dark');
    meta.setAttribute('content', 'light');
    expect(hostColorScheme(document)).toBe('light');
    meta.remove();

    document.documentElement.classList.add('night');
    expect(hostColorScheme(document)).toBe('dark');
    document.documentElement.classList.remove('night');

    // Luminance fallback: a dark harness host that only paints a background.
    document.body.style.backgroundColor = 'rgb(11, 18, 32)';
    expect(hostColorScheme(document)).toBe('dark');
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';
    expect(hostColorScheme(document)).toBe('light');
    document.body.style.backgroundColor = 'rgba(0, 0, 0, 0)';
    expect(hostColorScheme(document)).toBeUndefined();
    document.body.style.backgroundColor = '';
  });
});

describe('Intelligent UI Repeat, visible and @expr binding in real render chain', () => {
  test('generic Repeat keyed list with @item/@index/action context, visible filtering, Table/expr and stable keys on reorder', async() => {
    const {host, scope} = await bootHost();
    const actions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));

    const makePayload = (revision: number, dataOverride: any) => ({
      a2ui: {
        version: 'v1.0',
        surfaceId: 'repeat-expr',
        messages: [{
          createSurface: {
            surfaceId: 'repeat-expr',
            catalogId: 'intelligent.ui.v1',
            dataModel: {
              base: 10,
              factor: 2,
              show: true,
              items: [
                {id: 'a', code: 'C-A', name: '甲', qty: 2, done: false},
                {id: 'b', code: 'C-B', name: '乙', qty: 5, done: true}
              ],
              codes: [
                {code: 'X1', label: '一号'},
                {code: 'X2', label: '二号'}
              ],
              emptyList: [],
              ...dataOverride
            },
            components: [
              {id: 'root', component: 'Column', children: ['title', 'hiddenText', 'hiddenPanel', 'badge', 'exprText', 'repeat', 'repeatCodes', 'emptyRepeat', 'summaryTable', 'actionsBlock'], gap: 8},
              {id: 'title', component: 'Heading', level: 2, text: {'@expr': 'path("/base") * path("/factor") > 15 ? "高" : "低"'}},
              {id: 'hiddenText', component: 'Text', text: '不应出现', visible: {'@expr': '1 / 0 > 0'}},
              {id: 'hiddenPanel', component: 'Card', visible: false, children: ['missingChild']},
              {id: 'badge', component: 'Badge', text: '条件显示', visible: {'@path': '/show'}},
              {id: 'exprText', component: 'Text', text: {'@expr': '"合计 " + (path("/base") + path("/factor"))'}},
              {
                id: 'repeat',
                component: 'Repeat',
                items: {'@path': '/items'},
                keyField: 'id',
                children: ['row', 'rowDoneBadge'],
                emptyText: '没有待办'
              },
              {
                id: 'row',
                component: 'Row',
                children: ['rowText', 'rowLabel', 'rowAction']
              },
              {id: 'rowText', component: 'Text', text: {'@expr': 'path("@index") + ": " + path("@item.name") + " x" + path("@item.qty") + " = " + (path("@item.qty") * 3)'}},
              {id: 'rowLabel', component: 'Text', text: {'@item': 'code'}, prefix: 'code='},
              {
                id: 'rowAction',
                component: 'Button',
                text: {'@expr': 'path("@item.done") ? "已完成" : "标记完成"'},
                action: {
                  event: {
                    name: 'pick',
                    context: {
                      id: {'@item': 'id'},
                      idx: {'@index': true},
                      name: {'@item': 'name'},
                      qty: {'@expr': 'path("@item.qty") * 2'},
                      code: {'@item': 'code'}
                    }
                  }
                }
              },
              {id: 'rowDoneBadge', component: 'Text', text: '完成徽标', visible: {'@item': 'done'}},
              {
                id: 'repeatCodes',
                component: 'Repeat',
                items: {'@path': '/codes'},
                keyField: 'code',
                children: ['codeRow'],
                emptyText: '没有编码'
              },
              {id: 'codeRow', component: 'Text', text: {'@expr': 'path("@item.code") + ":" + path("@item.label")'}},
              {
                id: 'emptyRepeat',
                component: 'Repeat',
                items: {'@expr': 'path("/emptyList")'},
                children: ['never'],
                emptyText: '空列表文案'
              },
              {id: 'never', component: 'Text', text: '永不出现'},
              {
                id: 'summaryTable',
                component: 'Table',
                columns: [{key: 'name', label: '名称'}, {key: 'qty', label: '数量', align: 'end'}],
                rows: [
                  {name: {'@expr': 'path("/items/0/name")'}, qty: {'@expr': 'path("/items/0/qty")'}},
                  {name: {'@expr': 'path("/items/1/name")'}, qty: {'@item': 'nope'}}
                ]
              },
              {
                id: 'actionsBlock',
                component: 'Button',
                text: '汇总提交',
                action: {
                  event: {
                    name: 'summary',
                    context: {
                      total: {'@expr': 'path("/items/0/qty") + path("/items/1/qty")'},
                      first: {'@expr': 'path("/items/0/name")'},
                      exprBad: {'@expr': 'path("/items/0/qty") / 0'}
                    }
                  }
                }
              }
            ]
          }
        }]
      }
    });

    const {element, controller} = await mountText(JSON.stringify(makePayload(1, {})), trustedMessage(951));
    await waitFor(() => !!element.querySelector('[data-node-id="repeat"] .iui-repeat__item'), 10000, 'repeat rendered');
    await waitFor(() => element.querySelector('[data-node-id="title"]')?.textContent === '高', 5000, 'expr title');
    expect(element.querySelector('[data-node-id="hiddenText"]')).toBeNull();
    expect(element.querySelector('[data-node-id="hiddenPanel"]')).toBeNull();
    expect(element.querySelector('[data-node-id="badge"]')?.textContent).toBe('条件显示');
    expect(element.querySelector('[data-node-id="exprText"]')?.textContent).toBe('合计 12');

    const itemEls = () => [...element.querySelectorAll('[data-node-id="repeat"] > .iui-repeat__item')] as HTMLElement[];
    expect(itemEls()).toHaveLength(2);
    expect(itemEls().map((node) => [node.dataset.key, node.dataset.index])).toEqual([['a', '0'], ['b', '1']]);
    expect(itemEls()[0].querySelector('[data-node-id="rowText"]')?.textContent).toBe('0: 甲 x2 = 6');
    expect(itemEls()[1].querySelector('[data-node-id="rowText"]')?.textContent).toBe('1: 乙 x5 = 15');
    expect(itemEls()[0].querySelector('[data-node-id="rowLabel"]')?.textContent).toBe('code=C-A');
    expect(itemEls()[0].querySelector('button[data-node-id="rowAction"]')?.textContent).toBe('标记完成');
    expect(itemEls()[1].querySelector('button[data-node-id="rowAction"]')?.textContent).toBe('已完成');
    expect(itemEls()[0].querySelector('[data-node-id="rowDoneBadge"]')).toBeNull();
    expect(itemEls()[1].querySelector('[data-node-id="rowDoneBadge"]')?.textContent).toBe('完成徽标');

    // Table rows resolve @expr; a missing @item outside Repeat resolves undefined/empty.
    const tableRows = [...element.querySelectorAll('[data-node-id="summaryTable"] tbody tr')];
    expect(tableRows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent))).toEqual([
      ['甲', '2'],
      ['乙', '']
    ]);

    // Button action context in Repeat resolves @item/@index/@expr.
    (itemEls()[0].querySelector('button[data-node-id="rowAction"]') as HTMLButtonElement).click();
    await flush();
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      surfaceId: 'repeat-expr',
      messageId: '1:951',
      name: 'pick',
      context: {id: 'a', idx: 0, name: '甲', qty: 4, code: 'C-A'}
    });
    expect(scope.sent[scope.sent.length - 1]?.text).toBe('[A2UI:repeat-expr] pick {"id":"a","idx":0,"name":"甲","qty":4,"code":"C-A"}');

    // Second Repeat uses keyField "code"; empty Repeat shows emptyText.
    const codeEls = () => [...element.querySelectorAll('[data-node-id="repeatCodes"] > .iui-repeat__item')] as HTMLElement[];
    expect(codeEls().map((node) => node.dataset.key)).toEqual(['X1', 'X2']);
    expect(codeEls()[0].textContent).toContain('X1:一号');
    expect(element.querySelector('[data-node-id="emptyRepeat"] [data-role="repeat-empty"]')?.textContent).toBe('空列表文案');
    expect(element.querySelector('[data-node-id="never"]')).toBeNull();

    const aNode = itemEls()[0];
    const bNode = itemEls()[1];
    const x1Node = codeEls()[0];
    const x2Node = codeEls()[1];
    const rowTextA = aNode.querySelector('[data-node-id="rowText"]');

    // Update data model via updateDataModel: reorder items, modify a.qty, add c, remove b.
    const update = {
      a2ui: {
        version: 'v1.0',
        surfaceId: 'repeat-expr',
        messages: [{
          updateDataModel: {
            surfaceId: 'repeat-expr',
            path: '/',
            value: {
              base: 10,
              factor: 1,
              show: false,
              items: [
                {id: 'a', code: 'C-A2', name: '甲二', qty: 4, done: true},
                {id: 'c', code: 'C-C', name: '丙', qty: 1, done: false}
              ],
              codes: [
                {code: 'X2', label: '二号改'},
                {code: 'X3', label: '三号'}
              ],
              emptyList: [1]
            }
          }
        }]
      }
    };
    expect(updateText(controller, JSON.stringify(update), 2)).toBe(true);
    await flush();
    await waitFor(() => element.querySelector('[data-node-id="title"]')?.textContent === '低', 5000, 'expr recompute');
    expect(element.querySelector('[data-node-id="badge"]')).toBeNull();
    expect(element.querySelector('[data-node-id="exprText"]')?.textContent).toBe('合计 11');
    const nextItems = itemEls();
    expect(nextItems.map((node) => [node.dataset.key, node.dataset.index])).toEqual([['a', '0'], ['c', '1']]);
    // Item "a" reuses the exact DOM node (and its child text node) by key; text updates reactively.
    expect(nextItems[0]).toBe(aNode);
    expect(nextItems[0].querySelector('[data-node-id="rowText"]')).toBe(rowTextA);
    expect(nextItems[0].querySelector('[data-node-id="rowText"]')?.textContent).toBe('0: 甲二 x4 = 12');
    expect(nextItems[0].querySelector('button[data-node-id="rowAction"]')?.textContent).toBe('已完成');
    expect(nextItems[0].querySelector('[data-node-id="rowDoneBadge"]')?.textContent).toBe('完成徽标');
    expect(nextItems[1].dataset.key).toBe('c');
    expect(nextItems[1].querySelector('[data-node-id="rowText"]')?.textContent).toBe('1: 丙 x1 = 3');
    expect(element.querySelector('[data-node-id="repeat"] [data-key="b"]')).toBeNull();
    expect(itemEls()[1]).not.toBe(bNode);
    // Second Repeat: X2 reused with new label, X1 removed, X3 added.
    const nextCodes = codeEls();
    expect(nextCodes.map((node) => node.dataset.key)).toEqual(['X2', 'X3']);
    expect(nextCodes[0]).toBe(x2Node);
    expect(nextCodes[0]).not.toBe(x1Node);
    expect(nextCodes[0].textContent).toContain('X2:二号改');
    expect(element.querySelector('[data-node-id="emptyRepeat"] [data-role="repeat-empty"]')).toBeNull();
    expect(element.querySelector('[data-node-id="never"]')?.textContent).toBe('永不出现');

    // Table rows react to model changes as well (missing @item still empty, values updated).
    const tableRows2 = [...element.querySelectorAll('[data-node-id="summaryTable"] tbody tr')];
    expect(tableRows2.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent))).toEqual([
      ['甲二', '4'],
      ['丙', '']
    ]);

    // Invalid expr in action context resolves undefined (omitted from JSON) and is recorded.
    (element.querySelector('button[data-node-id="actionsBlock"]') as HTMLButtonElement).click();
    await flush();
    expect(actions).toHaveLength(2);
    expect(actions[1].context).toEqual({total: 5, first: '甲二'});
    expect(element.querySelector('button[data-node-id="actionsBlock"]')).toBeTruthy();
    expect(scope.sent[scope.sent.length - 1]?.text).toBe('[A2UI:repeat-expr] summary {"total":5,"first":"甲二"}');

    const surface = host.getService<any>('a2ui').getSurface('repeat-expr', '1:951');
    expect(surface).toBeTruthy();
    const diagnostics = surface!.getDiagnostics();
    expect(diagnostics.some((entry: any) => entry.kind === 'expr' && String(entry.expr).includes('1 / 0'))).toBe(true);
    expect(diagnostics.some((entry: any) => entry.kind === 'expr' && String(entry.expr).includes('/ 0'))).toBe(true);
    // Surface diagnostics never throw into rendering; view still has content.
    expect(element.querySelector('.a2ui-surface')).toBeTruthy();
  });

  test('Repeat renders empty fallback and visible @expr works with default catalog metadata', async() => {
    const {host} = await bootHost();
    const payload: any = {
      a2ui: {
        version: 'v1.0',
        surfaceId: 'repeat-empty',
        messages: [{
          createSurface: {
            surfaceId: 'repeat-empty',
            catalogId: 'intelligent.ui.v1',
            dataModel: {items: []},
            components: [
              {id: 'root', component: 'Column', children: ['r', 'arrow']},
              {id: 'r', component: 'Repeat', items: {'@expr': 'path("/items")'}, children: ['t'], emptyText: '暂无数据'},
              {id: 't', component: 'Text', text: 'item'},
              {id: 'arrow', component: 'Text', text: '前一个可见', visible: {'@expr': '!true'}},
              {id: 'visibleOne', component: 'Text', text: '后一个可见', visible: true}
            ]
          }
        }]
      }
    };
    // Add visibleOne to root children? verify true visible renders.
    payload.a2ui.messages[0].createSurface.components[0].children.push('visibleOne');
    const {element} = await mountText(JSON.stringify(payload), trustedMessage(952));
    await waitFor(() => !!element.querySelector('.a2ui-surface'), 10000, 'surface');
    await waitFor(() => !!element.querySelector('[data-node-id="r"]'), 5000, 'repeat');
    expect(element.querySelector('[data-node-id="r"] [data-role="repeat-empty"]')?.textContent).toBe('暂无数据');
    expect(element.querySelector('[data-node-id="t"]')).toBeNull();
    expect(element.querySelector('[data-node-id="arrow"]')).toBeNull();
    expect(element.querySelector('[data-node-id="visibleOne"]')?.textContent).toBe('后一个可见');

    const service = host.getService<any>('a2ui');
    const summary = service.buildPromptSummary('intelligent.ui.v1');
    expect(summary).toContain('- Repeat(');
    expect(summary).toContain('visible');
    expect(summary).toContain('@expr');
    expect(summary).toContain('path("/cpu")');
    expect(summary).toContain('radians');
    expect(summary).toContain('keyField');
    expect(service.getCatalog('intelligent.ui.v1').components.Repeat).toBeTruthy();
    expect(service.getCatalog('intelligent.ui.v1').components.Text.props.visible).toBeTruthy();
  });
});
