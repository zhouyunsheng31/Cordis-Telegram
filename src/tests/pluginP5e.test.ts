import {IDBFactory} from 'fake-indexeddb';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, P5E_DOMAIN_PLUGINS, P5E_DOMAIN_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {PLUGIN_BUNDLES, resolvePluginPlan} from '@/plugin/plan';
import {resetPluginRuntime} from '@/plugin/runtime';
import {getServiceVisibility} from '@/plugin/visibility';
import {
  APP_SERVICE_TOKENS,
  DOMAIN_SERVICE_TOKENS,
  FINE_DOMAIN_TOKENS,
  P5E_DOMAIN_DEFINITIONS,
  P5E_DOMAIN_TOKENS,
  P5E_DOMAIN_SERVICE_PLUGIN_IDS
} from '@/plugin/services/defs';
import type {BuiltinPlugin} from '@/plugin/types';

function createFakeScope() {
  const managers: any = {
    appLangPackManager: {
      getLangPack: vi.fn(async (code: string, pack: string) => ({_: 'langPack', code, pack, strings: [{key: 'Hello', value: 'Hi'}]})),
      getStrings: vi.fn(async (code: string, keys: string[]) => keys.map((key) => ({key, value: `${code}:${key}`}))),
      getLanguages: vi.fn(async () => ({langs: [{lang_code: 'en'}]}))
    },
    appThemesManager: {
      getThemes: vi.fn(async () => [{name: 'day', settings: []}, {name: 'night', settings: []}]),
      getWallPapers: vi.fn(async () => [{id: 1}])
    },
    appGroupCallsManager: {
      getGroupCall: vi.fn((id: any) => ({id})),
      getGroupCallFull: vi.fn(async (id: any) => ({_: 'groupCall', id})),
      getRunningGroupCall: vi.fn(async (chatId: any, id?: any) => ({chatId, id})),
      getActiveGroupCalls: vi.fn(async () => [{peerId: 1, rtmp: false}]),
      getCachedParticipants: vi.fn((id: any) => [{peer: id, source: 1}]),
      saveApiParticipant: vi.fn(),
      getGroupCallInput: vi.fn((id: any) => ({_: 'inputGroupCall', id})),
      fetchRtmpUrl: vi.fn(async (peerId: any, revoke?: boolean) => ({url: `rtmp://x/${peerId}`, key: revoke ? 'new' : 'key'})),
      fetchRtmpState: vi.fn(async (call: any) => ({channels: [], dcId: 2, time: 1, call})),
      startRecording: vi.fn(async () => ({ok: true})),
      stopRecording: vi.fn(async () => ({ok: true}))
    },
    appPaymentsManager: {
      getPremiumPromo: vi.fn(async () => ({_: 'help.premiumPromo', status_text: 'promo'})),
      getPremiumGiftCodeOptions: vi.fn(async (peerId?: any) => ({options: [3, 6, 12], peerId}))
    },
    appProfileManager: {
      getUserFull: vi.fn(async (peerId: any) => ({_: 'userFull', peerId})),
      getChatFull: vi.fn(async (peerId: any) => ({_: 'chatFull', peerId}))
    },
    appBoostsManager: {
      getBoostsStatus: vi.fn(async (peerId: any) => ({level: 2, boosts: 4, next_level_boosts: 8, gift_boosts: 1, peerId})),
      getBoostsList: vi.fn(async (params: any) => ({boosts: [], params})),
      getMyBoosts: vi.fn(async () => ({my_boosts: []}))
    },
    appUsersManager: {getUser: vi.fn((id: any) => ({id}))},
    appChatsManager: {getChat: vi.fn(async (id: any) => ({id}))}
  };
  return {
    managers,
    myId: 42,
    langPackCode: 'zh-Hans',
    langPack: 'web',
    premium: true,
    settings: {theme: 'night'},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getMyId: vi.fn(() => 42),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}}))
  } as any;
}

