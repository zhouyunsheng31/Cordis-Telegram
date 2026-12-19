import {afterEach, describe, expect, test, vi} from 'vitest';
import {createHash} from 'node:crypto';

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
import {resetSurfaceStateMemoryForTests} from '@/plugin/plugins/a2ui/stateStore';
import {parseIntelligentEnvelope} from '@/plugin/plugins/a2ui/envelope';
import {parseEnvelopeAdapter} from '@/plugin/plugins/a2ui/m2Adapter';
import {
  M2_MAX_SOURCE_BYTES,
  fetchVerifiedSource,
  validateSourceDescriptor,
  type SourceDescriptor
} from '@/plugin/plugins/a2ui/m2Source';
import {getEnvelopeDiagnostics} from '@/plugin/plugins/a2ui/envelopeView';
import {HTML_BRIDGE_CHANNEL} from '@/plugin/plugins/a2ui/htmlBlock';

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
    getMyId: vi.fn(() => 42),
    addEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      if(!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    }),
    removeEventListener: vi.fn()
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

async function mountText(text: string, message: any = {peerId: 9089737807, mid: 9001, fromId: 9089737807}) {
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
  vi.unstubAllGlobals();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
});

const ADAPTER_BASE = 'https://iui-adapter.example';
const UI_ID = 'ui_demo_m2';
const BOT_MESSAGE_ID = '4242';
const CAP = 'cap_test_1234567890';

function sourceFromText(text: string, mime: string) {
  const bytes = Buffer.from(text, 'utf8');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const source: SourceDescriptor = {
    url: `/v1/blocks/${sha256}`,
    sha256,
    bytes: bytes.byteLength,
    mime
  };
  return {source, text, bytes, sha256};
}

function responseWithBytes(bytes: Uint8Array, mime: string, status = 200) {
  return new Response(bytes as any, {
    status,
    headers: {'content-type': mime, 'content-length': String(bytes.byteLength)}
  });
}

function jsonResponse(data: any, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {'content-type': 'application/json', ...headers}
  });
}

function mdBlock(id: string, text: string, fallback?: string) {
  return {id, kind: 'markdown', text, fallback: fallback ?? text};
}

function a2uiPayloadBlock(id: string, surfaceId: string, dataModel: any, components: any[], extra: Record<string, any> = {}) {
  return {
    id,
    kind: 'a2ui',
    surfaceId,
    catalogId: 'intelligent.ui.v1',
    payload: {
      version: 'v1.0',
      surfaceId,
      catalogId: 'intelligent.ui.v1',
      messages: [{createSurface: {surfaceId, catalogId: 'intelligent.ui.v1', dataModel, components}}]
    },
    fallback: extra.fallback ?? `A2UI ${id} 降级摘要`,
    ...extra
  };
}

function a2uiSourceBlock(id: string, surfaceId: string, source: SourceDescriptor, extra: Record<string, any> = {}) {
  return {
    id,
    kind: 'a2ui',
    surfaceId,
    catalogId: 'intelligent.ui.v1',
    source,
    fallback: extra.fallback ?? `A2UI ${id} 降级摘要`,
    ...extra
  };
}

function htmlSourceBlock(id: string, source: SourceDescriptor, extra: Record<string, any> = {}) {
  return {
    id,
    kind: 'html',
    summary: extra.summary ?? `HTML ${id} 摘要`,
    source,
    fallback: extra.fallback ?? `HTML ${id} 降级摘要`,
    ...extra
  };
}

function m2Envelope(blocks: any[], extra: Record<string, any> = {}) {
  return {
    version: '1.0',
    id: extra.id ?? UI_ID,
    revision: extra.revision ?? 1,
    blocks,
    fallback: extra.fallback ?? '整条消息的纯文字降级摘要',
    adapter: extra.adapter ?? {baseUrl: ADAPTER_BASE, cap: CAP}
  };
}

function snapshotBody(uiId: string, revision: number, blocks: any[], dataModels: Record<string, any> = {}, options: {botMessageId?: string | null; fallback?: string} = {}) {
  const body: any = {
    ok: true,
    ui: {
      version: '1.0',
      id: uiId,
      revision,
      blocks,
      fallback: options.fallback ?? '整条消息的纯文字降级摘要',
      dataModels
    }
  };
  if(options.botMessageId !== null) body.botMessageId = options.botMessageId ?? BOT_MESSAGE_ID;
  return body;
}

type MockCall = {url: string; method: string; headers: Record<string, string>; body: any; init: any};

function installFetchMock(route: (call: MockCall) => Promise<Response> | Response) {
  const calls: MockCall[] = [];
  const fetchMock = vi.fn(async (input: any, init: any = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers || {}).forEach((value, key) => { headers[key.toLowerCase()] = value; });
    let body = init.body;
    if(typeof body === 'string') {
      try { body = JSON.parse(body); } catch {}
    }
    const call: MockCall = {url: String(input), method: String(init.method || 'GET').toUpperCase(), headers, body, init};
    calls.push(call);
    return await route(call);
  });
  vi.stubGlobal('fetch', fetchMock);
  return {fetchMock, calls};
}

function createSseStream(signal?: AbortSignal) {
  const encoder = new TextEncoder();
  let streamController: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
    cancel() {
      cancelled = true;
    }
  });
  const response = new Response(stream, {
    status: 200,
    headers: {'content-type': 'text/event-stream; charset=utf-8'}
  });
  const abort = () => {
    try { streamController.error(new DOMException('Aborted', 'AbortError')); } catch {}
  };
  if(signal) {
    if(signal.aborted) abort();
    else signal.addEventListener('abort', abort, {once: true});
  }
  return {
    response,
    push: (text: string) => streamController.enqueue(encoder.encode(text)),
    close: () => { try { streamController.close(); } catch {} },
    isCancelled: () => cancelled
  };
}

function idleSseStream(signal?: AbortSignal) {
  return createSseStream(signal);
}

