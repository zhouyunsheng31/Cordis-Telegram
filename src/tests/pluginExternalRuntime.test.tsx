vi.mock('@lib/richTextProcessor/wrapRichText', () => ({
  default: (text: string) => {
    const fragment = document.createDocumentFragment();
    fragment.append(document.createTextNode(text));
    return fragment;
  }
}));

import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {TwebPluginHost} from '@/plugin/host';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {appendToolbarSlotButtons, DEFAULT_TOOLBAR_BUTTON_ORDER} from '@components/richMessageInput/toolbarSlots';
import {createWorkerEndpoint} from '@/plugin/runtime/external/workerProtocol';
import {WorkerExternalEngine} from '@/plugin/runtime/external/workerTransport';
import {resolveExternalLimits} from '@/plugin/runtime/external/limits';

function examplePackage(name: string) {
  const dir = resolve(process.cwd(), 'examples/external-plugins', name);
  return {
    manifest: JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')),
    source: readFileSync(resolve(dir, 'dist/main.js'), 'utf8')
  };
}

function makePlugin(id: string, source: string, extra: Record<string, any> = {}) {
  return {
    manifest: {
      schemaVersion: 1,
      id,
      name: `Test ${id}`,
      version: '1.0.0',
      apiVersion: '^1.0.0',
      runtime: 'quickjs',
      entry: 'dist/main.js',
      ...extra
    },
    source
  };
}

const PROBE_BASE_PERMISSIONS = ['commands.register', 'ui.render:message', 'storage.private', 'settings.read', 'message.read:selected'];

function probeManifest(id: string, extra: Record<string, any> = {}) {
  return {
    schemaVersion: 1,
    id,
    name: `Probe ${id}`,
    version: '1.0.0',
    apiVersion: '^1.0.0',
    runtime: 'quickjs',
    entry: 'dist/main.js',
    permissions: [...PROBE_BASE_PERMISSIONS],
    contributes: {
      commands: [
        {id: 'echo', title: 'Echo', input: 'none'},
        {id: 'dto', title: 'DTO', input: 'selection'},
        {id: 'loop', title: 'Loop', input: 'none'},
        {id: 'boom', title: 'Boom', input: 'none'},
        {id: 'oom', title: 'OOM', input: 'none'},
        {id: 'badSchema', title: 'Bad', input: 'none'},
        {id: 'huge', title: 'Huge', input: 'none'},
        {id: 'kvSet', title: 'KV Set', input: 'selection'},
        {id: 'kvGet', title: 'KV Get', input: 'none'},
        {id: 'kvKey', title: 'KV Key', input: 'selection'},
        {id: 'settings', title: 'Settings', input: 'none'}
      ]
    },
    defaultConfig: {label: 'default'},
    ...extra
  };
}

const PROBE_SOURCE = `
tweb.commands.register('echo', function() {
  return {type: 'text', text: 'ok'};
});
tweb.commands.register('dto', async function(input) {
  var keys = Object.keys(input || {}).sort().join(',');
  return {type: 'text', text: keys + '|' + String(input.selectionText.length) + '|' + String(input.truncated)};
});
tweb.commands.register('loop', function() {
  while (true) {}
});
tweb.commands.register('boom', function() {
  throw new Error('boom-from-plugin');
});
tweb.commands.register('oom', function() {
  var a = new ArrayBuffer(8 * 1024 * 1024);
  return {type: 'text', text: String(a.byteLength)};
});
tweb.commands.register('badSchema', function() {
  return {type: 'element', tag: 'script', text: 'alert(1)'};
});
tweb.commands.register('huge', function() {
  return {type: 'text', text: 'x'.repeat(70000)};
});
tweb.commands.register('kvSet', async function(input) {
  await tweb.storage.set('v', input.selectionText);
  return {type: 'text', text: 'stored'};
});
tweb.commands.register('kvGet', async function() {
  var value = await tweb.storage.get('v');
  return {type: 'text', text: JSON.stringify(value)};
});
tweb.commands.register('kvKey', async function(input) {
  await tweb.storage.set(input.selectionText, 1);
  return {type: 'text', text: 'key-ok'};
});
tweb.commands.register('settings', async function() {
  var settings = await tweb.settings.get();
  return {type: 'text', text: JSON.stringify(settings)};
});
`;


function toolbarRunner(runtime: any) {
  return async (request: {pluginId: string; commandId: string; selectionText: string}) => {
    const result = await runtime.runCommand(request.pluginId, request.commandId, {selectionText: request.selectionText});
    return {ok: !!result.ok, node: result.node, error: result.error?.message};
  };
}

let hosts: TwebPluginHost[] = [];

type BootOptions = Record<string, any> & {sent?: any[]};