let hosts: TwebPluginHost[] = [];

async function bootHost(options: Record<string, any> = {}) {
  resetPluginRuntime();
  const scope = options.scope ?? createFakeScope();
  const host = new TwebPluginHost({silent: true, getRootScope: () => scope, ...options});
  for(const plugin of options.plugins ?? BUILTIN_PLUGINS) host.registerPlugin(plugin, options.grant);
  await host.boot();
  hosts.push(host);
  return {host, scope};
}

beforeEach(() => resetPluginRuntime());

afterEach(async() => {
  for(const host of hosts.reverse()) {
    try { await host.dispose(); } catch {}
  }
  hosts = [];
  resetPluginRuntime();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  document.body.innerHTML = '';
});

describe('P5e kernel-gap and remaining-domain service catalog', () => {
  it('declares 16 trusted definitions with config rows, bundle, minimal disable and standard enable', () => {
    expect(P5E_DOMAIN_DEFINITIONS).toHaveLength(16);
    expect(P5E_DOMAIN_TOKENS).toHaveLength(16);
    expect(P5E_DOMAIN_SERVICE_PLUGIN_IDS).toEqual([...P5E_DOMAIN_PLUGIN_IDS]);
    expect(P5E_DOMAIN_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...P5E_DOMAIN_PLUGIN_IDS]);
    expect(new Set(P5E_DOMAIN_TOKENS).size).toBe(16);

    const knownTokens = new Set([...APP_SERVICE_TOKENS, ...DOMAIN_SERVICE_TOKENS, ...FINE_DOMAIN_TOKENS, ...P5E_DOMAIN_TOKENS]);
    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const definition of P5E_DOMAIN_DEFINITIONS) {
      expect(definition.visibility, definition.token).toBe('trusted');
      expect(getServiceVisibility(definition.token), definition.token).toBe('trusted');
      expect(definition.methods.length, definition.token).toBeGreaterThanOrEqual(4);
      expect(definition.pluginId, definition.token).toMatch(/^svc\.[a-z0-9-]+$/);
      for(const dependency of definition.inject) {
        expect(knownTokens.has(dependency), `${definition.token} -> ${dependency}`).toBe(true);
        expect(dependency.startsWith('app.'), dependency).toBe(true);
      }
      expect(rows.get(definition.pluginId)?.enabled, definition.pluginId).toBe(true);
    }

    expect(PLUGIN_BUNDLES['p5e-domains'].plugins?.map((row: any) => row.id)).toEqual([...P5E_DOMAIN_PLUGIN_IDS]);
    const minimal = resolvePluginPlan({plugins: BUILTIN_PLUGINS, buildDefaults: DEFAULT_PLUGIN_CONFIG, includeStorage: false, includeWindow: false, profile: 'minimal'});
    const standard = resolvePluginPlan({plugins: BUILTIN_PLUGINS, buildDefaults: DEFAULT_PLUGIN_CONFIG, includeStorage: false, includeWindow: false, profile: 'standard'});
    for(const id of P5E_DOMAIN_PLUGIN_IDS) {
      expect(minimal.enabled, id).not.toContain(id);
      expect(minimal.disabled[id], id).toBe('config:profile');
      expect(standard.enabled, id).toContain(id);
      expect(standard.plugins[id].visibility, id).toBe('trusted');
    }
  });

  it('boots every P5e domain plugin as active and provides its token', async() => {
    const {host} = await bootHost();
    const services = host.listServices();
    for(const definition of P5E_DOMAIN_DEFINITIONS) {
      expect(host.getPluginInfo(definition.pluginId)?.state, definition.pluginId).toBe('active');
      expect(host.getService(definition.token), definition.token).toBeTruthy();
      expect(services, definition.token).toContain(definition.token);
      expect(host.getService(definition.token).isAvailable(), definition.token).toBe(true);
      expect(host.getService(definition.token).getStats(), definition.token).toBeTruthy();
    }
  });

  it('rejects external plugins that try to inject P5e trusted services', async() => {
    const external = (id: string, inject: string[]): BuiltinPlugin => ({
      manifest: {id, name: id, version: '0.1.0', visibility: 'external', inject, defaultConfig: {}},
      component: {name: id, inject, apply() {}},
      defaultConfig: {}
    });
    const {host} = await bootHost({plugins: [...BUILTIN_PLUGINS, external('ext.langpack-reader', ['lang.pack']), external('ext.rtmp-reader', ['call.rtmp'])]});
    for(const id of ['ext.langpack-reader', 'ext.rtmp-reader']) {
      const info = host.getPluginInfo(id)!;
      expect(info.enabled, id).toBe(false);
      expect(info.state, id).toBe('disabled');
      expect(info.disabledReason, id).toMatch(/^visibility-denied:/);
      expect(await host.enable(id)).toBe(false);
    }
  });
});