function sseEvent(id: number, event: string, data: any) {
  return `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function tokenFromSrcdoc(srcdoc: string): string {
  const match = /TOKEN=("(?:[^"\\]|\\.)*")/.exec(srcdoc);
  expect(match, 'bridge token in srcdoc').toBeTruthy();
  return JSON.parse(match![1]);
}

function blockIdFromSrcdoc(srcdoc: string): string {
  const match = /BLOCK_ID=("(?:[^"\\]|\\.)*")/.exec(srcdoc);
  expect(match, 'bridge blockId in srcdoc').toBeTruthy();
  return JSON.parse(match![1]);
}

function sendBridgeMessage(iframe: HTMLIFrameElement, data: any) {
  window.dispatchEvent(new MessageEvent('message', {source: iframe.contentWindow as any, data}));
}

function simpleActionEnvelope() {
  const payloadBlock = a2uiPayloadBlock('config', 'configurator', {cpu: 2, name: '', note: ''}, [
    {id: 'root', component: 'Column', children: ['cpuText', 'nameField', 'noteField', 'submit']},
    {id: 'cpuText', component: 'Text', text: {'@path': '/cpu'}, prefix: 'CPU '},
    {id: 'nameField', component: 'TextField', label: '名称', value: {'@path': '/name'}},
    {id: 'noteField', component: 'TextField', label: '备注', value: {'@path': '/note'}},
    {id: 'submit', component: 'Button', text: '分析', action: {event: {name: 'analyze_config', context: {cpu: {'@path': '/cpu'}, name: {'@path': '/name'}}}}}
  ]);
  return {envelope: m2Envelope([mdBlock('intro', '说明'), payloadBlock]), blocks: [mdBlock('intro', '说明'), payloadBlock]};
}

function setInputValue(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('input', {bubbles: true}));
}

describe('Intelligent UI M2 adapter/source/actions/SSE', () => {
  test('adapter parsing/validation and strict M2 envelope rules', () => {
    const ok = parseEnvelopeAdapter({baseUrl: 'https://adapter.example', cap: CAP});
    expect(ok.adapter).toBeTruthy();
    expect(ok.adapter!.actionsUrl).toBe('https://adapter.example/v1/actions');
    expect(ok.adapter!.sseTemplate).toBe('/v1/ui/{id}/events');
    expect(ok.adapter!.sseEnabled).toBe(true);
    const localHttp = parseEnvelopeAdapter({baseUrl: 'http://127.0.0.1:8787', cap: CAP, actions: '/custom/actions', sse: '/custom/ui/{id}/events'});
    expect(localHttp.adapter).toBeTruthy();
    expect(localHttp.adapter!.actionsUrl).toBe('http://127.0.0.1:8787/custom/actions');
    expect(localHttp.adapter!.sseEnabled).toBe(true);
    expect(parseEnvelopeAdapter({baseUrl: 'http://example.com', cap: CAP}).error).toContain('本地测试');
    expect(parseEnvelopeAdapter({baseUrl: '/api', cap: CAP}).error).toBeTruthy();
    expect(parseEnvelopeAdapter({baseUrl: 'https://adapter.example'}).error).toContain('cap');
    expect(parseEnvelopeAdapter({baseUrl: 'https://adapter.example', cap: CAP, actions: 'https://other.example/v1/actions'}).error).toContain('同源');
    expect(parseEnvelopeAdapter({baseUrl: 'https://adapter.example', cap: CAP, sse: 'https://other.example/events'}).error).toContain('同源');
    expect(parseEnvelopeAdapter({baseUrl: 'https://adapter.example', cap: CAP, sse: false}).adapter!.sseEnabled).toBe(false);

    const minimalPayload = (id: string, surfaceId: string) => ({
      version: 'v1.0',
      surfaceId,
      catalogId: 'intelligent.ui.v1',
      messages: [{createSurface: {surfaceId, catalogId: 'intelligent.ui.v1', dataModel: {}, components: [{id: 'root', component: 'Column', children: ['t']}, {id: 't', component: 'Text', text: 'hi'}]}}]
    });
    const validBlock = a2uiPayloadBlock('config', 'configurator', {}, [
      {id: 'root', component: 'Column', children: ['t']},
      {id: 't', component: 'Text', text: 'hi'}
    ]);
    const validEnv = m2Envelope([mdBlock('intro', 'hello'), validBlock]);
    const parsed1 = parseIntelligentEnvelope(JSON.stringify(validEnv));
    expect(parsed1).toBeTruthy();
    expect(parsed1!.m2).toBe(true);
    expect(parsed1!.adapter?.cap).toBe(CAP);
    expect(parsed1!.fallback).toBe('整条消息的纯文字降级摘要');
    expect(parsed1!.blocks.map((block) => block.kind)).toEqual(['markdown', 'a2ui']);

    // Strict M2 top-level validation.
    const badId = {...validEnv, id: 'reply-not-m2'};
    expect(parseIntelligentEnvelope(JSON.stringify(badId))).toBeNull();
    const missingTopFallback = {...validEnv};
    delete (missingTopFallback as any).fallback;
    expect(parseIntelligentEnvelope(JSON.stringify(missingTopFallback))).toBeNull();
    expect(parseIntelligentEnvelope(JSON.stringify({...validEnv, extra: 1}))).toBeNull();
    expect(parseIntelligentEnvelope(JSON.stringify({...validEnv, version: '2.0'}))).toBeNull();
    expect(parseIntelligentEnvelope(JSON.stringify({...validEnv, revision: 0}))).toBeNull();
    const missingBlockFallback = m2Envelope([{id: 'm', kind: 'markdown', text: 'no fallback'}]);
    expect(parseIntelligentEnvelope(JSON.stringify(missingBlockFallback))).toBeNull();
    const dupBlocks = m2Envelope([mdBlock('same', 'a'), mdBlock('same', 'b')]);
    expect(parseIntelligentEnvelope(JSON.stringify(dupBlocks))).toBeNull();
    const tooMany = m2Envelope(Array.from({length: 17}, (_, i) => mdBlock(`b${i}`, `t${i}`)));
    expect(parseIntelligentEnvelope(JSON.stringify(tooMany))).toBeNull();
    const longEnvelope = m2Envelope([mdBlock('pad', 'x'.repeat(4200))]);
    expect(parseIntelligentEnvelope(JSON.stringify(longEnvelope))).toBeNull();
    // Adapter present but invalid: envelope still recognized as M2 with adapterError, no throw.
    const invalidAdapterEnv = parseIntelligentEnvelope(JSON.stringify({...validEnv, adapter: {baseUrl: 'http://example.com', cap: CAP}}));
    expect(invalidAdapterEnv).toBeTruthy();
    expect(invalidAdapterEnv!.m2).toBe(true);
    expect(invalidAdapterEnv!.adapter).toBeNull();
    expect(invalidAdapterEnv!.adapterError).toBeTruthy();

    // M2 block-level rules: html only source, inline+source conflict, a2ui payload XOR source.
    const srcText = '<!doctype html><html><body>ok</body></html>';
    const src = sourceFromText(srcText, 'text/html; charset=utf-8');
    const inlineHtml = parseIntelligentEnvelope(JSON.stringify(m2Envelope([
      {id: 'h', kind: 'html', summary: 'inline', html: srcText, fallback: 'inline fb'}
    ])));
    expect(inlineHtml!.blocks[0].kind).toBe('html');
    expect((inlineHtml!.blocks[0] as any).error).toContain('只接受 source');
    expect((inlineHtml!.blocks[0] as any).html).toBe('');
    const conflictHtml = parseIntelligentEnvelope(JSON.stringify(m2Envelope([
      {id: 'h', kind: 'html', summary: 'both', html: srcText, source: src.source, fallback: 'both fb'}
    ])));
    expect((conflictHtml!.blocks[0] as any).error).toContain('同时包含内联 html 与 source');
    expect((conflictHtml!.blocks[0] as any).source).toBeUndefined();
    const conflictA2ui = parseIntelligentEnvelope(JSON.stringify(m2Envelope([
      {id: 'a', kind: 'a2ui', surfaceId: 's', catalogId: 'intelligent.ui.v1', payload: minimalPayload('a', 's'), source: src.source, fallback: 'conflict'}
    ])));
    expect((conflictA2ui!.blocks[0] as any).error).toContain('同时包含内联载荷与 source');
    expect((conflictA2ui!.blocks[0] as any).source).toBeUndefined();
    const jsonSrc = sourceFromText(JSON.stringify(minimalPayload('a', 's')), 'application/json');
    const sourceA2ui = parseIntelligentEnvelope(JSON.stringify(m2Envelope([
      a2uiSourceBlock('a', 's', jsonSrc.source)
    ])));
    expect((sourceA2ui!.blocks[0] as any).error).toBeUndefined();
    expect((sourceA2ui!.blocks[0] as any).source).toBeTruthy();

    // Legacy M1-H envelope without adapter keeps lenient behavior.
    const legacy = parseIntelligentEnvelope(JSON.stringify({
      version: '1.0', id: 'reply-legacy', revision: 1,
      blocks: [{id: 'm', kind: 'markdown', text: 'legacy'}, {id: 'a', kind: 'a2ui', a2ui: minimalPayload('a', 's')}]
    }));
    expect(legacy).toBeTruthy();
    expect(legacy!.m2).toBe(false);
    expect(legacy!.blocks).toHaveLength(2);
  });

  test('source descriptor validation, same-origin cap, sha/bytes/mime checks, cross-origin redirect rejection and cache', async() => {
    const adapter = parseEnvelopeAdapter({baseUrl: ADAPTER_BASE, cap: CAP}).adapter!;
    const htmlText = '<!doctype html><html><body>source ok</body></html>';
    const htmlSrc = sourceFromText(htmlText, 'text/html; charset=utf-8');
    const canonical = htmlSrc.source.url;
    // Strict descriptor validation.
    const good = validateSourceDescriptor(htmlSrc.source, 'html', {baseOrigin: adapter.baseOrigin, baseUrl: adapter.baseUrl});
    expect(good.source).toEqual(htmlSrc.source);
    expect(validateSourceDescriptor({...htmlSrc.source, extra: 1}, 'html').error).toContain('不支持的键');
    expect(validateSourceDescriptor({...htmlSrc.source, url: `blocks/${htmlSrc.sha256}`}, 'html').error).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, url: `${canonical}?x=1`}, 'html').error).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, url: `${canonical}#x`}, 'html').error).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, url: `https://other.example/v1/blocks/${htmlSrc.sha256}`}, 'html', {baseOrigin: adapter.baseOrigin}).error).toContain('同源');
    expect(validateSourceDescriptor({...htmlSrc.source, url: `//other.example/v1/blocks/${htmlSrc.sha256}`}, 'html').error).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, sha256: htmlSrc.sha256.toUpperCase()}, 'html').error).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, bytes: M2_MAX_SOURCE_BYTES + 1}, 'html').error).toContain('超过上限');
    expect(validateSourceDescriptor({...htmlSrc.source, mime: 'application/json'}, 'html').error).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, mime: 'application/json'}, 'a2ui').source).toBeTruthy();
    expect(validateSourceDescriptor({...htmlSrc.source, mime: 'text/html; charset=utf-8'}, 'a2ui').error).toBeTruthy();

    // Verified fetch with same-origin Bearer cap + sha256 cache.
    const cache = new Map<string, any>();
    let routeMode = 'ok';
    const {calls} = installFetchMock((call) => {
      if(routeMode === 'sha') return responseWithBytes(Buffer.from(htmlText.replace('source ok', 'source no')), 'text/html; charset=utf-8');
      if(routeMode === 'mime') return responseWithBytes(htmlSrc.bytes, 'application/json');
      if(routeMode === 'redirect') return new Response('', {status: 302, headers: {location: 'https://evil.example/v1/blocks/' + htmlSrc.sha256}});
      if(routeMode === '401') return jsonResponse({ok: false, error: {code: 'unauthorized', message: 'bad cap'}}, 401);
      return responseWithBytes(htmlSrc.bytes, 'text/html; charset=utf-8');
    });
    const first = await fetchVerifiedSource(adapter, htmlSrc.source, 'html', {cache});
    expect(first.ok).toBe(true);
    if(first.ok) expect(first.text).toBe(htmlText);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(ADAPTER_BASE + canonical);
    expect(calls[0].headers.authorization).toBe(`Bearer ${CAP}`);
    const second = await fetchVerifiedSource(adapter, htmlSrc.source, 'html', {cache});
    expect(second.ok).toBe(true);
    if(second.ok) expect(second.cached).toBe(true);
    expect(calls).toHaveLength(1);

    routeMode = 'sha';
    const badSha = await fetchVerifiedSource(adapter, htmlSrc.source, 'html', {cache: new Map()});
    expect('code' in badSha).toBe(true);
    expect('code' in badSha ? badSha.code : '').toBe('sha256_mismatch');
    routeMode = 'mime';
    const badMime = await fetchVerifiedSource(adapter, htmlSrc.source, 'html', {cache: new Map()});
    expect('code' in badMime).toBe(true);
    expect('code' in badMime ? badMime.code : '').toBe('mime_mismatch');
    routeMode = 'redirect';
    const beforeRedirectCalls = calls.length;
    const redirect = await fetchVerifiedSource(adapter, htmlSrc.source, 'html', {cache: new Map()});
    expect('code' in redirect).toBe(true);
    expect('code' in redirect ? redirect.code : '').toBe('cross_origin_redirect');
    expect(calls.length).toBe(beforeRedirectCalls + 1); // redirect target never fetched
    expect(calls[calls.length - 1].url).toBe(ADAPTER_BASE + canonical);
    routeMode = '401';
    const unauthorized = await fetchVerifiedSource(adapter, htmlSrc.source, 'html', {cache: new Map()});
    expect('code' in unauthorized).toBe(true);
    expect('code' in unauthorized ? unauthorized.code : '').toBe('http_error');
    // Cross-origin absolute URL is rejected before any fetch.
    const crossSource = {...htmlSrc.source, url: `https://evil.example/v1/blocks/${htmlSrc.sha256}`};
    const before = calls.length;
    const cross = await fetchVerifiedSource(adapter, crossSource, 'html', {cache: new Map()});
    expect(cross.ok).toBe(false);
    expect(calls.length).toBe(before);
  });

  test('M2 envelope: snapshot first, source blocks verified, dataModels overlay, action body/ack and local state key', async() => {
    const {host, scope} = await bootHost();
    const a2uiPayload = JSON.stringify({
      version: 'v1.0',
      surfaceId: 'configurator',
      catalogId: 'intelligent.ui.v1',
      messages: [{
        createSurface: {
          surfaceId: 'configurator',
          catalogId: 'intelligent.ui.v1',
          dataModel: {cpu: 2, name: 'init', note: ''},
          components: [
            {id: 'root', component: 'Column', children: ['cpuText', 'nameField', 'noteField', 'submit']},
            {id: 'cpuText', component: 'Text', text: {'@path': '/cpu'}, prefix: 'CPU '},
            {id: 'nameField', component: 'TextField', label: '名称', value: {'@path': '/name'}},
            {id: 'noteField', component: 'TextField', label: '备注', value: {'@path': '/note'}},
            {id: 'submit', component: 'Button', text: '分析', busyText: '分析中…', action: {event: {name: 'analyze_config', context: {cpu: {'@path': '/cpu'}, name: {'@path': '/name'}}}}}
          ]
        }
      }]
    });
    const a2uiSrc = sourceFromText(a2uiPayload, 'application/json');
    const htmlText = '<!doctype html><html><head><style>body{color:#333}</style></head><body><div id="m2-html">hello</div><script>window.twebSubmit&&0</script></body></html>';
    const htmlSrc = sourceFromText(htmlText, 'text/html; charset=utf-8');
    const blocks = [
      mdBlock('intro', 'M2 说明'),
      a2uiSourceBlock('config', 'configurator', a2uiSrc.source),
      htmlSourceBlock('wave', htmlSrc.source, {summary: 'HTML 摘要'})
    ];
    const envelope = m2Envelope(blocks);
    const sentTexts: string[] = [];
    let sseStreams: any[] = [];
    const {calls} = installFetchMock(async (call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 5, name: 'server', note: ''}}));
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${a2uiSrc.sha256}`) {
        return responseWithBytes(a2uiSrc.bytes, 'application/json');
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${htmlSrc.sha256}`) {
        return responseWithBytes(htmlSrc.bytes, 'text/html; charset=utf-8');
      }
      if(call.method === 'GET' && call.url.startsWith(`${ADAPTER_BASE}/v1/ui/${UI_ID}/events`)) {
        const stream = idleSseStream(call.init?.signal);
        sseStreams.push(stream);
        return stream.response;
      }
      if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
        sentTexts.push(JSON.stringify(call.body));
        const subId = call.body.submissionId;
        return jsonResponse({
          ok: true, submissionId: subId, uiId: UI_ID, blockId: call.body.blockId,
          revision: 1, status: 'accepted', delivery: 'model', duplicate: false,
          summary: '已收到 5 核 / server，正在分析。'
        });
      }
      throw new Error(`unexpected fetch ${call.method} ${call.url}`);
    });

    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('[data-node-id="cpuText"]'), 10000, 'a2ui source rendered');
    await waitFor(() => !!element.querySelector('iframe'), 8000, 'html source rendered');
    // Snapshot must be first, then source blocks; SSE only after snapshot.
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe(`${ADAPTER_BASE}/v1/ui/${UI_ID}`);
    expect(calls[0].headers.authorization).toBe(`Bearer ${CAP}`);
    const sourceCalls = calls.filter((call) => call.url.includes('/v1/blocks/'));
    expect(sourceCalls.length).toBeGreaterThanOrEqual(2);
    expect(sourceCalls.every((call) => call.headers.authorization === `Bearer ${CAP}`)).toBe(true);
    const sseCall = calls.find((call) => call.url.includes('/events'));
    expect(sseCall).toBeTruthy();
    expect(sseCall!.url).toContain('since=1');
    expect(sseCall!.headers.accept).toBe('text/event-stream');
    expect(sseCall!.headers['last-event-id']).toBe('1');
    expect(sseCall!.headers.authorization).toBe(`Bearer ${CAP}`);
    // Snapshot dataModels overlay overrides createSurface.dataModel (cpu 2 -> 5).
    await waitFor(() => element.querySelector('[data-node-id="cpuText"]')?.textContent === 'CPU 5', 5000, 'overlay cpu 5');
    expect((element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement).value).toBe('server');
    const iframe = element.querySelector('.iui-block[data-block-id="wave"] iframe') as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute('srcdoc')).toContain('id="m2-html"');
    expect(element.querySelector('.iui-block[data-block-id="wave"]')?.getAttribute('data-html-trust')).toBe('trusted-bot');
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-m2')).toBe('1');

    // Local draft edit, then submit -> exact 12-field action, messageId from root botMessageId.
    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    nameInput.value = '本地草稿';
    nameInput.dispatchEvent(new Event('input', {bubbles: true}));
    await flush();
    const submitButton = element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement;
    submitButton.click();
    await waitFor(() => calls.filter((call) => call.method === 'POST').length === 1, 5000, 'POST action');
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'accepted', 5000, 'ack status');
    const postCall = calls.find((call) => call.method === 'POST')!;
    expect(postCall.url).toBe(`${ADAPTER_BASE}/v1/actions`);
    expect(postCall.headers.authorization).toBe(`Bearer ${CAP}`);
    expect(postCall.headers['content-type']).toBe('application/json');
    expect(Object.keys(postCall.body)).toEqual([
      'accountId', 'botId', 'conversationId', 'messageId', 'uiId', 'blockId',
      'surfaceId', 'revision', 'submissionId', 'event', 'values', 'snapshot'
    ]);
    expect(postCall.body).toMatchObject({
      accountId: '42',
      botId: '9089737807',
      conversationId: 'tg:9089737807:0',
      messageId: BOT_MESSAGE_ID,
      uiId: UI_ID,
      blockId: 'config',
      surfaceId: 'configurator',
      revision: 1,
      event: 'analyze_config',
      values: {cpu: 5, name: '本地草稿'},
      snapshot: {cpu: 5, name: '本地草稿', note: ''}
    });
    expect(postCall.body.submissionId).toMatch(/^sub_[A-Za-z0-9_-]{6,}$/);
    expect(scope.sent).toHaveLength(0);
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('已收到 5 核 / server');
    // Local state key keeps local peerId:mid (9001), not server botMessageId 4242.
    const service = host.getService<any>('a2ui');
    const surface = service.getSurface('configurator', '9089737807:9001#config');
    expect(surface).toBeTruthy();
    expect(surface.scopeKey).toContain(encodeURIComponent('9089737807:9001'));
    expect(surface.scopeKey).not.toContain(BOT_MESSAGE_ID);
    expect(surface.dirtyPaths.has('/name')).toBe(false);
    expect(surface.lastSubmittedModel.name).toBe('本地草稿');
  });


  test('botMessageId: missing first snapshot retries once; still missing blocks submit with prompt and preserves draft', async() => {
    const {envelope, blocks} = simpleActionEnvelope();
    // Case 1: first snapshot lacks botMessageId, second has it -> action uses it.
    {
      const {host} = await bootHost();
      let snapshotCalls = 0;
      const {calls} = installFetchMock((call) => {
        if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
          snapshotCalls += 1;
          return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 2, name: '', note: ''}}, snapshotCalls === 1 ? {botMessageId: null} : {botMessageId: '7777'}));
        }
        if(call.method === 'GET' && call.url.includes('/events')) {
          return idleSseStream(call.init?.signal).response;
        }
        if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
          return jsonResponse({ok: true, submissionId: call.body.submissionId, uiId: UI_ID, blockId: call.body.blockId, revision: 1, status: 'accepted', delivery: 'model', duplicate: false, summary: '重试绑定后已提交'});
        }
        throw new Error(`unexpected ${call.method} ${call.url}`);
      });
      const {element} = await mountText(JSON.stringify(envelope));
      await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'surface for botMessageId retry');
      await waitFor(() => snapshotCalls >= 2, 5000, 'second snapshot request');
      await waitFor(() => element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision') === '1', 3000, 'snapshot applied');
      const button = element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement;
      button.click();
      await waitFor(() => calls.filter((call) => call.method === 'POST').length === 1, 5000, 'post after binding retry');
      const post = calls.find((call) => call.method === 'POST')!;
      expect(post.body.messageId).toBe('7777');
      await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'accepted', 3000, 'ack after binding retry');
      expect(host.getService<any>('a2ui')).toBeTruthy();
    }

    // Case 2: both snapshots lack botMessageId -> exactly 2 GETs, submit blocked, draft preserved, banner retry works later.
    const {host} = await bootHost();
    let includeBot = false;
    let snapshotCalls = 0;
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        snapshotCalls += 1;
        return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 2, name: '', note: ''}}, includeBot ? {botMessageId: '8888'} : {botMessageId: null}));
      }
      if(call.method === 'GET' && call.url.includes('/events')) {
        return idleSseStream(call.init?.signal).response;
      }
      if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
        return jsonResponse({ok: true, submissionId: call.body.submissionId, uiId: UI_ID, blockId: call.body.blockId, revision: 1, status: 'accepted', delivery: 'model', duplicate: false, summary: '已提交'});
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'surface without botMessageId');
    await waitFor(() => snapshotCalls === 2, 4000, 'two snapshots without binding');
    const banner = element.querySelector('[data-role="m2-connection-status"]');
    expect(banner?.getAttribute('data-state')).toBe('binding-missing');
    expect(banner?.textContent).toContain('无法取得服务端消息绑定');
    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    setInputValue(nameInput, '保留的草稿');
    await flush();
    const submit = element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement;
    submit.click();
    await waitFor(() => !!element.querySelector('[data-role="m2-action-status"]'), 4000, 'blocked submit status');
    await flush();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('无法取得服务端消息绑定');
    expect(nameInput.value).toBe('保留的草稿');
    const service = host.getService<any>('a2ui');
    const surface = service.getSurface('configurator', '9089737807:9001#config');
    expect(surface.dataModel.name).toBe('保留的草稿');
    expect(surface.dirtyPaths.has('/name')).toBe(true);

    // Manual banner refresh obtains binding; draft is preserved; submit now uses it.
    includeBot = true;
    (element.querySelector('[data-role="m2-banner-retry"]') as HTMLButtonElement).click();
    await waitFor(() => !element.querySelector('[data-role="m2-connection-status"]'), 5000, 'binding banner cleared');
    await new Promise((resolve) => setTimeout(resolve, 1300));
    submit.click();
    await waitFor(() => calls.filter((call) => call.method === 'POST').length === 1, 5000, 'submit after manual binding refresh');
    const post = calls.find((call) => call.method === 'POST')!;
    expect(post.body.messageId).toBe('8888');
    expect(post.body.values.name).toBe('保留的草稿');
    expect(post.body.snapshot.name).toBe('保留的草稿');
  });

  test('M2 actions: ack clears only confirmed dirty paths, keeps edits made while pending, and dedupes same-signature in-flight', async() => {
    const {host, scope} = await bootHost();
    const {envelope, blocks} = simpleActionEnvelope();
    let resolvePost: ((response: Response) => void) | null = null;
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 2, name: '', note: ''}}));
      }
      if(call.method === 'GET' && call.url.includes('/events')) {
        return idleSseStream(call.init?.signal).response;
      }
      if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
        return new Promise<Response>((resolve) => { resolvePost = resolve; });
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'simple M2 surface');
    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    const noteInput = element.querySelector('[data-node-id="noteField"] input') as HTMLInputElement;
    setInputValue(nameInput, 'A');
    setInputValue(noteInput, 'N');
    await flush();
    const submit = element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement;
    submit.click();
    await waitFor(() => calls.filter((call) => call.method === 'POST').length === 1, 5000, 'first POST in flight');
    await waitFor(() => !!resolvePost, 2000, 'deferred resolver');
    expect(element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state')).toBe('submitting');
    const firstPost = calls.find((call) => call.method === 'POST')!;
    // Wait past A2UI's own 800ms same-context dedupe window, then click again:
    // controller signature guard must still avoid a second POST.
    await new Promise((resolve) => setTimeout(resolve, 880));
    submit.click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    // Edit a dirty field after the snapshot was captured but before ack.
    setInputValue(nameInput, 'B');
    await flush();
    resolvePost!(jsonResponse({
      ok: true, submissionId: firstPost.body.submissionId, uiId: UI_ID, blockId: 'config',
      revision: 1, status: 'accepted', delivery: 'model', duplicate: false,
      summary: '已接收 A/N'
    }));
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'accepted', 5000, 'ack resolved');
    const surface = host.getService<any>('a2ui').getSurface('configurator', '9089737807:9001#config');
    expect(surface.dataModel.name).toBe('B');
    expect(surface.dataModel.note).toBe('N');
    expect(surface.lastSubmittedModel.name).toBe('A');
    expect(surface.lastSubmittedModel.note).toBe('N');
    expect(surface.dirtyPaths.has('/note')).toBe(false);
    expect(surface.dirtyPaths.has('/name')).toBe(true);
    expect(scope.sent).toHaveLength(0);
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('已接收 A/N');
  });

  test('M2 actions: network failure retry reuses exact submissionId/body; duplicate ack clears draft; no sendText', async() => {
    const {host, scope} = await bootHost();
    const {envelope, blocks} = simpleActionEnvelope();
    let postAttempts = 0;
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 2, name: '', note: ''}}));
      }
      if(call.method === 'GET' && call.url.includes('/events')) {
        return idleSseStream(call.init?.signal).response;
      }
      if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
        postAttempts += 1;
        if(postAttempts === 1) throw new TypeError('network down');
        return jsonResponse({
          ok: true, submissionId: call.body.submissionId, uiId: UI_ID, blockId: 'config',
          revision: 1, status: 'accepted', delivery: 'model', duplicate: true,
          summary: '重复提交已去重'
        });
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'surface retry');
    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    setInputValue(nameInput, '重试草稿');
    await flush();
    (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'error', 5000, 'network error status');
    const retryButton = element.querySelector('[data-role="m2-retry"]') as HTMLButtonElement;
    expect(retryButton).toBeTruthy();
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('可重试');
    const postsBefore = calls.filter((call) => call.method === 'POST');
    expect(postsBefore).toHaveLength(1);
    expect(scope.sent).toHaveLength(0);
    retryButton.click();
    await waitFor(() => calls.filter((call) => call.method === 'POST').length === 2, 5000, 'retry POST');
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'duplicate', 5000, 'duplicate ack status');
    const postsAfter = calls.filter((call) => call.method === 'POST');
    expect(JSON.stringify(postsAfter[1].body)).toBe(JSON.stringify(postsAfter[0].body));
    expect(postsAfter[1].body.submissionId).toBe(postsAfter[0].body.submissionId);
    expect(postsAfter[1].body.revision).toBe(1);
    const surface = host.getService<any>('a2ui').getSurface('configurator', '9089737807:9001#config');
    expect(surface.dirtyPaths.has('/name')).toBe(false);
    expect(surface.lastSubmittedModel.name).toBe('重试草稿');
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('重复提交已去重');
    expect(scope.sent).toHaveLength(0);
  });

  test('M2 actions: 409 stale refreshes snapshot without replay and keeps draft/conflicts; local_only_event no retry; 401 expires with fallback', async() => {
    // 409 stale_revision -> GET snapshot rev 2, no auto replay, draft retained.
    {
      const {host, scope} = await bootHost();
      const {envelope, blocks} = simpleActionEnvelope();
      let snapshotRev = 1;
      let snapshotCalls = 0;
      const {calls} = installFetchMock((call) => {
        if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
          snapshotCalls += 1;
          return jsonResponse(snapshotBody(UI_ID, snapshotRev, blocks, {config: {cpu: 2, name: snapshotRev === 1 ? '' : '服务器更新', note: ''}}));
        }
        if(call.method === 'GET' && call.url.includes('/events')) {
          return idleSseStream(call.init?.signal).response;
        }
        if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
          snapshotRev = 2;
          return jsonResponse({ok: false, error: {code: 'stale_revision', message: '界面版本已更新，请重新读取最新快照后再提交。', currentRevision: 2, retryable: false}}, 409);
        }
        throw new Error(`unexpected ${call.method} ${call.url}`);
      });
      const {element} = await mountText(JSON.stringify(envelope));
      await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'surface stale');
      const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
      setInputValue(nameInput, '本地草稿');
      await flush();
      (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
      await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'stale', 5000, 'stale status');
      const statusText = element.querySelector('[data-role="m2-action-status"]')?.textContent ?? '';
      expect(statusText).toContain('不会自动重放旧提交');
      await waitFor(() => snapshotCalls >= 2, 5000, 'auto snapshot resync after stale');
      await waitFor(() => element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision') === '2', 5000, 'snapshot rev 2 applied');
      expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
      const surface = host.getService<any>('a2ui').getSurface('configurator', '9089737807:9001#config');
      expect(surface.dataModel.name).toBe('本地草稿');
      expect(surface.baseDataModel.name).toBe('服务器更新');
      expect(surface.dirtyPaths.has('/name')).toBe(true);
      expect(surface.getConflicts()).toContain('/name');
      expect(scope.sent).toHaveLength(0);
    }

    // local_only_event 400 -> no retry button, no sendText, draft kept.
    {
      const {scope} = await bootHost();
      const {envelope, blocks} = simpleActionEnvelope();
      installFetchMock((call) => {
        if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
          return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 2, name: '', note: ''}}));
        }
        if(call.method === 'GET' && call.url.includes('/events')) return idleSseStream(call.init?.signal).response;
        if(call.method === 'POST') return jsonResponse({ok: false, error: {code: 'local_only_event', message: '宿主动作在客户端本地完成，不应上传到适配器。', retryable: false}}, 400);
        throw new Error(`unexpected ${call.method} ${call.url}`);
      });
      const {element} = await mountText(JSON.stringify(envelope));
      await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'surface local_only');
      setInputValue(element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement, '草稿');
      await flush();
      (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
      await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'error', 5000, 'local_only error');
      expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('本地');
      expect(element.querySelector('[data-role="m2-retry"]')).toBeNull();
      expect(scope.sent).toHaveLength(0);
    }

    // 401 unauthorized -> expired banner + fallback, no retry/fallback to sendText.
    {
      const {scope} = await bootHost();
      const {envelope, blocks} = simpleActionEnvelope();
      const {calls} = installFetchMock((call) => {
        if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
          return jsonResponse(snapshotBody(UI_ID, 1, blocks, {config: {cpu: 2, name: '', note: ''}}));
        }
        if(call.method === 'GET' && call.url.includes('/events')) return idleSseStream(call.init?.signal).response;
        if(call.method === 'POST') return jsonResponse({ok: false, error: {code: 'unauthorized', message: 'cap 无效', retryable: false}}, 401);
        throw new Error(`unexpected ${call.method} ${call.url}`);
      });
      const {element} = await mountText(JSON.stringify(envelope));
      await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'surface unauthorized');
      (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
      await waitFor(() => element.querySelector('[data-role="m2-connection-status"]')?.getAttribute('data-state') === 'expired', 5000, 'expired banner');
      expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('界面连接已过期/失效');
      expect(element.querySelector('[data-role="m2-connection-status"]')?.textContent).toContain('界面连接已过期/失效');
      expect(element.querySelector('[data-role="m2-fallback"]')?.textContent).toBe('整条消息的纯文字降级摘要');
      expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
      // Further submit is blocked locally (no extra POST) and never falls back to chat text.
      (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 900));
      expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
      expect(scope.sent).toHaveLength(0);
    }
  });

  test('M2 HTML block: source render + confirm layer POST /v1/actions (cancel sends nothing, confirm sends 12 fields)', async() => {
    const {scope} = await bootHost();
    const htmlText = '<!doctype html><html><body><div id="wave-m2">wave</div><script>window.twebSubmit&&0</script></body></html>';
    const htmlSrc = sourceFromText(htmlText, 'text/html; charset=utf-8');
    const blocks = [mdBlock('intro', 'HTML 测试'), htmlSourceBlock('wave', htmlSrc.source, {summary: '波源摘要', fallback: '波源 fallback', bridge: {events: ['resize', 'submit'], showSource: true}})];
    const envelope = m2Envelope(blocks);
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        return jsonResponse(snapshotBody(UI_ID, 1, blocks, {}));
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${htmlSrc.sha256}`) {
        return responseWithBytes(htmlSrc.bytes, 'text/html; charset=utf-8');
      }
      if(call.method === 'GET' && call.url.includes('/events')) return idleSseStream(call.init?.signal).response;
      if(call.method === 'POST' && call.url === `${ADAPTER_BASE}/v1/actions`) {
        return jsonResponse({ok: true, submissionId: call.body.submissionId, uiId: UI_ID, blockId: 'wave', revision: 1, status: 'accepted', delivery: 'model', duplicate: false, summary: 'HTML 提交已收到'});
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('.iui-block[data-block-id="wave"] iframe'), 10000, 'M2 html iframe');
    const iframe = element.querySelector('.iui-block[data-block-id="wave"] iframe') as HTMLIFrameElement;
    const srcdoc = iframe.getAttribute('srcdoc') ?? '';
    const token = tokenFromSrcdoc(srcdoc);
    const blockId = blockIdFromSrcdoc(srcdoc);
    expect(blockId).toBe('wave');
    sendBridgeMessage(iframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'submit', data: {angle: 45}});
    await waitFor(() => !!element.querySelector('[data-role="html-submit-confirm"]'), 4000, 'confirm panel');
    (element.querySelector('[data-role="html-confirm-cancel"]') as HTMLButtonElement).click();
    await flush();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    sendBridgeMessage(iframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'submit', data: {angle: 45}});
    await waitFor(() => !!element.querySelector('[data-role="html-confirm-send"]'), 4000, 'confirm send button');
    (element.querySelector('[data-role="html-confirm-send"]') as HTMLButtonElement).click();
    await waitFor(() => calls.filter((call) => call.method === 'POST').length === 1, 5000, 'HTML POST');
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'accepted', 5000, 'HTML ack');
    const post = calls.find((call) => call.method === 'POST')!;
    expect(Object.keys(post.body)).toHaveLength(12);
    expect(post.body).toMatchObject({
      accountId: '42',
      botId: '9089737807',
      conversationId: 'tg:9089737807:0',
      messageId: BOT_MESSAGE_ID,
      uiId: UI_ID,
      blockId: 'wave',
      surfaceId: '',
      revision: 1,
      event: 'submit',
      values: {angle: 45},
      snapshot: {}
    });
    expect(post.headers.authorization).toBe(`Bearer ${CAP}`);
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('HTML 提交已收到');
    expect(scope.sent).toHaveLength(0);
  });


  test('SSE: updateDataModel preserves drafts/focus/conflicts; updateBlocks reuses iframe/surface; old/unknown ignored; resync/reconnect uses since+Last-Event-ID', async() => {
    const {host} = await bootHost();
    const a2uiPayload = JSON.stringify({
      version: 'v1.0', surfaceId: 'configurator', catalogId: 'intelligent.ui.v1',
      messages: [{
        createSurface: {
          surfaceId: 'configurator', catalogId: 'intelligent.ui.v1',
          dataModel: {cpu: 2, name: 'init'},
          components: [
            {id: 'root', component: 'Column', children: ['cpuText', 'nameField']},
            {id: 'cpuText', component: 'Text', text: {'@path': '/cpu'}, prefix: 'CPU '},
            {id: 'nameField', component: 'TextField', label: '名称', value: {'@path': '/name'}}
          ]
        }
      }]
    });
    const a2uiSrc = sourceFromText(a2uiPayload, 'application/json');
    const htmlText = '<!doctype html><html><body><div id="old-wave">old</div></body></html>';
    const htmlSrc = sourceFromText(htmlText, 'text/html; charset=utf-8');
    const blocks = [
      mdBlock('intro', '旧正文'),
      a2uiSourceBlock('config', 'configurator', a2uiSrc.source),
      htmlSourceBlock('wave', htmlSrc.source, {summary: '波源', fallback: '波源 fallback'})
    ];
    const envelope = m2Envelope(blocks);
    let currentSnapshot: any = {revision: 1, blocks, dataModels: {config: {cpu: 2, name: 'init'}}};
    let currentSse: ReturnType<typeof createSseStream> | null = null;
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        return jsonResponse(snapshotBody(UI_ID, currentSnapshot.revision, currentSnapshot.blocks, currentSnapshot.dataModels));
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${a2uiSrc.sha256}`) {
        return responseWithBytes(a2uiSrc.bytes, 'application/json');
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${htmlSrc.sha256}`) {
        return responseWithBytes(htmlSrc.bytes, 'text/html; charset=utf-8');
      }
      if(call.method === 'GET' && call.url.startsWith(`${ADAPTER_BASE}/v1/ui/${UI_ID}/events`)) {
        currentSse = createSseStream(call.init?.signal);
        return currentSse.response;
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element, controller} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input') && !!element.querySelector('iframe'), 10000, 'SSE initial surface+iframe');
    await waitFor(() => !!currentSse, 5000, 'SSE stream opened');
    const surfaceNode = element.querySelector('.a2ui-surface') as HTMLElement;
    const iframeNode = element.querySelector('iframe') as HTMLIFrameElement;
    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    nameInput.focus();
    setInputValue(nameInput, '本地草稿');
    await flush();
    const sourceCallsBefore = calls.filter((call) => call.url.includes('/v1/blocks/')).length;

    // updateDataModel revision 2: cpu changes, name dirty draft preserved + conflict recorded, focus kept.
    currentSse!.push(sseEvent(2, 'updateDataModel', {
      type: 'updateDataModel', uiId: UI_ID, revision: 2,
      blockId: 'config', surfaceId: 'configurator',
      ops: [{path: '/cpu', value: 6}, {path: '/name', value: '服务器'}],
      fallback: '新摘要'
    }));
    await waitFor(() => element.querySelector('[data-node-id="cpuText"]')?.textContent === 'CPU 6', 5000, 'updateDataModel applied');
    const surface = host.getService<any>('a2ui').getSurface('configurator', '9089737807:9001#config');
    expect(surface.dataModel).toEqual({cpu: 6, name: '本地草稿'});
    expect(surface.baseDataModel).toEqual({cpu: 6, name: '服务器'});
    expect(surface.getConflicts()).toContain('/name');
    expect(nameInput.value).toBe('本地草稿');
    expect(document.activeElement).toBe(nameInput);
    expect(element.querySelector('.a2ui-surface')).toBe(surfaceNode);
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision')).toBe('2');

    // updateBlocks revision 3: changed markdown + appended markdown, same sources -> iframe/surface preserved, overlay updated.
    const blocksRev3 = [
      mdBlock('intro', '新正文'),
      a2uiSourceBlock('config', 'configurator', a2uiSrc.source),
      htmlSourceBlock('wave', htmlSrc.source, {summary: '波源', fallback: '波源 fallback'}),
      mdBlock('analysis', '分析块')
    ];
    currentSse!.push(sseEvent(3, 'updateBlocks', {
      type: 'updateBlocks', uiId: UI_ID, revision: 3,
      blocks: blocksRev3, fallback: '新摘要2',
      dataModels: {config: {cpu: 7, name: '服务器2'}}
    }));
    await waitFor(() => element.querySelector('.iui-block[data-block-id="analysis"]')?.textContent?.includes('分析块'), 5000, 'updateBlocks applied');
    expect(element.querySelector('.iui-block[data-block-id="intro"]')?.textContent).toContain('新正文');
    expect(element.querySelector('iframe')).toBe(iframeNode);
    expect(element.querySelector('.a2ui-surface')).toBe(surfaceNode);
    await waitFor(() => element.querySelector('[data-node-id="cpuText"]')?.textContent === 'CPU 7', 5000, 'overlay after updateBlocks');
    expect(surface.dataModel.name).toBe('本地草稿');
    expect(surface.baseDataModel.name).toBe('服务器2');
    expect(surface.getConflicts()).toContain('/name');
    expect(document.activeElement).toBe(nameInput);
    expect(calls.filter((call) => call.url.includes('/v1/blocks/')).length).toBe(sourceCallsBefore);

    // Old revision <= current is ignored; unknown event ignored with diagnostic; revision unchanged.
    currentSse!.push(sseEvent(2, 'updateDataModel', {
      type: 'updateDataModel', uiId: UI_ID, revision: 2,
      blockId: 'config', surfaceId: 'configurator', ops: [{path: '/cpu', value: 99}]
    }));
    currentSse!.push(sseEvent(10, 'mystery', {type: 'mystery', uiId: UI_ID, revision: 10}));
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(surface.dataModel.cpu).toBe(7);
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision')).toBe('3');
    expect(getEnvelopeDiagnostics(element).some((entry) => entry.message.includes('未知 SSE 事件'))).toBe(true);

    // resync event -> GET snapshot rev 12 applies; local draft preserved; SSE stream remains usable.
    currentSnapshot = {
      revision: 12,
      blocks: [
        mdBlock('intro', 'resynced 正文'),
        a2uiSourceBlock('config', 'configurator', a2uiSrc.source),
        htmlSourceBlock('wave', htmlSrc.source, {summary: '波源', fallback: '波源 fallback'})
      ],
      dataModels: {config: {cpu: 8, name: '快照'}}
    };
    const snapshotCallsBeforeResync = calls.filter((call) => call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`).length;
    currentSse!.push(`event: resync\ndata: ${JSON.stringify({type: 'resync', uiId: UI_ID, revision: 12})}\n\n`);
    await waitFor(() => element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision') === '12', 5000, 'resync snapshot applied');
    expect(calls.filter((call) => call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`).length).toBe(snapshotCallsBeforeResync + 1);
    expect(element.querySelector('.iui-block[data-block-id="intro"]')?.textContent).toContain('resynced 正文');
    await waitFor(() => element.querySelector('[data-node-id="cpuText"]')?.textContent === 'CPU 8', 5000, 'resync overlay');
    expect(surface.dataModel.name).toBe('本地草稿');
    expect(surface.getConflicts()).toContain('/name');
    expect(element.querySelector('iframe')).toBe(iframeNode);

    // Reconnect after stream end: exponential backoff, since=currentRevision and Last-Event-ID.
    const sseCallsBefore = calls.filter((call) => call.url.includes('/events')).length;
    currentSse!.close();
    await waitFor(() => calls.filter((call) => call.url.includes('/events')).length > sseCallsBefore, 4000, 'SSE reconnect');
    const reconnectCall = calls.filter((call) => call.url.includes('/events')).slice(-1)[0];
    expect(reconnectCall.url).toContain('since=12');
    expect(reconnectCall.headers['last-event-id']).toBe('12');
    expect(reconnectCall.headers.authorization).toBe(`Bearer ${CAP}`);
    await waitFor(() => !!currentSse, 2000, 'reconnected stream');
    currentSse!.push(sseEvent(13, 'updateDataModel', {
      type: 'updateDataModel', uiId: UI_ID, revision: 13,
      blockId: 'config', surfaceId: 'configurator', ops: [{path: '/cpu', value: 9}]
    }));
    await waitFor(() => element.querySelector('[data-node-id="cpuText"]')?.textContent === 'CPU 9', 5000, 'event after reconnect');
    // Dispose aborts SSE fetch signal and stream.
    const activeSignal = reconnectCall.init?.signal as AbortSignal | undefined;
    controllers = controllers.filter((entry) => entry !== controller);
    controller.dispose();
    await flush();
    expect(activeSignal?.aborted).toBe(true);
  });

  test('SSE updateBlocks: failed new source keeps old iframe+fallback; retry/new revision fetches verified content and replaces', async() => {
    const {host} = await bootHost();
    const oldHtml = '<!doctype html><html><body><div id="old-html">old</div></body></html>';
    const newHtml = '<!doctype html><html><body><div id="new-html">new</div></body></html>';
    const oldSrc = sourceFromText(oldHtml, 'text/html; charset=utf-8');
    const newSrc = sourceFromText(newHtml, 'text/html; charset=utf-8');
    const blocks1 = [mdBlock('intro', '正文'), htmlSourceBlock('wave', oldSrc.source, {summary: '旧波源', fallback: '旧 fallback'})];
    const envelope = m2Envelope(blocks1);
    let currentSse: ReturnType<typeof createSseStream> | null = null;
    let newBlobMode: 'fail' | 'ok' = 'fail';
    let newBlobCalls = 0;
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) {
        return jsonResponse(snapshotBody(UI_ID, 1, blocks1, {}));
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${oldSrc.sha256}`) {
        return responseWithBytes(oldSrc.bytes, 'text/html; charset=utf-8');
      }
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${newSrc.sha256}`) {
        newBlobCalls += 1;
        if(newBlobMode === 'fail') return jsonResponse({ok: false, error: {code: 'unavailable', message: 'blob down'}}, 503);
        return responseWithBytes(newSrc.bytes, 'text/html; charset=utf-8');
      }
      if(call.method === 'GET' && call.url.includes('/events')) {
        currentSse = createSseStream(call.init?.signal);
        return currentSse.response;
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('iframe') && !!currentSse, 10000, 'old source iframe');
    const oldIframe = element.querySelector('iframe') as HTMLIFrameElement;
    const newBlocks = [mdBlock('intro', '正文2'), htmlSourceBlock('wave', newSrc.source, {summary: '新波源', fallback: '新 fallback'})];
    currentSse!.push(sseEvent(2, 'updateBlocks', {type: 'updateBlocks', uiId: UI_ID, revision: 2, blocks: newBlocks, dataModels: {}}));
    await waitFor(() => element.querySelector('[data-role="html-source-note"]')?.getAttribute('data-state') === 'error', 5000, 'new source failure notice');
    expect(element.querySelector('iframe')).toBe(oldIframe);
    expect(element.querySelector('[data-role="html-fallback"]')?.textContent).toContain('新 fallback');
    expect(element.querySelector('[data-role="html-source-note"]')?.textContent).toContain('保留上一版');
    expect(newBlobCalls).toBe(1);
    expect(getEnvelopeDiagnostics(element).some((entry) => entry.message.includes('HTML 源加载失败'))).toBe(true);
    // Same revision 3 with same source tc; now blob succeeds -> old iframe replaced only after verification.
    newBlobMode = 'ok';
    currentSse!.push(sseEvent(3, 'updateBlocks', {type: 'updateBlocks', uiId: UI_ID, revision: 3, blocks: newBlocks, dataModels: {}}));
    await waitFor(() => element.querySelector('iframe') && element.querySelector('iframe') !== oldIframe, 5000, 'new source iframe replaced');
    const newIframeNode = element.querySelector('iframe') as HTMLIFrameElement;
    expect(newIframeNode.getAttribute('srcdoc')).toContain('new-html');
    expect(newIframeNode.getAttribute('srcdoc')).not.toContain('old-html');
    expect(element.querySelector('[data-role="html-fallback"]')?.textContent).toContain('新 fallback');
    expect(element.querySelector('[data-role="html-source-note"]')).toBeNull();
    expect(newBlobCalls).toBe(2);
    expect(calls.filter((call) => call.url.includes('/v1/blocks/')).length).toBe(3); // old once + new fail + new ok
  });

  test('M2 HTML block without bridge.events submit declaration never posts and shows hint; copy/resize stay local', async() => {
    const {scope} = await bootHost();
    const htmlText = '<!doctype html><html><body><div id="no-submit">local only</div></body></html>';
    const htmlSrc = sourceFromText(htmlText, 'text/html; charset=utf-8');
    const blocks = [mdBlock('intro', 'HTML 无 submit'), htmlSourceBlock('wave', htmlSrc.source, {summary: '无 submit', fallback: '无 submit fallback'})];
    const envelope = m2Envelope(blocks);
    const {calls} = installFetchMock((call) => {
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/ui/${UI_ID}`) return jsonResponse(snapshotBody(UI_ID, 1, blocks, {}));
      if(call.method === 'GET' && call.url === `${ADAPTER_BASE}/v1/blocks/${htmlSrc.sha256}`) return responseWithBytes(htmlSrc.bytes, 'text/html; charset=utf-8');
      if(call.method === 'GET' && call.url.includes('/events')) return idleSseStream(call.init?.signal).response;
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });
    const {element} = await mountText(JSON.stringify(envelope));
    await waitFor(() => !!element.querySelector('.iui-block[data-block-id="wave"] iframe'), 10000, 'no-submit html iframe');
    const iframe = element.querySelector('.iui-block[data-block-id="wave"] iframe') as HTMLIFrameElement;
    const srcdoc = iframe.getAttribute('srcdoc') ?? '';
    const token = tokenFromSrcdoc(srcdoc);
    const blockId = blockIdFromSrcdoc(srcdoc);
    sendBridgeMessage(iframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'submit', data: {angle: 30}});
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'blocked', 4000, 'blocked status');
    expect(element.querySelector('[data-role="html-submit-confirm"]')).toBeNull();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('未声明 submit');
    expect(element.querySelector('[data-role="html-status"]')?.textContent).toContain('未声明 submit');
    // copy/resize/ready are local only and never POST.
    sendBridgeMessage(iframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'copy', text: '本地复制'});
    sendBridgeMessage(iframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'resize', height: 420});
    sendBridgeMessage(iframe, {channel: HTML_BRIDGE_CHANNEL, token, blockId, type: 'ready'});
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(iframe.style.height).toBe('420px');
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    expect(scope.sent).toHaveLength(0);
  });

  test('legacy no-adapter envelope keeps M1-H behavior and sendText path; source-only without adapter degrades', async() => {
    const {host, scope} = await bootHost();
    const inline = parseIntelligentEnvelope(JSON.stringify({
      version: '1.0', id: 'reply-legacy', revision: 1,
      blocks: [{
        id: 'a', kind: 'a2ui',
        a2ui: {
          version: 'v1.0', surfaceId: 'legacy-s', catalogId: 'intelligent.ui.v1',
          messages: [{createSurface: {surfaceId: 'legacy-s', catalogId: 'intelligent.ui.v1', dataModel: {}, components: [
            {id: 'root', component: 'Column', children: ['submit']},
            {id: 'submit', component: 'Button', text: '旧提交', action: {event: {name: 'legacy_submit', context: {ok: true}}}}
          ]}}]
        }
      }]
    }));
    expect(inline).toBeTruthy();
    const {element} = await mountText(JSON.stringify({
      version: '1.0', id: 'reply-legacy', revision: 1,
      blocks: inline!.blocks
    }));
    await waitFor(() => !!element.querySelector('button[data-node-id="submit"]'), 10000, 'legacy envelope button');
    (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
    await waitFor(() => scope.sent.length === 1, 5000, 'legacy sendText');
    expect(scope.sent[0].text).toBe('[A2UI:legacy-s] legacy_submit {"ok":true}');
    expect(host.getService<any>('a2ui')).toBeTruthy();

    const validSha = 'b'.repeat(64);
    const legacySourceEnvelope = {
      version: '1.0', id: 'reply-legacy-source', revision: 1,
      blocks: [{
        id: 'h', kind: 'html', title: '旧源', fallback: '无适配器 fallback',
        source: {url: `/v1/blocks/${validSha}`, sha256: validSha, bytes: 10, mime: 'text/html'}
      }]
    };
    const legacySource = await mountText(JSON.stringify(legacySourceEnvelope));
    await waitFor(() => !!legacySource.element.querySelector('[data-role="html-error"]'), 5000, 'no adapter source degrade');
    expect(legacySource.element.querySelector('iframe')).toBeNull();
    expect(legacySource.element.querySelector('[data-role="html-error"]')?.textContent).toContain('M2');
    expect(legacySource.element.querySelector('[data-role="html-fallback"]')?.textContent).toBe('无适配器 fallback');
  });
});