async function bootHost(options: BootOptions = {}) {
  resetPluginRuntime();
  const sent = options.sent ?? [];
  const scope: any = {
    sent,
    managers: {
      appMessagesManager: {
        sendText: vi.fn(async (payload: any) => {
          sent.push(payload);
          return true;
        }),
        getHistory: vi.fn(async () => ['history'])
      },
      appChatsManager: {getChat: vi.fn(async (id: any) => ({id}))},
      appUsersManager: {getUser: vi.fn(async (id: any) => ({id}))},
      appAccountManager: {}
    },
    getMyId: vi.fn(() => 42),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}}))
  };
  const {sent: _sent, ...rest} = options;
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope,
    externalRuntime: {
      engineMode: 'inline',
      limits: {
        initTimeoutMs: 4000,
        invocationTimeoutMs: 400,
        commandTimeoutMs: 400,
        rendererTimeoutMs: 300,
        eventTimeoutMs: 300,
        memoryLimitBytes: 2 * 1024 * 1024
      }
    },
    ...rest
  });
  await host.boot();
  setActivePluginHost(host);
  hosts.push(host);
  return {host, scope, sent};
}

afterEach(async () => {
  for(const host of hosts.reverse()) {
    try {
      await host.dispose();
    } catch {}
  }
  hosts = [];
  resetPluginRuntime();
  document.body.innerHTML = '';
});

function makeToolbar() {
  const container = document.createElement('div');
  const resultContainer = document.createElement('div');
  resultContainer.hidden = true;
  const buttons: Record<string, HTMLElement> = {};
  for(const key of DEFAULT_TOOLBAR_BUTTON_ORDER) {
    const button = document.createElement('button');
    button.dataset.key = key;
    buttons[key] = button;
  }
  return {container, resultContainer, buttons};
}

describe('external plugin runtime: shipped examples', () => {
  it('word-count: selected text -> toolbar action -> declarative card, with settings and no chat access', async () => {
    const {host, scope, sent} = await bootHost();
    const runtime = host.getExternalRuntime();
    const pkg = examplePackage('word-count');
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    expect(adapter.isActive).toBe(true);
    const info = adapter.toDebugInfo();
    expect(info.transport).toBe('inline');
    expect(info.installRecord.verification.status).toBe('unverified');
    expect(info.installRecord.packageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(info.commands).toEqual([expect.objectContaining({id: 'wordCount', input: 'selection', granted: true})]);
    expect(info.uiContributions[0]).toMatchObject({slot: 'composer.toolbar.extra', granted: true});

    const result = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'hello world\nline2'});
    expect(result.ok).toBe(true);
    expect(result.schema?.type).toBe('element');
    expect((result.node as HTMLElement).className).toContain('tweb-ext-word-count');
    expect((result.node as HTMLElement).textContent).toContain('字符 17 · 不含空白 15 · 词 3 · 行 2');
    expect((result.node as HTMLElement).textContent).toContain('选中：hello world');

    // Settings are read through the broker; host config changes reload the adapter.
    const longText = 'abcdefghijklmnopqrstuvwxyz';
    expect(await host.setPluginConfig('org.example.word-count', {previewLength: 12})).toBe(true);
    const shortened = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: longText});
    expect(shortened.ok).toBe(true);
    expect((shortened.node as HTMLElement).textContent).toContain('选中：abcdefghijkl…');

    // Toolbar integration: declarative host component renders a real button, click runs the command.
    const toolbar = makeToolbar();
    appendToolbarSlotButtons(toolbar.container, {
      buttons: toolbar.buttons,
      resultContainer: toolbar.resultContainer,
      getSelectionText: () => 'abc def',
      runExternalCommand: toolbarRunner(runtime)
    });
    expect(toolbar.container.children.length).toBe(8);
    const externalButton = toolbar.container.querySelector('button.tweb-external-toolbar-button') as HTMLButtonElement;
    expect(externalButton).toBeTruthy();
    expect(externalButton.dataset.externalPlugin).toBe('org.example.word-count');
    expect(externalButton.dataset.externalCommand).toBe('wordCount');
    expect(externalButton.textContent).toBe('字数统计');
    externalButton.click();
    await vi.waitFor(() => expect(toolbar.resultContainer.textContent).toContain('字符 7'), {timeout: 3000});
    expect(toolbar.resultContainer.hidden).toBe(false);
    expect(toolbar.resultContainer.textContent).toContain('选中：abc def');

    // The plugin never sees chat history or sends messages.
    expect(sent).toEqual([]);
    expect(scope.managers.appMessagesManager.getHistory).not.toHaveBeenCalled();
  });

  it('message-card: matched message -> declarative card; button action dispatches an event only', async () => {
    const {host, sent} = await bootHost();
    const runtime = host.getExternalRuntime();
    const pkg = examplePackage('message-card');
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    expect(adapter.isActive).toBe(true);

    const registry = host.getMessageRenderers();
    const renderer = registry.select({text: '/todo buy milk'});
    expect(renderer?.id).toBe('external:org.example.message-card:todo');
    expect(renderer?.match?.({text: 'hello world'})).toBe(false);

    const uiActions: any[] = [];
    const messageActions: any[] = [];
    host.root.on('session/ui-action', (payload: any) => uiActions.push(payload));
    host.root.on('tweb/message-action', (payload: any) => messageActions.push(payload));
    host.root.on('live/message-action', (payload: any) => messageActions.push(payload));

    const node = await renderer!.render({text: '/todo buy milk'}) as HTMLElement;
    expect(node).toBeTruthy();
    expect(node.className).toContain('tweb-ext-message-card');
    expect(node.textContent).toContain('待办');
    expect(node.textContent).toContain('buy milk');
    expect(node.querySelector('.tweb-ext-count')?.textContent).toBe('已完成 0 次');

    const button = node.querySelector('button.tweb-ext-action') as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.textContent).toBe('完成');
    button.click();
    await vi.waitFor(() => expect(runtime.getKV('org.example.message-card')?.completed).toBe(1), {timeout: 3000});

    expect(uiActions).toHaveLength(1);
    expect(uiActions[0]).toMatchObject({
      pluginId: 'org.example.message-card',
      action: 'complete',
      slot: 'external.renderer',
      rendererId: 'todo',
      payload: {body: 'buy milk'}
    });
    expect(messageActions).toEqual([]);
    expect(sent).toEqual([]);
    expect(host.listRenderers().some((item) => item.id === 'markdown')).toBe(false);
  });
});