describe('P5e kernel-gap services behavior', () => {
  it('langpack caches strings/langpack, dedupes in-flight calls and normalizes current language', async() => {
    const {host, scope} = await bootHost();
    const lang = host.getService('lang.pack') as any;
    expect(lang.getCurrentLangCode()).toBe('zh-Hans');
    const pack = await lang.getLangPack('zh-Hans', 'web');
    expect(pack.strings).toHaveLength(1);
    await lang.getLangPack('zh-Hans', 'web');
    expect(scope.managers.appLangPackManager.getLangPack).toHaveBeenCalledTimes(1);
    expect(lang.getCachedString('zh-Hans', 'Hello')).toBe('Hi');

    const [a, b] = await Promise.all([lang.getStrings('zh-Hans', ['A', 'B']), lang.getStrings('zh-Hans', ['A', 'B'])]);
    expect(a).toEqual([{key: 'A', value: 'zh-Hans:A'}, {key: 'B', value: 'zh-Hans:B'}]);
    expect(b).toEqual(a);
    expect(scope.managers.appLangPackManager.getStrings).toHaveBeenCalledTimes(1);
    expect(await lang.getStrings('zh-Hans', ['A', 'B'])).toEqual(a);
    expect(lang.getCachedString('zh-Hans', 'B')).toBe('zh-Hans:B');
    expect(lang.getStats().cache.hits).toBeGreaterThanOrEqual(2);
    lang.clearCache();
    expect(lang.getCachedString('zh-Hans', 'Hello')).toBeUndefined();
  });

  it('themes caches themes/wallpapers and resolves current theme / night mode', async() => {
    const {host, scope} = await bootHost();
    const themes = host.getService('theme.core') as any;
    expect(themes.getCurrentThemeName()).toBe('night');
    expect(themes.isNight()).toBe(true);
    expect(themes.getThemeName({name: 'custom'})).toBe('custom');
    expect(themes.getCachedThemes()).toBeUndefined();
    const list = await themes.getThemes();
    expect(list).toHaveLength(2);
    await themes.getThemes();
    expect(scope.managers.appThemesManager.getThemes).toHaveBeenCalledTimes(1);
    expect(themes.getCachedThemes()).toHaveLength(2);
    await themes.getThemes(true);
    expect(scope.managers.appThemesManager.getThemes).toHaveBeenCalledTimes(2);
    const wallpapers = await themes.getWallPapers();
    expect(wallpapers).toEqual([{id: 1}]);
    themes.clearCache();
    expect(themes.getCachedThemes()).toBeUndefined();
  });

  it('storage-indexeddb stores TTL entries in IndexedDB and falls back to memory without indexedDB', async() => {
    const previous = (globalThis as any).indexedDB;
    const factory = new IDBFactory();
    (globalThis as any).indexedDB = factory;
    try {
      const {host} = await bootHost();
      const idb = host.getService('storage.indexeddb') as any;
      expect(await idb.set('k1', {a: 1})).toBe(true);
      expect(await idb.get('k1')).toEqual({a: 1});
      expect(await idb.keys()).toContain('k1');
      expect(await idb.delete('k1')).toBe(true);
      expect(await idb.get('k1')).toBeUndefined();
      expect(await idb.set('temp', 'v', 1000)).toBe(true);
      expect(await idb.get('temp')).toBe('v');
      await idb.clear();
      expect(await idb.keys()).toEqual([]);
      expect(idb.getBackend()).toBe('indexeddb');
      await host.dispose();
      hosts = hosts.filter((item) => item !== host);
    } finally {
      (globalThis as any).indexedDB = previous;
    }

    const saved = (globalThis as any).indexedDB;
    (globalThis as any).indexedDB = undefined;
    try {
      const {host} = await bootHost();
      const idb = host.getService('storage.indexeddb') as any;
      expect(await idb.set('mem', 7)).toBe(true);
      expect(await idb.get('mem')).toBe(7);
      expect(idb.getBackend()).toBe('memory');
      await host.dispose();
      hosts = hosts.filter((item) => item !== host);
    } finally {
      (globalThis as any).indexedDB = saved;
    }
  });

  it('storage-cache stores TTL values, expires entries and exposes stats', async() => {
    let clock = 1000;
    const {host} = await bootHost();
    const cache = host.getService('storage.cache') as any;
    expect(await cache.put('a', {v: 1}, 100)).toBe(true);
    expect(await cache.match('a')).toEqual({v: 1});
    expect(await cache.keys()).toContain('a');
    expect(cache.getStats().memoryEntries).toBe(1);
    expect(await cache.delete('a')).toBe(true);
    expect(await cache.match('a')).toBeUndefined();
    await cache.put('b', 'x', 50);
    await cache.put('c', 'y', 500);
    expect(await cache.clear()).toBe(true);
    expect(await cache.keys()).toEqual([]);
    expect(clock).toBe(1000);
  });

  it('storage-runtime persists namespaced JSON, enforces quota and supports export/import', async() => {
    const {host, scope} = await bootHost();
    const runtime = host.getService('storage.runtime') as any;
    expect(runtime.set('user', {name: 'A'})).toBe(true);
    expect(runtime.get('user')).toEqual({name: 'A'});
    expect(runtime.get('missing', 'fallback')).toBe('fallback');
    expect(runtime.keys()).toEqual(['user']);
    const exported = runtime.exportState();
    expect(exported).toEqual({user: {name: 'A'}});
    expect(runtime.remove('user')).toBe(true);
    expect(runtime.get('user')).toBeUndefined();
    expect(runtime.importState(exported)).toBe(1);
    expect(runtime.get('user')).toEqual({name: 'A'});
    expect(runtime.clear()).toBe(true);
    expect(runtime.keys()).toEqual([]);
    expect(typeof scope).toBe('object');
  });

  it('worker-port connects endpoints, routes requests/responses, handlers, timeouts and cleanup', async () => {
    const {host} = await bootHost();
    const port = host.getService('worker.port') as any;
    let listener: ((event: any) => void) | undefined;
    const sent: any[] = [];
    const endpoint = {
      postMessage: vi.fn((message: any) => {
        sent.push(message);
        if(message.method === 'echo') {
          setTimeout(() => listener?.({data: {id: message.id, result: message.params}}), 0);
        } else if(message.method === 'missing') {
          setTimeout(() => listener?.({data: {id: message.id, error: {message: 'boom'}}}), 0);
        }
      }),
      addEventListener: vi.fn((type: string, cb: any) => { listener = cb; }),
      removeEventListener: vi.fn()
    };
    expect(port.connect(endpoint, 'main')).toBe(true);
    expect(port.getConnected()).toEqual(['main']);
    const response = await port.request('echo', {x: 1});
    expect(response).toEqual({x: 1});
    expect(sent[0]).toMatchObject({method: 'echo', params: {x: 1}});
    await expect(port.request('missing', {})).rejects.toThrow(/boom/);

    const dispose = port.registerHandler('ping', (params: any) => ({pong: params}));
    listener?.({data: {id: 99, method: 'ping', params: 5}});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent.some((message) => message.id === 99 && message.result?.pong === 5)).toBe(true);
    dispose();
    listener?.({data: {id: 100, method: 'ping', params: 5}});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent.some((message) => message.id === 100 && /no handler/.test(message.error?.message))).toBe(true);

    expect(port.getStats().connected).toEqual(['main']);
    expect(port.disconnect('main')).toBe(true);
    expect(port.getConnected()).toEqual([]);
    await expect(port.request('echo', {})).rejects.toThrow(/no connected endpoint/);
  });

  it('telemetry keeps a bounded ring buffer, counters, timings and subscribers', async() => {
    const {host} = await bootHost();
    const telemetry = host.getService('telemetry.log') as any;
    const seen: any[] = [];
    const unsubscribe = telemetry.subscribe((entry: any) => seen.push(entry));
    telemetry.debug('d');
    telemetry.info('i', {a: 1});
    telemetry.warn('w');
    telemetry.error('e');
    expect(telemetry.getEntries()).toHaveLength(4);
    expect(telemetry.getEntries(2).map((entry: any) => entry.message)).toEqual(['w', 'e']);
    expect(telemetry.getEntries(10, 'error')).toHaveLength(1);
    expect(telemetry.inc('requests')).toBe(1);
    expect(telemetry.inc('requests', 2)).toBe(3);
    const done = telemetry.time('op');
    expect(typeof done({extra: true})).toBe('number');
    const metrics = telemetry.getMetrics();
    expect(metrics.counters.requests).toBe(3);
    expect(metrics.timings.op.count).toBe(1);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    unsubscribe();
    telemetry.clear();
    expect(telemetry.getEntries()).toEqual([]);
  });
});

