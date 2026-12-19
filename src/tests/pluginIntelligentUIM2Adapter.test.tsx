import {afterEach, describe, expect, test, vi} from 'vitest';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {spawn, type ChildProcess} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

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
import {getEnvelopeDiagnostics} from '@/plugin/plugins/a2ui/envelopeView';

let hosts: TwebPluginHost[] = [];
let controllers: Array<{dispose: () => void}> = [];
const adapterProcs: ChildProcess[] = [];
const dirs: string[] = [];

function createFakeScope(myId: number) {
  const sent: any[] = [];
  const scope: any = {
    sent,
    managers: {appMessagesManager: {sendText: vi.fn(async (options: any) => { sent.push(options); })}},
    myId,
    getMyId: vi.fn(() => myId),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };
  return scope;
}

async function bootHost(myId: number) {
  resetPluginRuntime();
  resetSurfaceStateMemoryForTests();
  const scope = createFakeScope(myId);
  const host = new TwebPluginHost({silent: true, getRootScope: () => scope});
  for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
  await host.boot();
  hosts.push(host);
  setActivePluginHost(host);
  return {host, scope};
}

async function mountText(text: string, message: any) {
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

async function waitFor(check: () => boolean, timeout = 10000, label = 'condition') {
  const started = Date.now();
  while(!check()) {
    if(Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function sha(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

afterEach(async() => {
  for(const controller of controllers) { try { controller.dispose(); } catch {} }
  controllers = [];
  resetPluginRuntime();
  resetSurfaceStateMemoryForTests();
  for(const host of hosts.reverse()) { try { await host.dispose(); } catch {} }
  hosts = [];
  for(const proc of adapterProcs.reverse()) { try { proc.kill('SIGTERM'); } catch {} }
  adapterProcs.length = 0;
  await new Promise((resolve) => setTimeout(resolve, 50));
  for(const dir of dirs) { try { rmSync(dir, {recursive: true, force: true}); } catch {} }
  dirs.length = 0;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
});

const ADAPTER_SERVICE_PATH = '/root/.pots/bots/astra/workspace/intelligentui-plan/adapter/src/service.mjs';
const describeAdapter = existsSync(ADAPTER_SERVICE_PATH) ? describe : describe.skip;

describeAdapter('M2 client real adapter dry-run integration', () => {
  test('publish -> snapshot/source -> localStorage draft -> real POST action -> SSE updateBlocks/updateDataModel -> quit', async() => {
    const dir = mkdtempSync(join(tmpdir(), 'iui-client-real-'));
    dirs.push(dir);
    const ACCOUNT = '100000001';
    const BOT = '9089737807';
    const UI_ID = 'ui_real_integration';

    const payload = {
      version: 'v1.0',
      surfaceId: 'configurator',
      catalogId: 'intelligent.ui.v1',
      messages: [{
        createSurface: {
          surfaceId: 'configurator',
          catalogId: 'intelligent.ui.v1',
          dataModel: {cpu: 4, memory: 2, storage: 40, budget: 100, name: '', derived: {total: 100, remaining: 0, over: 0, overBudget: false}},
          components: [
            {id: 'root', component: 'Column', children: ['cpuText', 'nameField', 'submit']},
            {id: 'cpuText', component: 'Text', text: {'@path': '/cpu'}, prefix: 'CPU '},
            {id: 'nameField', component: 'TextField', label: '名称', value: {'@path': '/name'}},
            {id: 'submit', component: 'Button', text: '分析', busyText: '分析中…', action: {event: {name: 'analyze_config', context: {
              cpu: {'@path': '/cpu'}, memory: {'@path': '/memory'}, storage: {'@path': '/storage'},
              total: {'@path': '/derived/total'}, remaining: {'@path': '/derived/remaining'},
              overBudget: {'@path': '/derived/overBudget'}, name: {'@path': '/name'}
            }}}}
          ]
        }
      }]
    };
    const html = '<!doctype html><html><body><div id="real-wave">real wave</div><button onclick="twebSubmit({wave:42})">send</button></body></html>';
    const payloadBytes = Buffer.from(JSON.stringify(payload));
    const htmlBytes = Buffer.from(html);
    const payloadSha = sha(payloadBytes);
    const htmlSha = sha(htmlBytes);
    const blocks = [
      {id: 'intro', kind: 'markdown', text: '真实适配器联调说明', fallback: '真实适配器联调说明'},
      {id: 'config', kind: 'a2ui', surfaceId: 'configurator', catalogId: 'intelligent.ui.v1', source: {url: `/v1/blocks/${payloadSha}`, sha256: payloadSha, bytes: payloadBytes.length, mime: 'application/json'}, fallback: '配置器降级摘要'},
      {id: 'wave', kind: 'html', summary: '真实波源摘要', source: {url: `/v1/blocks/${htmlSha}`, sha256: htmlSha, bytes: htmlBytes.length, mime: 'text/html; charset=utf-8'}, fallback: '真实波源 fallback'}
    ];
    const runnerPath = join(dir, 'runner.mjs');
    writeFileSync(runnerPath, `
import {createAdapterService} from 'file:///root/.pots/bots/astra/workspace/intelligentui-plan/adapter/src/service.mjs';
import {readFileSync} from 'node:fs';
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const service = createAdapterService({dbPath: cfg.dbPath, secretPath: cfg.secretPath, host: '127.0.0.1', port: 0, silent: true});
await service.start();
const url = service.baseUrl;
try {
  for (const blob of cfg.blobs) {
    const res = await fetch(url + '/internal/blocks', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(blob)});
    if (!res.ok) throw new Error('block upload failed: ' + await res.text());
  }
  const pubRes = await fetch(url + '/internal/publish', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(cfg.publish)});
  const ack = await pubRes.json();
  if (pubRes.status !== 200) throw new Error('publish failed: ' + JSON.stringify(ack));
  const envelope = service.ports.telegram.latestEnvelope();
  process.stdout.write(JSON.stringify({ok: true, url, envelope, ack}) + '\\n');
  setInterval(() => {}, 1 << 20);
} catch (error) {
  process.stderr.write(String(error?.stack ?? error));
  process.exit(1);
}
`);
    const configPath = join(dir, 'config.json');
    writeFileSync(configPath, JSON.stringify({
      dbPath: join(dir, 'adapter.sqlite'),
      secretPath: join(dir, 'secret'),
      blobs: [
        {mime: 'application/json', dataBase64: payloadBytes.toString('base64')},
        {mime: 'text/html; charset=utf-8', dataBase64: htmlBytes.toString('base64')}
      ],
      publish: {
        requestId: 'pub:real-integration',
        uiId: UI_ID,
        target: {accountId: ACCOUNT, botId: BOT, conversationId: `tg:${BOT}:0`},
        envelope: {version: '1.0', id: UI_ID, revision: 1, blocks, fallback: '真实适配器整条消息降级摘要'}
      }
    }));
    const proc = spawn(process.execPath, [runnerPath, configPath], {stdio: ['ignore', 'pipe', 'pipe']});
    adapterProcs.push(proc);
    let stdout = '';
    let stderr = '';
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const bootInfo: any = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('adapter runner timeout: ' + stderr)), 8000);
      proc.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        const line = stdout.split('\n')[0];
        if(stdout.includes('\n') && line) {
          clearTimeout(timer);
          try { resolve(JSON.parse(line)); } catch (error) { reject(error); }
        }
      });
      proc.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error('adapter runner exited ' + code + ': ' + stderr));
      });
    });
    const baseUrl = bootInfo.url;
    expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const rawEnvelope = bootInfo.envelope;
    expect(rawEnvelope.adapter.baseUrl).toBe(baseUrl);
    expect(typeof rawEnvelope.adapter.cap).toBe('string');
    expect(bootInfo.ack.ok).toBe(true);
    expect(bootInfo.ack.messageId).toBe('1000');

    // Wrap global fetch to observe real requests while forwarding them.
    const realFetch = globalThis.fetch.bind(globalThis);
    const seen: Array<{method: string; url: string; headers: Record<string, string>; body?: any}> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: any, init: any = {}) => {
      const headers: Record<string, string> = {};
      new Headers(init.headers || {}).forEach((v, k) => { headers[k.toLowerCase()] = v; });
      let body = init.body;
      if(typeof body === 'string') { try { body = JSON.parse(body); } catch {} }
      seen.push({method: String(init.method || 'GET').toUpperCase(), url: String(input), headers, body});
      return await realFetch(input, init);
    }));

    const {host, scope} = await bootHost(Number(ACCOUNT));
    // Local mid (9001) intentionally differs from server botMessageId (1000).
    const {element} = await mountText(JSON.stringify(rawEnvelope), {peerId: Number(BOT), mid: 9001, fromId: Number(BOT)});
    await waitFor(() => !!element.querySelector('[data-node-id="nameField"] input') && !!element.querySelector('iframe'), 12000, 'real source render');
    await waitFor(() => !!seen.find((call) => call.url.includes('/events')), 5000, 'real SSE connected');
    expect(seen[0].url).toBe(`${baseUrl}/v1/ui/${UI_ID}`);
    const sourceCalls = seen.filter((call) => call.url.includes('/v1/blocks/'));
    expect(sourceCalls.length).toBeGreaterThanOrEqual(2);
    expect(sourceCalls.every((call) => call.headers.authorization === `Bearer ${rawEnvelope.adapter.cap}`)).toBe(true);
    expect(element.querySelector('iframe')?.getAttribute('srcdoc')).toContain('real-wave');
    expect(element.querySelector('.iui-block[data-block-id="wave"]')?.getAttribute('data-html-trust')).toBe('trusted-bot');

    // Local edit + submit -> real POST /v1/actions with botMessageId 1000 (not local mid 9001).
    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    nameInput.value = '真实端到端草稿';
    nameInput.dispatchEvent(new Event('input', {bubbles: true}));
    await new Promise((resolve) => setTimeout(resolve, 50));
    (element.querySelector('button[data-node-id="submit"]') as HTMLButtonElement).click();
    await waitFor(() => !!seen.find((call) => call.method === 'POST' && call.url === `${baseUrl}/v1/actions`), 8000, 'real POST action');
    await waitFor(() => element.querySelector('[data-role="m2-action-status"]')?.getAttribute('data-state') === 'accepted', 8000, 'real ack');
    const post = seen.find((call) => call.method === 'POST' && call.url === `${baseUrl}/v1/actions`)!;
    expect(post.headers.authorization).toBe(`Bearer ${rawEnvelope.adapter.cap}`);
    expect(Object.keys(post.body)).toHaveLength(12);
    expect(post.body).toMatchObject({
      accountId: ACCOUNT, botId: BOT, conversationId: `tg:${BOT}:0`,
      messageId: '1000', uiId: UI_ID, blockId: 'config', surfaceId: 'configurator',
      revision: 1, event: 'analyze_config',
      values: {cpu: 4, memory: 2, storage: 40, total: 100, remaining: 0, overBudget: false, name: '真实端到端草稿'}
    });
    expect(scope.sent).toHaveLength(0);
    expect(element.querySelector('[data-role="m2-action-status"]')?.textContent).toContain('已收到 4 核 / 2 GB / 40 GB');
    const surface = host.getService<any>('a2ui').getSurface('configurator', `${BOT}:9001#config`);
    expect(surface).toBeTruthy();
    expect(surface.lastSubmittedModel.name).toBe('真实端到端草稿');
    const iframeBefore = element.querySelector('iframe');

    // Bot reply via /internal/commit: updateBlocks rev2 (markdown + dataModels), SSE updates client in place.
    const commit1 = await fetch(baseUrl + '/internal/commit', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        uiId: UI_ID,
        expectedRevision: 1,
        requestId: 'reply:real-1',
        submissionId: post.body.submissionId,
        blocks: [
          {id: 'intro', kind: 'markdown', text: '适配器已回写的新正文', fallback: '适配器已回写的新正文'},
          blocks[1],
          blocks[2],
          {id: 'analysis', kind: 'markdown', text: '真实分析块', fallback: '真实分析块'}
        ],
        dataModelOps: [{blockId: 'config', path: '/name', value: '真实端到端草稿'}, {blockId: 'config', path: '/derived/total', value: 120}]
      })
    });
    const commit1Json = await commit1.json();
    expect(commit1.status, JSON.stringify(commit1Json)).toBe(200);
    expect(commit1Json.revision).toBe(2);
    await waitFor(() => element.querySelector('.iui-block[data-block-id="analysis"]')?.textContent?.includes('真实分析块'), 8000, 'real SSE updateBlocks');
    expect(element.querySelector('.iui-block[data-block-id="intro"]')?.textContent).toContain('适配器已回写的新正文');
    expect(element.querySelector('iframe')).toBe(iframeBefore);
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision')).toBe('2');
    expect(surface.dataModel.name).toBe('真实端到端草稿');

    // Second commit only dataModelOps -> updateDataModel SSE revision 3.
    const commit2 = await fetch(baseUrl + '/internal/commit', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        uiId: UI_ID,
        expectedRevision: 2,
        requestId: 'reply:real-2',
        dataModelOps: [{blockId: 'config', path: '/cpu', value: 8}]
      })
    });
    expect(commit2.status).toBe(200);
    await waitFor(() => element.querySelector('[data-node-id="cpuText"]')?.textContent === 'CPU 8', 8000, 'real SSE updateDataModel');
    expect(element.querySelector('.intelligent-ui-envelope')?.getAttribute('data-envelope-revision')).toBe('3');
    expect(surface.baseDataModel.cpu).toBe(8);
    expect(surface.dataModel.name).toBe('真实端到端草稿');
    expect(getEnvelopeDiagnostics(element).filter((entry) => entry.kind === 'm2-error')).toHaveLength(0);
    // Snapshot endpoint now exposes botMessageId and revision 3 + dataModels.
    const snapRes = await fetch(`${baseUrl}/v1/ui/${UI_ID}`, {headers: {authorization: `Bearer ${rawEnvelope.adapter.cap}`}});
    const snap = await snapRes.json();
    expect(snap.botMessageId).toBe('1000');
    expect(snap.ui.revision).toBe(3);
    expect(snap.ui.dataModels.config.cpu).toBe(8);
    expect(snap.ui.blocks.some((b: any) => b.id === 'analysis')).toBe(true);
    // Duplicate same submissionId/body returns duplicate:true from real adapter.
    const dupRes = await fetch(`${baseUrl}/v1/actions`, {
      method: 'POST',
      headers: {'content-type': 'application/json', authorization: `Bearer ${rawEnvelope.adapter.cap}`},
      body: JSON.stringify(post.body)
    });
    const dup = await dupRes.json();
    expect(dupRes.status).toBe(200);
    expect(dup.duplicate).toBe(true);
  });
});