describe('external plugin runtime: permissions and capabilities', () => {
  it('denies by default, gates contributions per capability, and re-checks after grant/revoke', async () => {
    const {host} = await bootHost();
    const runtime = host.getExternalRuntime();
    const pkg = examplePackage('word-count');
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: []});
    expect(adapter.isActive).toBe(true);
    expect(runtime.getPermissions('org.example.word-count')?.granted).toEqual([]);

    let denied = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'abc'});
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('E_PERMISSION_DENIED');

    const toolbarEmpty = makeToolbar();
    appendToolbarSlotButtons(toolbarEmpty.container, {
      buttons: toolbarEmpty.buttons,
      runExternalCommand: toolbarRunner(runtime)
    });
    expect(toolbarEmpty.container.querySelector('.tweb-external-toolbar-button')).toBeNull();

    await expect(runtime.grant('org.example.word-count', ['message.send'])).rejects.toMatchObject({code: 'E_PERMISSION_FORBIDDEN'});
    await expect(runtime.grant('org.example.word-count', ['storage.private'])).rejects.toMatchObject({code: 'E_PERMISSION_NOT_DECLARED'});

    await runtime.grant('org.example.word-count', ['commands.register']);
    denied = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'abc'});
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('E_PERMISSION_DENIED');

    await runtime.grant('org.example.word-count', ['ui.render:message', 'message.read:selected', 'settings.read']);
    const allowed = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'abc'});
    expect(allowed.ok).toBe(true);
    expect((allowed.node as HTMLElement).textContent).toContain('字符 3');

    // Not granted ui.slot:toolbar yet -> no toolbar button; grant -> host reload adds it.
    const toolbarBefore = makeToolbar();
    appendToolbarSlotButtons(toolbarBefore.container, {buttons: toolbarBefore.buttons, runExternalCommand: async() => ({ok: false})});
    expect(toolbarBefore.container.querySelector('.tweb-external-toolbar-button')).toBeNull();

    await runtime.grant('org.example.word-count', ['ui.slot:toolbar']);
    const toolbarAfter = makeToolbar();
    appendToolbarSlotButtons(toolbarAfter.container, {buttons: toolbarAfter.buttons, runExternalCommand: async() => ({ok: false})});
    expect(toolbarAfter.container.querySelector('.tweb-external-toolbar-button')).toBeTruthy();

    await runtime.revoke('org.example.word-count', ['message.read:selected']);
    denied = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'abc'});
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('E_PERMISSION_DENIED');

    await runtime.revoke('org.example.word-count', ['ui.slot:toolbar']);
    const toolbarRevoked = makeToolbar();
    appendToolbarSlotButtons(toolbarRevoked.container, {buttons: toolbarRevoked.buttons, runExternalCommand: async() => ({ok: false})});
    expect(toolbarRevoked.container.querySelector('.tweb-external-toolbar-button')).toBeNull();
  });

  it('revoking a capability invalidates an in-flight invocation and replaces the engine', async () => {
    const {host} = await bootHost();
    const runtime = host.getExternalRuntime();
    const pkg = makePlugin('org.test.inflight', PROBE_SOURCE, probeManifest('org.test.inflight'));
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: ['commands.register', 'ui.render:message', 'storage.private']});
    const oldEngine = adapter.getEngine();
    expect(oldEngine).toBeTruthy();

    const pending = runtime.runCommand('org.test.inflight', 'kvSet', {selectionText: 'value'});
    const revoke = runtime.revoke('org.test.inflight', ['storage.private']);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('E_PERMISSION_DENIED');
    await revoke;
    expect(oldEngine!.isDestroyed()).toBe(true);
    expect(adapter.getEngine()).toBeTruthy();
    expect(adapter.getEngine()).not.toBe(oldEngine);

    const after = await runtime.runCommand('org.test.inflight', 'kvSet', {selectionText: 'value'});
    expect(after.ok).toBe(false);
    expect(after.error?.code).toBe('E_PERMISSION_DENIED');
    expect(runtime.getPermissions('org.test.inflight')?.granted).toEqual(['commands.register', 'ui.render:message']);
  });

  it('settings and DTOs expose only the plugin config and minimal snapshots', async () => {
    const {host} = await bootHost();
    const runtime = host.getExternalRuntime();
    const card = examplePackage('message-card');
    await runtime.installPackage(card, {grantedPermissions: card.manifest.permissions});
    expect(await host.setPluginConfig('org.example.message-card', {cardTitle: '自定义标题'})).toBe(true);
    const registry = host.getMessageRenderers();
    const renderer = registry.select({text: '/todo demo'})!;
    const node = await renderer.render({text: '/todo demo', message: {peerId: 123, mid: 9}, peerId: 123, mid: 9} as any) as HTMLElement;
    expect(node.querySelector('strong')?.textContent).toBe('自定义标题');

    const probe = makePlugin('org.test.dto', PROBE_SOURCE, probeManifest('org.test.dto'));
    await runtime.installPackage(probe, {grantedPermissions: [...PROBE_BASE_PERMISSIONS]});
    const dto = await runtime.runCommand('org.test.dto', 'dto', {selectionText: 'x'.repeat(5000)});
    expect(dto.ok).toBe(true);
    expect((dto.node as HTMLElement).textContent).toBe('selectionText,truncated|4096|true');

    const settings = await runtime.runCommand('org.test.dto', 'settings', {});
    expect(settings.ok).toBe(true);
    expect(JSON.parse((settings.node as HTMLElement).textContent!)).toEqual({label: 'default'});
    expect((settings.node as HTMLElement).textContent).not.toMatch(/rootScope|managers|peerId|42/);
  });
});