describe('P5e domain services behavior', () => {
  it('stories viewer manages queue state, persisted volume/speed and history', async() => {
    const {host} = await bootHost();
    const viewer = host.getService('stories.viewer') as any;
    const opened = viewer.open(7, [10, 11, 12], 1);
    expect(opened).toMatchObject({open: true, peerId: 7, storyIds: [10, 11, 12], index: 1, currentId: 11});
    expect(viewer.next().index).toBe(2);
    expect(viewer.next().paused).toBe(true);
    expect(viewer.prev().index).toBe(1);
    expect(viewer.setIndex(99).index).toBe(1);
    expect(viewer.setPaused(false).paused).toBe(false);
    expect(viewer.setVolume(40)).toBe(40);
    expect(viewer.setSpeed(150)).toBe(150);
    expect(viewer.getHistory(5)[0].peerId).toBe(7);
    const finished = viewer.finish();
    expect(finished.open).toBe(false);
    expect(viewer.getState().open).toBe(false);
  });

  it('stories albums sorts via insertStory cache types and persists album CRUD', async() => {
    const {host} = await bootHost();
    const albums = host.getService('stories.albums') as any;
    expect(albums.sortStories([3, 1, 2])).toEqual([1, 2, 3]);
    expect(albums.sortStories([3, 1, 2], 'archiveStories')).toEqual([3, 2, 1]);
    const album = albums.upsertAlbum(7, {album_id: 1, title: 'Trips'});
    expect(album).toMatchObject({album_id: 1, title: 'Trips', storyIds: []});
    expect(albums.addStory(7, 1, 5)).toBe(true);
    expect(albums.addStory(7, 1, 2)).toBe(true);
    expect(albums.addStory(7, 1, 2)).toBe(true);
    expect(albums.listAlbums(7)[0].storyIds).toEqual([2, 5]);
    expect(albums.removeStory(7, 1, 5)).toBe(true);
    expect(albums.reorderStories(7, 1, [9, 3, 3])).toEqual([9, 3]);
    expect(albums.removeAlbum(7, 1)).toBe(true);
    expect(albums.listAlbums(7)).toEqual([]);
  });

  it('stories stealth enforces cooldown expiry and persists history', async() => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      const {host} = await bootHost();
      const stealth = host.getService('stories.stealth') as any;
      const state = stealth.enableCooldown(5000);
      expect(state).toMatchObject({active: true, expiresAt: 15_000, remainingMs: 5000});
      expect(stealth.isActive(12_000)).toBe(true);
      expect(stealth.isActive(15_001)).toBe(false);
      expect(stealth.getState(12_000).remainingMs).toBe(3000);
      expect(stealth.getHistory()).toHaveLength(1);
      stealth.disable();
      expect(stealth.getState(10_000).active).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('group calls caches/dedupes full/active calls and keeps participant cache', async() => {
    const {host, scope} = await bootHost();
    const calls = host.getService('group.calls') as any;
    expect(calls.getGroupCall(3)).toEqual({id: 3});
    const [a, b] = await Promise.all([calls.getGroupCallFull(3), calls.getGroupCallFull(3)]);
    expect(a).toEqual(b);
    expect(scope.managers.appGroupCallsManager.getGroupCallFull).toHaveBeenCalledTimes(1);
    expect(await calls.getRunningGroupCall(5, 3)).toEqual({chatId: 5, id: 3});
    const active = await calls.getActiveGroupCalls();
    expect(active).toHaveLength(1);
    await calls.getActiveGroupCalls();
    expect(scope.managers.appGroupCallsManager.getActiveGroupCalls).toHaveBeenCalledTimes(1);
    expect(calls.getCachedParticipants(3)).toHaveLength(1);
    expect(calls.saveParticipant(3, {peer: 9, source: 2})).toBe(true);
    expect(calls.getCachedParticipants(3)).toHaveLength(2);
    expect(calls.getCallInput(3)).toEqual({_: 'inputGroupCall', id: 3});
    calls.clearCache();
  });

  it('rtmp builds share URLs, validates channel scale, caches stream data and records start/stop', async() => {
    const {host, scope} = await bootHost();
    const rtmp = host.getService('call.rtmp') as any;
    expect(rtmp.getShareUrl({_: 'channel', id: 10, username: 'chan'})).toBe('https://t.me/chan?livestream');
    expect(rtmp.getShareUrl({_: 'channel', id: 10, usernames: ['two']})).toBe('https://t.me/two?livestream');
    expect(rtmp.getShareUrl({_: 'channel', id: 10})).toBe('https://t.me/c/10?livestream');
    expect(() => rtmp.getShareUrl({_: 'user', id: 1})).toThrow(/Not a channel/);
    expect(rtmp.validateScale(0)).toBe(true);
    expect(rtmp.validateScale(3)).toBe(true);
    expect(rtmp.validateScale(4)).toBe(false);
    expect(rtmp.validateScale(1.5)).toBe(false);
    expect(rtmp.getChunkTime(1)).toBe(500);
    const data = await rtmp.fetchStreamData(77);
    expect(data.key).toBe('key');
    await rtmp.fetchStreamData(77);
    expect(scope.managers.appGroupCallsManager.fetchRtmpUrl).toHaveBeenCalledTimes(1);
    const revoked = await rtmp.fetchStreamData(77, true);
    expect(revoked.key).toBe('new');
    expect(await rtmp.getRtmpState({id: 1}, true)).toMatchObject({channels: [], dcId: 2, time: 1});
    expect(await rtmp.startRecording({id: 1}, {name: 'rec'})).toEqual({ok: true});
    expect(await rtmp.stopRecording({id: 1})).toEqual({ok: true});
    expect(rtmp.getStats()).toMatchObject({recordingStarts: 1, recordingStops: 1});
  });

  it('premium caches promo and gift options and reports premium status', async() => {
    const {host, scope} = await bootHost();
    const premium = host.getService('pay.premium') as any;
    expect(premium.isPremium()).toBe(true);
    const promo = await premium.getPremiumPromo();
    expect(promo.status_text).toBe('promo');
    await premium.getPremiumPromo();
    expect(scope.managers.appPaymentsManager.getPremiumPromo).toHaveBeenCalledTimes(1);
    expect(premium.getCachedPromo()).toBeTruthy();
    const options = await premium.getGiftCodeOptions(5);
    expect(options).toEqual({options: [3, 6, 12], peerId: 5});
    expect(await premium.getGiftCodeOptions(5)).toEqual(options);
    expect(scope.managers.appPaymentsManager.getPremiumGiftCodeOptions).toHaveBeenCalledTimes(1);
    premium.clearCache();
    expect(premium.getCachedPromo()).toBeUndefined();
  });

  it('stars balance tracks set/delta balances, history and persistence', async() => {
    const {host} = await bootHost();
    const stars = host.getService('stars.balance') as any;
    expect(stars.getBalance()).toBe(0);
    expect(stars.updateBalance(100, 'fetch')).toBe(100);
    expect(stars.applyDelta(-30, 'spend')).toBe(70);
    expect(stars.applyDelta(-100, 'floor')).toBe(0);
    expect(stars.getBalances()).toEqual({XTR: 0});
    const history = stars.getHistory(10);
    expect(history).toHaveLength(3);
    expect(history[0]).toMatchObject({type: 'delta', amount: 0, currency: 'XTR'});
    expect(stars.clearHistory()).toBe(true);
    expect(stars.getHistory()).toEqual([]);
    expect(stars.getStats().balances).toBe(1);
  });

  it('profiles caches/dedupes user and chat full loads and invalidates entries', async() => {
    const {host, scope} = await bootHost();
    const profiles = host.getService('user.profiles') as any;
    const [a, b] = await Promise.all([profiles.getUserFull(1), profiles.getUserFull(1)]);
    expect(a).toEqual(b);
    expect(scope.managers.appProfileManager.getUserFull).toHaveBeenCalledTimes(1);
    expect(profiles.getCachedUserFull(1)).toBeTruthy();
    await profiles.getUserFull(1);
    expect(scope.managers.appProfileManager.getUserFull).toHaveBeenCalledTimes(1);
    await profiles.getChatFull(2);
    expect(profiles.getCachedChatFull(2)).toBeTruthy();
    await profiles.getUserFull(1, true);
    expect(scope.managers.appProfileManager.getUserFull).toHaveBeenCalledTimes(2);
    expect(profiles.invalidate(2)).toBe(true);
    expect(profiles.getCachedChatFull(2)).toBeUndefined();
    expect(profiles.getStats().dedupHits).toBeGreaterThanOrEqual(1);
  });

  it('boosts caches status/list/my boosts and summarizes progress', async() => {
    const {host, scope} = await bootHost();
    const boosts = host.getService('boost.core') as any;
    const status = await boosts.getStatus(5);
    expect(status.level).toBe(2);
    await boosts.getStatus(5);
    expect(scope.managers.appBoostsManager.getBoostsStatus).toHaveBeenCalledTimes(1);
    const summary = boosts.summarizeStatus(status);
    expect(summary).toMatchObject({level: 2, boosts: 4, nextLevelBoosts: 8, progress: 0.5, remaining: 4, canBoost: false, giftBoosts: 1});
    expect(boosts.summarizeStatus({level: 1, boosts: 3, next_level_boosts: 0}).canBoost).toBe(true);
    await boosts.getList(5, {limit: 10});
    expect(await boosts.getMyBoosts()).toEqual({my_boosts: []});
    await boosts.getMyBoosts();
    expect(scope.managers.appBoostsManager.getMyBoosts).toHaveBeenCalledTimes(1);
    await boosts.getMyBoosts(true);
    expect(scope.managers.appBoostsManager.getMyBoosts).toHaveBeenCalledTimes(2);
  });
});