describe('external plugin runtime: sandbox isolation and fault handling', () => {
  it('hides host globals/services/network from QuickJS and denies undeclared RPC', async () => {
    const {host, scope} = await bootHost();
    const runtime = host.getExternalRuntime();
    const isolationSource = `
      tweb.commands.register('probe', function() {
        var names = ['window','document','self','fetch','XMLHttpRequest','WebSocket','process','require','app','tg','rootScope','managers','cordis','__twebHostCall','__twebDispatch'];
        var parts = {};
        for (var i = 0; i < names.length; i++) parts[names[i]] = typeof globalThis[names[i]];
        parts.twebNetwork = typeof tweb.network;
        parts.twebMessages = typeof tweb.messages;
        parts.twebServices = typeof tweb.services;
        parts.storageGet = typeof tweb.storage.get;
        parts.pluginId = tweb.plugin.id;
        parts.sdk = tweb.sdkVersion;
        return {type: 'text', text: JSON.stringify(parts)};
      });
      tweb.commands.register('callForbidden', async function() {
        try { await tweb.storage.get('x'); return {type: 'text', text: 'leaked'}; }
        catch (error) { return {type: 'text', text: String(error.code || error.message)}; }
      });
      tweb.commands.register('listenForbidden', function() {
        try { tweb.events.on('chat.history', function() {}); return {type: 'text', text: 'subscribed'}; }
        catch (error) { return {type: 'text', text: String(error.code || error.message)}; }
      });
    `;
    const manifest = {
      schemaVersion: 1, id: 'org.test.isolation', name: 'Isolation', version: '1.0.0',
      apiVersion: '^1.0.0', runtime: 'quickjs', entry: 'dist/main.js',
      permissions: ['commands.register', 'ui.render:message'],
      contributes: {
        commands: [
          {id: 'probe', title: 'Probe', input: 'none'},
          {id: 'callForbidden', title: 'Call forbidden', input: 'none'},
          {id: 'listenForbidden', title: 'Listen forbidden', input: 'none'}
        ]
      }
    };
    await runtime.installPackage(makePlugin('org.test.isolation', isolationSource, manifest), {grantedPermissions: manifest.permissions});

    const probe = await runtime.runCommand('org.test.isolation', 'probe', {});
    expect(probe.ok).toBe(true);
    const data = JSON.parse((probe.node as HTMLElement).textContent!);
    for(const name of ['window', 'document', 'self', 'fetch', 'XMLHttpRequest', 'WebSocket', 'process', 'require', 'app', 'tg', 'rootScope', 'managers', 'cordis', '__twebHostCall', '__twebDispatch']) {
      expect(data[name]).toBe('undefined');
    }
    expect(data.twebNetwork).toBe('undefined');
    expect(data.twebMessages).toBe('undefined');
    expect(data.twebServices).toBe('undefined');
    expect(data.storageGet).toBe('function');
    expect(data.pluginId).toBe('org.test.isolation');
    expect(data.sdk).toBe('0.1.0');

    const forbidden = await runtime.runCommand('org.test.isolation', 'callForbidden', {});
    expect((forbidden.node as HTMLElement).textContent).toBe('E_PERMISSION_DENIED');
    const listen = await runtime.runCommand('org.test.isolation', 'listenForbidden', {});
    expect((listen.node as HTMLElement).textContent).toBe('E_EVENT_DENIED');

    expect(scope.managers.appMessagesManager.getHistory).not.toHaveBeenCalled();
    expect(scope.managers.appChatsManager.getChat).not.toHaveBeenCalled();
    expect(scope.managers.appUsersManager.getUser).not.toHaveBeenCalled();
    expect(scope.getMyId).not.toHaveBeenCalled();
  });

  it('handles timeout, plugin crash, OOM and invalid schema with fallbacks and engine recovery', async () => {
    const {host} = await bootHost({externalRuntime: {
      engineMode: 'inline',
      limits: {
        initTimeoutMs: 4000,
        invocationTimeoutMs: 80,
        commandTimeoutMs: 80,
        rendererTimeoutMs: 80,
        eventTimeoutMs: 80,
        memoryLimitBytes: 2 * 1024 * 1024
      }
    }});
    const runtime = host.getExternalRuntime();
    const pkg = makePlugin('org.test.faults', PROBE_SOURCE, probeManifest('org.test.faults'));
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: PROBE_BASE_PERMISSIONS});

    const echo = await runtime.runCommand('org.test.faults', 'echo', {});
    expect(echo.ok).toBe(true);
    expect((echo.node as HTMLElement).textContent).toBe('ok');

    const started = Date.now();
    const timeout = await runtime.runCommand('org.test.faults', 'loop', {});
    expect(Date.now() - started).toBeLessThan(2000);
    expect(timeout.ok).toBe(false);
    expect(timeout.error?.code).toBe('E_TIMEOUT');
    expect(adapter.getEngine()).toBeUndefined();

    const afterTimeout = await runtime.runCommand('org.test.faults', 'echo', {});
    expect(afterTimeout.ok).toBe(true);
    expect((afterTimeout.node as HTMLElement).textContent).toBe('ok');
    expect(adapter.isActive).toBe(true);

    const crash = await runtime.runCommand('org.test.faults', 'boom', {});
    expect(crash.ok).toBe(false);
    expect(crash.error?.code).toBe('E_PLUGIN_ERROR');
    expect(crash.error?.message).toContain('boom-from-plugin');

    const oom = await runtime.runCommand('org.test.faults', 'oom', {});
    expect(oom.ok).toBe(false);
    expect(oom.error?.code).toBe('E_MEMORY_LIMIT');
    const afterOom = await runtime.runCommand('org.test.faults', 'echo', {});
    expect(afterOom.ok).toBe(true);

    const badSchema = await runtime.runCommand('org.test.faults', 'badSchema', {});
    expect(badSchema.ok).toBe(false);
    expect(badSchema.error?.code).toBe('E_INVALID_SCHEMA');
    expect(badSchema.node).toBeUndefined();

    const huge = await runtime.runCommand('org.test.faults', 'huge', {});
    expect(huge.ok).toBe(false);
    expect(huge.error?.code).toBe('E_MESSAGE_TOO_LARGE');
  });

  it('falls back to the original Solid message component when an external renderer crashes or times out', async () => {
    const {host} = await bootHost();
    const runtime = host.getExternalRuntime();
    const pluginSource = `
      tweb.renderers.register('bad', function(input) {
        if (input.text.indexOf('boom') >= 0) throw new Error('renderer-crash');
        while (true) {}
      });
    `;
    const manifest = {
      schemaVersion: 1, id: 'org.test.fallback', name: 'Fallback', version: '1.0.0',
      apiVersion: '^1.0.0', runtime: 'quickjs', entry: 'dist/main.js',
      permissions: ['ui.render:message', 'message.read:matched'],
      contributes: {
        renderers: [{id: 'bad', title: 'Bad Renderer', priority: 90, match: {textPrefix: '!!'}}]
      }
    };
    await runtime.installPackage(makePlugin('org.test.fallback', pluginSource, manifest), {
      grantedPermissions: manifest.permissions
    });

    const {createSolidMessageText} = await import('@components/chat/bubbleParts/solidMessageText');

    // Crash -> immediate fallback to the original text component.
    const crashElement = document.createElement('div');
    document.body.appendChild(crashElement);
    const crashController = createSolidMessageText(crashElement, {
      sourceRevision: 1,
      source: {_: 'textWithEntities', text: '!! boom', entities: []},
      phase: 'final'
    });
    await vi.waitFor(() => expect(crashElement.textContent).toContain('!! boom'), {timeout: 3000});
    expect(crashElement.querySelector('.tweb-plugin-message')).toBeNull();
    crashController.dispose();
    crashElement.remove();

    // Timeout (infinite loop) -> falls back to original text, host stays responsive.
    const slowElement = document.createElement('div');
    document.body.appendChild(slowElement);
    const slowController = createSolidMessageText(slowElement, {
      sourceRevision: 1,
      source: {_: 'textWithEntities', text: '!! slow', entities: []},
      phase: 'final'
    });
    await vi.waitFor(() => expect(slowElement.textContent).toContain('!! slow'), {timeout: 4000});
    expect(slowElement.querySelector('.tweb-plugin-message')).toBeNull();
    slowController.dispose();
    slowElement.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.getExternalRuntime().inspect('org.test.fallback')?.installRecord.pluginId).toBe('org.test.fallback');
  });

  it('enforces KV quotas through the sandbox and isolates namespaces per plugin', async () => {
    const {host} = await bootHost({
      externalRuntime: {
        engineMode: 'inline',
        kvQuota: {maxEntries: 2, maxKeyBytes: 12, maxValueBytes: 24, maxTotalBytes: 48},
        limits: {initTimeoutMs: 4000, invocationTimeoutMs: 300}
      }
    });
    const runtime = host.getExternalRuntime();
    const pkgA = makePlugin('org.test.kva', PROBE_SOURCE, probeManifest('org.test.kva'));
    const pkgB = makePlugin('org.test.kvb', PROBE_SOURCE, probeManifest('org.test.kvb'));
    await runtime.installPackage(pkgA, {grantedPermissions: PROBE_BASE_PERMISSIONS});
    await runtime.installPackage(pkgB, {grantedPermissions: PROBE_BASE_PERMISSIONS});

    const ok = await runtime.runCommand('org.test.kva', 'kvSet', {selectionText: 'abc'});
    expect(ok.ok).toBe(true);
    expect((await runtime.runCommand('org.test.kva', 'kvGet', {})).node?.textContent).toBe('"abc"');
    expect((await runtime.runCommand('org.test.kvb', 'kvGet', {})).node?.textContent).toBe('null');

    const tooBig = await runtime.runCommand('org.test.kva', 'kvSet', {selectionText: 'x'.repeat(40)});
    expect(tooBig.ok).toBe(false);
    expect(tooBig.error?.code).toBe('E_QUOTA_EXCEEDED');
    const longKey = await runtime.runCommand('org.test.kva', 'kvKey', {selectionText: 'a-very-long-key'});
    expect(longKey.ok).toBe(false);
    expect(longKey.error?.code).toBe('E_QUOTA_EXCEEDED');
    expect(runtime.getKV('org.test.kva')).toEqual({v: 'abc'});
    expect(runtime.getKVStats('org.test.kvb')).toMatchObject({entries: 0, usedBytes: 0});
  });
});

describe('external plugin runtime: worker transport and loading', () => {
  function createFakeWorkerFactory() {
    const workers: any[] = [];
    const factory = (_url: URL) => {
      let handler: (message: any) => void = () => {};
      let endpoint: {dispose(): void} | undefined;
      const worker: any = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        onerror: null as ((event: ErrorEvent) => void) | null,
        terminated: false,
        postMessage: (message: any) => {
          queueMicrotask(() => handler(message));
        },
        terminate: () => {
          worker.terminated = true;
          endpoint?.dispose();
        }
      };
      endpoint = createWorkerEndpoint({
        postMessage: (message: any) => {
          queueMicrotask(() => worker.onmessage?.({data: message} as MessageEvent));
        },
        setOnMessage: (nextHandler: (message: any) => void) => {
          handler = nextHandler;
        }
      });
      workers.push(worker);
      return worker as Worker;
    };
    return {factory, workers};
  }

  it('runs the QuickJS sandbox in a worker transport, restarts after timeout and terminates on unload', async () => {
    const fake = createFakeWorkerFactory();
    const {host} = await bootHost({
      externalRuntime: {
        engineMode: 'worker',
        workerFactory: fake.factory,
        limits: {
          initTimeoutMs: 4000,
          invocationTimeoutMs: 80,
          commandTimeoutMs: 80,
          rendererTimeoutMs: 80,
          eventTimeoutMs: 80,
          workerKillGraceMs: 160,
          memoryLimitBytes: 2 * 1024 * 1024
        }
      }
    });
    const runtime = host.getExternalRuntime();
    const pkg = examplePackage('word-count');
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    expect(adapter.isActive).toBe(true);
    expect(adapter.toDebugInfo().transport).toBe('worker');
    expect(fake.workers.length).toBe(1);

    const result = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'worker path'});
    expect(result.ok).toBe(true);
    expect((result.node as HTMLElement).textContent).toContain('字符 11');
    expect(fake.workers[0].terminated).toBe(false);

    await runtime.uninstall('org.example.word-count');
    expect(fake.workers[0].terminated).toBe(true);
    expect(runtime.inspect('org.example.word-count')).toBeUndefined();

    // Timeout destroys the worker; a later invocation creates a fresh one.
    const faults = makePlugin('org.test.workerfaults', PROBE_SOURCE, probeManifest('org.test.workerfaults'));
    await runtime.installPackage(faults, {grantedPermissions: PROBE_BASE_PERMISSIONS});
    expect(fake.workers.length).toBe(2);
    const loop = await runtime.runCommand('org.test.workerfaults', 'loop', {});
    expect(loop.ok).toBe(false);
    expect(loop.error?.code).toBe('E_TIMEOUT');
    await vi.waitFor(() => expect(fake.workers[1].terminated).toBe(true), {timeout: 2000});
    const echo = await runtime.runCommand('org.test.workerfaults', 'echo', {});
    expect(echo.ok).toBe(true);
    expect((echo.node as HTMLElement).textContent).toBe('ok');
    expect(fake.workers.length).toBeGreaterThanOrEqual(3);
  });

  it('hard-kills a wedged worker when it never answers', async () => {
    const limits = resolveExternalLimits({
      invocationTimeoutMs: 40,
      initTimeoutMs: 2000,
      workerKillGraceMs: 40,
      memoryLimitBytes: 2 * 1024 * 1024
    });
    let terminated = false;
    const fakeWorker: any = {
      onmessage: null as any,
      onerror: null as any,
      postMessage: (message: any) => {
        if(message?.type === 'init') {
          queueMicrotask(() => fakeWorker.onmessage?.({data: {type: 'ready'}}));
        }
        // Invokes are intentionally never answered.
      },
      terminate: () => {
        terminated = true;
      }
    };
    const engine = new WorkerExternalEngine({
      init: {
        pluginId: 'org.test.wedged',
        pluginVersion: '1.0.0',
        apiVersion: '^1.0.0',
        source: '/* never evaluated */',
        limits: {
          memoryLimitBytes: limits.memoryLimitBytes,
          maxStackBytes: limits.maxStackBytes,
          invocationTimeoutMs: limits.invocationTimeoutMs,
          initTimeoutMs: limits.initTimeoutMs,
          maxMessageBytes: limits.maxMessageBytes,
          workerKillGraceMs: limits.workerKillGraceMs
        }
      },
      hostCall: async () => JSON.stringify({ok: true, value: null}),
      workerFactory: () => fakeWorker as Worker
    });
    await engine.start();
    const started = Date.now();
    const result = await engine.invoke('command.invoke', JSON.stringify({commandId: 'x', input: {}}));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe('E_TIMEOUT');
    expect(terminated).toBe(true);
  });

  it('supports boot-time local package loading, plan disable and URL cannot grant permissions', async () => {
    const wc = examplePackage('word-count');
    const {host} = await bootHost({
      externalPlugins: [
        {package: wc, grantedPermissions: []}
      ],
      search: '?plugins=all'
    });
    const runtime = host.getExternalRuntime();
    expect(runtime.inspect('org.example.word-count')?.active).toBe(true);
    const denied = await runtime.runCommand('org.example.word-count', 'wordCount', {selectionText: 'abc'});
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('E_PERMISSION_DENIED');
    expect(runtime.getPermissions('org.example.word-count')?.granted).toEqual([]);

    // A URL can disable an installed plugin but can never grant capabilities.
    const {host: disabledHost} = await bootHost({
      externalPlugins: [{package: examplePackage('word-count'), grantedPermissions: wc.manifest.permissions}],
      search: '?plugins=-org.example.word-count'
    });
    expect(disabledHost.getPluginInfo('org.example.word-count')?.enabled).toBe(false);
    expect(disabledHost.getExternalRuntime().inspect('org.example.word-count')?.active).toBe(false);
  });

  it('validates installs: duplicates, declared/forbidden grants, integrity, verifier hook, oversized source', async () => {
    const {host} = await bootHost();
    const runtime = host.getExternalRuntime();
    const wc = examplePackage('word-count');

    await expect(runtime.installPackage({manifest: {...wc.manifest, visibility: 'internal'}, source: wc.source})).rejects.toMatchObject({code: 'E_MANIFEST_TRUST_FIELD'});
    await expect(runtime.installPackage({manifest: {...wc.manifest, permissions: ['message.send']}, source: wc.source})).rejects.toMatchObject({code: 'E_PERMISSION_FORBIDDEN'});
    await expect(runtime.installPackage(wc, {grantedPermissions: ['storage.private']})).rejects.toMatchObject({code: 'E_PERMISSION_NOT_DECLARED'});
    await expect(runtime.installPackage(wc, {grantedPermissions: ['message.send']})).rejects.toMatchObject({code: 'E_PERMISSION_FORBIDDEN'});

    const adapter = await runtime.installPackage(wc, {grantedPermissions: wc.manifest.permissions});
    expect(adapter.isActive).toBe(true);
    await expect(runtime.installPackage(wc, {grantedPermissions: []})).rejects.toMatchObject({code: 'E_DUPLICATE_PLUGIN'});
  });

  it('runs verification hook, records static-index origin and rejects integrity mismatch', async () => {
    const verifiedRaw = examplePackage('word-count');
    const pkg = {
      ...verifiedRaw,
      origin: {kind: 'static-index', url: 'https://example.invalid/packages/word-count.zip'},
      signature: {algorithm: 'ed25519', value: 'signature-placeholder'}
    };
    const {host} = await bootHost({
      externalRuntime: {
        engineMode: 'inline',
        verifyPackage: async (input: any, context: any) => {
          expect(input.manifest.id).toBe('org.example.word-count');
          expect(context.packageHash).toMatch(/^[0-9a-f]{64}$/);
          return {ok: true, status: 'verified', verifier: 'test-verifier', reason: 'test signature'};
        },
        limits: {initTimeoutMs: 4000, invocationTimeoutMs: 300}
      }
    });
    const runtime = host.getExternalRuntime();
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    const record = adapter.getInstallRecord();
    expect(record.origin).toEqual({kind: 'static-index', url: 'https://example.invalid/packages/word-count.zip'});
    expect(record.verification).toEqual({status: 'verified', verifier: 'test-verifier', reason: 'test signature'});

    const mismatch = {...examplePackage('message-card'), integrity: {sha256: '0'.repeat(64)}};
    await expect(runtime.installPackage(mismatch, {grantedPermissions: mismatch.manifest.permissions})).rejects.toMatchObject({code: 'E_VERIFICATION_FAILED'});

    const {host: rejectedHost} = await bootHost({
      externalRuntime: {
        engineMode: 'inline',
        verifyPackage: () => ({ok: false, reason: 'unknown publisher key'}),
        limits: {initTimeoutMs: 4000, invocationTimeoutMs: 300}
      }
    });
    await expect(rejectedHost.getExternalRuntime().installPackage(examplePackage('word-count'), {grantedPermissions: []})).rejects.toMatchObject({code: 'E_VERIFICATION_FAILED'});

    const {host: smallHost} = await bootHost({
      externalRuntime: {
        engineMode: 'inline',
        limits: {initTimeoutMs: 4000, invocationTimeoutMs: 300, maxSourceBytes: 32}
      }
    });
    await expect(smallHost.getExternalRuntime().installPackage(examplePackage('word-count'), {grantedPermissions: []})).rejects.toMatchObject({code: 'E_MESSAGE_TOO_LARGE'});
  });

  it('exposes external runtime through the debug API and reports load failures without breaking the host', async () => {
    const {host} = await bootHost();
    const api = host.createDebugApi();
    expect(api.external).toBeTruthy();
    const wc = examplePackage('word-count');
    const adapter = await api.external.install(wc, {permissions: wc.manifest.permissions});
    expect(adapter.pluginId).toBe('org.example.word-count');
    expect(api.external.list()).toHaveLength(1);
    expect(api.external.commands('org.example.word-count')[0]).toMatchObject({id: 'wordCount', granted: true});
    const result = await api.external.runCommand('org.example.word-count', 'wordCount', {selectionText: 'debug'});
    expect(result.ok).toBe(true);
    expect((result.node as HTMLElement).textContent).toContain('字符 5');

    // A plugin whose top-level source throws fails to activate, but the host stays usable.
    const broken = makePlugin('org.test.broken', 'throw new Error("init boom");', probeManifest('org.test.broken'));
    const brokenAdapter = await host.getExternalRuntime().installPackage(broken, {grantedPermissions: PROBE_BASE_PERMISSIONS});
    expect(brokenAdapter.isActive).toBe(false);
    expect(host.getPluginInfo('org.test.broken')?.enabled).toBe(false);
    expect(host.getPluginInfo('org.test.broken')?.error).toContain('init boom');
    expect((await api.external.runCommand('org.example.word-count', 'wordCount', {selectionText: 'still'})).ok).toBe(true);
  });
});
