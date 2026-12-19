import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, DOMAIN_PLUGINS} from '@/plugin/plugins';
import {DOMAIN_PLUGIN_IDS} from '@/plugin/plugins/domains/ids';
import {DEFAULT_PLUGIN_CONFIG, applyUrlPluginFilter, isRowEnabled} from '@/plugin/config';
import {PLUGIN_BUNDLES, PLUGIN_PROFILES, resolvePluginPlan} from '@/plugin/plan';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {getServiceVisibility} from '@/plugin/visibility';
import {PluginVisibilityError} from '@/plugin/visibility';
import {
  APP_SERVICE_PLUGIN_IDS,
  APP_SERVICE_TOKENS,
  DOMAIN_SERVICE_DEFINITIONS,
  DOMAIN_SERVICE_PLUGIN_IDS,
  DOMAIN_SERVICE_TOKENS
} from '@/plugin/services/defs';
import type {BuiltinPlugin} from '@/plugin/types';
import {
  collectDomainStatus
} from '@/plugin/tweb/domainStatusBridge';
import {
  classifySearchQuery,
  normalizeSearchQuery
} from '@/plugin/domains/search';
import {parseContactQuery} from '@/plugin/domains/contacts';
import {LruTtlCache, formatDuration} from '@/plugin/domains/shared';
import {extractMediaRef} from '@/plugin/domains/media';

const EXPECTED_DOMAIN_TOKENS = [
  'media.cache',
  'sticker.sets',
  'search.global',
  'stories.core',
  'calls.core',
  'notify.core',
  'msg.drafts',
  'dialog.folders',
  'user.contacts'
];

const EXPECTED_DOMAIN_PLUGIN_IDS = [
  'svc.media',
  'svc.stickers',
  'svc.search',
  'svc.stories',
  'svc.calls',
  'svc.notifications',
  'svc.drafts',
  'svc.filters',
  'svc.contacts'
];

function createFakeScope() {
  const managers: any = {
    apiManager: {
      invokeApi: vi.fn(async (method: string, ...args: any[]) => ({method, args})),
      getTransportType: vi.fn(() => 'websocket')
    },
    apiFileManager: {
      downloadMedia: vi.fn(async (options: any) => ({downloaded: options.media?.id ?? options.fileName ?? 'media', size: options.size})),
      downloadMediaURL: vi.fn(async (url: any, options: any) => ({url, options})),
      download: vi.fn(async (options: any) => ({downloaded: options})),
      upload: vi.fn(async (options: any) => ({uploaded: options})),
      getDownload: vi.fn(() => undefined),
      getUpload: vi.fn(() => undefined),
      cancelDownload: vi.fn(() => true),
      isDownloading: vi.fn(() => false)
    },
    appDocsManager: {
      getDoc: vi.fn((id: any) => ({id, doc: true})),
      saveDoc: vi.fn(async (doc: any) => doc)
    },
    appStickersManager: {
      getStickerSet: vi.fn(async (input: any) => ({
        set: {
          _: 'stickerSet',
          id: input?.id ?? 1,
          access_hash: 1,
          title: 'Cats',
          pFlags: {},
          installed_date: 123
        },
        documents: []
      })),
      toggleStickerSet: vi.fn(async (set: any) => set),
      searchStickerSets: vi.fn(async (query: string) => [{
        set: {_: 'stickerSet', id: 2, access_hash: 2, title: 'Cat Pack', pFlags: {emojis: true}, installed_date: 1},
        cover: null,
        query
      }]),
      searchStickers: vi.fn(async () => [{_: 'document', id: 101}]),
      clearRecentStickers: vi.fn(async () => true),
      faveSticker: vi.fn(async () => true)
    },
    appEmojiManager: {
      prepareAndSearchEmojis: vi.fn(async ({q}: any) => {
        if(q === 'fallback' || q === 'none') return [];
        return [{emoji: '😺', keyword: q}];
      })
    },
    appMessagesManager: {
      getHistory: vi.fn(async (options: any) => {
        if(options.query === 'msgfail') throw new Error('messages down');
        return {
          count: 1,
          history: [{mid: 7, peerId: options.peerId ?? 42, text: options.query, searchType: options.searchType}]
        };
      })
    },
    appChatsManager: {
      getChat: vi.fn(async (id: any) => ({id})),
      getChats: vi.fn(async (ids: any[]) => ids.map((id) => ({id}))),
      getInputPeer: vi.fn((id: any) => ({id})),
      hasChat: vi.fn((id: any) => String(id).startsWith('-') || id === 202),
      isChannel: vi.fn(() => false),
      isMegagroup: vi.fn((id: any) => String(id).startsWith('-')),
      isForum: vi.fn(() => false),
      isBroadcast: vi.fn(() => false),
      joinChannel: vi.fn(async (id: any) => ({joined: id})),
      leaveChannel: vi.fn(async (id: any) => ({left: id})),
      editTitle: vi.fn(async (id: any, title: string) => ({id, title}))
    },
    appUsersManager: {
      getContacts: vi.fn(async (query: string) => {
        if(query === 'contactsfail') throw new Error('contacts down');
        if(query === 'empty') return [];
        return [101, 102];
      }),
      getUsers: vi.fn(async (ids: any[]) => ids.map((id) => ({id, first_name: 'U' + id}))),
      getUser: vi.fn(async (id: any) => ({id, first_name: 'U' + id})),
      getSelf: vi.fn(async () => ({id: 42, self: true})),
      searchContacts: vi.fn(async (query: string) => ({my_results: [101], results: [201], query})),
      resolveUsername: vi.fn(async (username: string) => ({id: 301, username, first_name: 'Alice'})),
      resolvePhone: vi.fn(async (phone: string) => ({id: 302, phone, first_name: 'Bob'})),
      getUserStatus: vi.fn(() => ({status: 'online'})),
      isBot: vi.fn((id: any) => id === 102),
      isContact: vi.fn((id: any) => id === 101),
      addContact: vi.fn(async (user: any) => ({added: user}))
    },
    appStoriesManager: {
      getPeerStories: vi.fn(async (peerId: any) => ({
        stories: [
          {_: 'storyItem', id: 1, pFlags: {public: true}},
          {_: 'storyItem', id: 2, pFlags: {contacts: true}}
        ],
        peerId
      })),
      getStoryLink: vi.fn(async (peerId: any, storyId: any) => `https://t.me/manager/${storyId}`),
      readStories: vi.fn(async (peerId: any, maxId: any) => ({read: maxId, peerId}))
    },
    appCallsManager: {
      requestCall: vi.fn(async (userId: any, protocol: any, g_a_hash: any, video: any) => ({
        id: 55,
        userId,
        protocol,
        g_a_hash,
        video
      })),
      acceptCall: vi.fn(async (callId: any, protocol: any, g_b: any, video: any) => ({
        id: callId,
        accepted: true,
        protocol,
        g_b,
        video
      })),
      discardCall: vi.fn(async (callId: any, duration: number, reason: any, video: any) => ({
        id: callId,
        duration,
        reason,
        video
      })),
      saveCall: vi.fn((call: any) => call)
    },
    appNotificationsManager: {
      routeNotification: vi.fn(async (peerId: any, payload: any, isInitialSync?: boolean) => ({
        routed: true,
        peerId,
        payload,
        isInitialSync
      })),
      isMuted: vi.fn((settings: any) => !!settings?.silent || (typeof settings?.mute_until === 'number' && settings.mute_until > Date.now() / 1000)),
      isPeerLocalMuted: vi.fn(async () => false),
      getNotifySettings: vi.fn(async () => ({_: 'peerNotifySettings', silent: false})),
      getNotifyPeerTypeSettings: vi.fn(async () => [])
    },
    appDraftsManager: {
      getDraft: vi.fn(() => undefined),
      syncDraft: vi.fn(async (args: any) => ({synced: args.peerId, message: args.localDraft?.message})),
      setDraft: vi.fn((...args: any[]) => ({set: args})),
      clearDraft: vi.fn(async () => true),
      clearAllDrafts: vi.fn(async () => true)
    },
    filtersStorage: {
      getDialogFilters: vi.fn(async () => [
        {_: 'dialogFilter', id: 0, localId: 0, title: {_: 'textWithEntities', text: 'All'}, pFlags: {exclude_archived: true}, include_peers: [], exclude_peers: [], pinned_peers: []},
        {_: 'dialogFilter', id: 1, localId: 1, title: {text: 'Archive'}, pFlags: {exclude_unarchived: true}, include_peers: [], exclude_peers: [], pinned_peers: []},
        {_: 'dialogFilter', id: 2, localId: 5, title: {text: 'Work'}, pFlags: {contacts: true}, include_peers: [], exclude_peers: [], pinned_peers: []},
        {_: 'dialogFilter', id: 3, localId: 2, title: {text: 'Groups'}, pFlags: {groups: true}, include_peers: [], exclude_peers: [], pinned_peers: []}
      ]),
      getFilters: vi.fn(() => ({})),
      getFilter: vi.fn((id: number) => ({id})),
      testDialogForFilterId: vi.fn((dialog: any, filterId: number) => filterId === 2 && dialog?.peerId === 101)
    },
    appStateManager: {
      getState: vi.fn(() => ({settings: {}, filtersArr: []})),
      setByKey: vi.fn(async (key: string, value: any) => ({key, value})),
      pushToState: vi.fn(async (key: string, value: any) => ({key, value})),
      updateLocalState: vi.fn(async (key: string, value: any) => ({key, value}))
    },
    appAccountManager: {
      getAccountTTL: vi.fn(async () => ({days: 30})),
      setAccountTTL: vi.fn(async (ttl: any) => ({ttl})),
      getAuthorizations: vi.fn(async () => []),
      resetAuthorization: vi.fn(async (h: any) => ({h}))
    }
  };
  const scope: any = {
    managers,
    getMyId: vi.fn(() => 42),
    getPremium: vi.fn(() => false),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}})),
    getConnectionStatusType: vi.fn(() => 'online'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEventSingle: vi.fn()
  };
  return scope;
}

let activeHost: TwebPluginHost | undefined;
let activeScope: any;

async function bootHost(options: Record<string, any> = {}) {
  const scope = options.scope ?? createFakeScope();
  activeScope = scope;
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope,
    ...options
  });
  for(const plugin of options.plugins ?? BUILTIN_PLUGINS) {
    host.registerPlugin(plugin, options.grant);
  }
  await host.boot();
  activeHost = host;
  return {host, scope};
}

beforeEach(() => {
  resetPluginRuntime();
});

afterEach(async () => {
  if(activeHost) {
    try {
      await activeHost.dispose();
    } catch {}
    activeHost = undefined;
  }
  resetPluginRuntime();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function deferred<T = any>() {
  let resolve!: (value: T) => void;
  let reject!: (error: any) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

async function waitFor(condition: () => boolean, timeout = 1500) {
  const started = Date.now();
  while(!condition()) {
    if(Date.now() - started > timeout) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('P3a domain service definitions and catalog', () => {
  it('declares nine trusted tokens, provider plugins, default rows and an acyclic graph', () => {
    expect(DOMAIN_SERVICE_TOKENS).toEqual(EXPECTED_DOMAIN_TOKENS);
    expect(DOMAIN_SERVICE_PLUGIN_IDS).toEqual(EXPECTED_DOMAIN_PLUGIN_IDS);
    expect(DOMAIN_PLUGIN_IDS).toEqual(EXPECTED_DOMAIN_PLUGIN_IDS);
    expect(DOMAIN_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual(EXPECTED_DOMAIN_PLUGIN_IDS);

    const allKnownTokens = new Set([...APP_SERVICE_TOKENS, ...DOMAIN_SERVICE_TOKENS]);
    const byToken = new Map<string, any>();
    for(const definition of DOMAIN_SERVICE_DEFINITIONS) {
      expect(definition.visibility).toBe('trusted');
      expect(getServiceVisibility(definition.token)).toBe('trusted');
      expect(definition.methods.length).toBeGreaterThanOrEqual(6);
      expect(definition.pluginId).toMatch(/^svc\.[a-z]+$/);
      byToken.set(definition.token, definition);
      for(const dep of definition.inject) {
        expect(allKnownTokens.has(dep)).toBe(true);
      }
    }

    // no cycles among all service definitions
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (token: string) => {
      if(visiting.has(token)) throw new Error(`cycle at ${token}`);
      if(visited.has(token)) return;
      visiting.add(token);
      for(const dep of byToken.get(token)?.inject ?? []) visit(dep);
      visiting.delete(token);
      visited.add(token);
    };
    for(const token of byToken.keys()) visit(token);

    const pluginsById = new Map(DOMAIN_PLUGINS.map((plugin) => [plugin.manifest.id, plugin]));
    const rowsById = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const definition of DOMAIN_SERVICE_DEFINITIONS) {
      const plugin = pluginsById.get(definition.pluginId)!;
      expect(plugin).toBeTruthy();
      expect(plugin.manifest.inject).toEqual(definition.inject);
      expect(plugin.manifest.provides).toEqual([definition.token]);
      expect(plugin.manifest.visibility).toBe('trusted');
      expect(plugin.manifest.tags).toEqual(expect.arrayContaining(['service', 'app-service', 'domain']));
      const row = rowsById.get(definition.pluginId);
      expect(row).toBeTruthy();
      expect(isRowEnabled(row!)).toBe(true);
    }
    expect(BUILTIN_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual(expect.arrayContaining(EXPECTED_DOMAIN_PLUGIN_IDS));
  });

  it('plans domain plugins in profiles and bundles without changing P1 minimal surface', () => {
    const base = {
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: ''
    };
    const standard = resolvePluginPlan({...base, profile: 'standard'});
    for(const id of EXPECTED_DOMAIN_PLUGIN_IDS) {
      expect(standard.enabled).toContain(id);
      expect(standard.plugins[id].visibility).toBe('trusted');
    }
    const minimal = resolvePluginPlan({...base, profile: 'minimal'});
    expect(minimal.enabled).toEqual(['app-bridge', ...APP_SERVICE_PLUGIN_IDS]);
    for(const id of EXPECTED_DOMAIN_PLUGIN_IDS) {
      expect(minimal.disabled[id]).toBe('config:profile');
    }
    const vanilla = resolvePluginPlan({...base, profile: 'vanilla'});
    expect(vanilla.enabled).toEqual(['app-bridge']);
    const withDomains = resolvePluginPlan({...base, profile: 'vanilla', bundles: ['domains']});
    expect(withDomains.enabled).toEqual(expect.arrayContaining([...EXPECTED_DOMAIN_PLUGIN_IDS]));
    expect(withDomains.plugins['svc.media'].enabledSource).toBe('bundles');
    expect(PLUGIN_BUNDLES.domains.plugins?.map((row: any) => row.id)).toEqual([...EXPECTED_DOMAIN_PLUGIN_IDS]);
    expect(PLUGIN_BUNDLES.media.plugins?.map((row: any) => row.id)).toEqual(['svc.files', 'svc.media']);
    expect(PLUGIN_PROFILES.minimal.plugins?.some((row: any) => row.id === 'svc.media' && row.enabled === false)).toBe(true);

    const excluded = applyUrlPluginFilter(DEFAULT_PLUGIN_CONFIG, '?plugins=-svc.media,-svc.search');
    const map = Object.fromEntries(excluded.map((row) => [row.id, isRowEnabled(row)]));
    expect(map['svc.media']).toBe(false);
    expect(map['svc.search']).toBe(false);
    expect(map['svc.contacts']).toBe(true);
  });

  it('boots all nine domains active, enforces visibility and supports alternate disable/enable', async () => {
    const {host} = await bootHost();
    for(const id of EXPECTED_DOMAIN_PLUGIN_IDS) {
      expect(host.getPluginInfo(id)?.state).toBe('active');
    }
    for(const token of EXPECTED_DOMAIN_TOKENS) {
      expect(host.getService(token)).toBeTruthy();
      expect(host.getServiceVisibility?.(token) ?? getServiceVisibility(token)).toBe('trusted');
    }

    const extPlugin: BuiltinPlugin = {
      manifest: {
        id: 'test.ext.media',
        name: 'External media consumer',
        version: '0.1.0',
        visibility: 'external',
        inject: ['media.cache'],
        order: 200
      },
      component: {name: 'test.ext.media', inject: ['media.cache'], apply() {}}
    };
    host.registerPlugin(extPlugin, 'external');
    const plan = resolvePluginPlan({
      plugins: host.list().map((item) => ({
        manifest: {id: item.id, visibility: item.declaredVisibility, inject: item.inject, provides: host.getPlan().plugins[item.id]?.provides}
      })),
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(plan).toBeTruthy();
    const ext = resolvePluginPlan({
      plugins: [extPlugin],
      buildDefaults: [{id: 'test.ext.media', enabled: true}],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(ext.disabled['test.ext.media']).toMatch(/visibility-denied/);

    const log: string[] = [];
    const consumer: BuiltinPlugin = {
      manifest: {
        id: 'test.trusted.media',
        name: 'Trusted media consumer',
        version: '0.1.0',
        visibility: 'trusted',
        inject: ['media.cache'],
        order: 200
      },
      component: {
        name: 'test.trusted.media',
        inject: ['media.cache'],
        apply(ctx: any) {
          log.push('active:' + !!ctx.get('media.cache'));
          ctx.effect(() => () => log.push('cleanup'));
        }
      }
    };
    host.registerPlugin(consumer);
    await host.enable('test.trusted.media');
    expect(log).toContain('active:true');

    await host.disable('svc.media');
    expect(host.getService('media.cache')).toBeUndefined();
    expect(host.getPluginInfo('test.trusted.media')?.state).toBe('pending');
    expect(log).toContain('cleanup');

    await host.enable('svc.media');
    expect(host.getService('media.cache')).toBeTruthy();
    expect(log).toContain('active:true');
    await host.reload('svc.media');
    expect(host.getPluginInfo('svc.media')?.state).toBe('active');
    await expect(host.enable('test.ext.media')).resolves.toBe(false);
    expect(host.getPluginInfo('test.ext.media')?.error).toBeTruthy();
  });
});

describe('P3a media domain', () => {
  it('plans document/photo/url downloads via tweb helpers and caches/dedupes real downloads', async () => {
    const {host, scope} = await bootHost();
    const media: any = host.getService('media.cache');

    const doc = {_: 'document', id: 11, access_hash: 1, file_reference: new Uint8Array(), dc_id: 2, size: 1234, mime_type: 'image/jpeg', file_name: 'a.jpg'};
    const docPlan = media.planDownload(doc);
    expect(docPlan.ok).toBe(true);
    expect(docPlan.key).toBe('doc:11');
    expect(docPlan.kind).toBe('document');
    expect(docPlan.options.location._).toBe('inputDocumentFileLocation');
    expect(docPlan.options.fileName).toBe('a.jpg');

    const photo = {_: 'photo', id: 22, access_hash: 2, file_reference: new Uint8Array(), dc_id: 3, sizes: [
      {_: 'photoSize', type: 'm', w: 100, h: 100, size: 50},
      {_: 'photoSize', type: 'x', w: 200, h: 200, size: 500}
    ]};
    const photoPlan = media.planDownload({_: 'messageMediaPhoto', photo});
    expect(photoPlan.ok).toBe(true);
    expect(photoPlan.key).toBe('photo:22');
    expect(photoPlan.options.size).toBe(500);
    expect(photoPlan.options.location.thumb_size).toBe('x');

    const urlPlan = media.planDownload('https://example.com/a.jpg');
    expect(urlPlan.ok).toBe(true);
    expect(urlPlan.kind).toBe('url');
    expect(urlPlan.options.url).toBe('https://example.com/a.jpg');
    expect(media.planDownload({foo: 1}).ok).toBe(false);

    const first = await media.download(doc);
    expect(first).toEqual({downloaded: 11, size: 1234});
    expect(scope.managers.apiFileManager.downloadMedia).toHaveBeenCalledTimes(1);
    const second = await media.download(doc);
    expect(second).toEqual(first);
    expect(scope.managers.apiFileManager.downloadMedia).toHaveBeenCalledTimes(1);
    expect(media.getCacheStats().hits).toBeGreaterThanOrEqual(1);
    expect(media.getCacheStats().downloads).toBe(1);
    expect(media.getRecent()[0].key).toBe('doc:11');

    await Promise.all([media.download(photo), media.download(photo)]);
    expect(scope.managers.apiFileManager.downloadMedia).toHaveBeenCalledTimes(2);

    await media.download(doc, {force: true});
    expect(scope.managers.apiFileManager.downloadMedia).toHaveBeenCalledTimes(3);

    await media.download('https://example.com/a.jpg');
    expect(scope.managers.apiFileManager.downloadMediaURL).toHaveBeenCalledTimes(1);

    media.invalidate(doc);
    expect(media.getCached('doc:11')).toBeUndefined();
    media.putCached('custom', {ok: true});
    expect(media.getCached('custom')).toEqual({ok: true});
    media.clearCache();
    expect(media.getCacheStats().size).toBe(0);

    // persisted recent list survives a plugin reload
    media.putCached(doc, {warm: true});
    await media.download(photo);
    await host.reload('svc.media');
    const reloaded: any = host.getService('media.cache');
    expect(reloaded.getRecent().some((entry: any) => entry.key === 'photo:22')).toBe(true);
  });

  it('enforces config limits, concurrency, size cap, error degradation and missing managers', async () => {
    const {host, scope} = await bootHost({
      config: [
        {id: 'svc.media', enabled: true, config: {maxCacheEntries: 2, cacheTtlMs: 1000, maxConcurrentDownloads: 1, maxFileSizeBytes: 1000}}
      ]
    });
    const media: any = host.getService('media.cache');
    const bigDoc = {_: 'document', id: 12, access_hash: 1, file_reference: new Uint8Array(), dc_id: 2, size: 5000, mime_type: 'image/png'};
    expect(media.planDownload(bigDoc)).toMatchObject({ok: false, reason: 'too-large'});
    await media.download(bigDoc);
    expect(scope.managers.apiFileManager.downloadMedia).not.toHaveBeenCalled();

    const cache = new LruTtlCache<string, number>(2, 50, () => 0);
    expect(cache.set('a', 1)).toBe(true);
    expect(cache.set('b', 2)).toBe(true);
    expect(cache.get('a')).toBe(1); // touch a
    expect(cache.set('c', 3)).toBe(true);
    expect(cache.peek('b')).toBeUndefined();
    expect(cache.stats().evictions).toBe(1);

    let now = 0;
    const ttl = new LruTtlCache<string, number>(2, 50, () => now);
    ttl.set('a', 1);
    expect(ttl.get('a')).toBe(1);
    now = 60;
    expect(ttl.get('a')).toBeUndefined();
    expect(ttl.stats().expired).toBe(1);

    // concurrency limiter queues a second download while the first is in flight
    const firstDeferred = deferred<any>();
    const secondDeferred = deferred<any>();
    let calls = 0;
    scope.managers.apiFileManager.downloadMedia.mockImplementation(async (options: any) => {
      calls++;
      if(calls === 1) return firstDeferred.promise;
      if(calls === 2) return secondDeferred.promise;
      return {downloaded: options.media?.id};
    });
    const p1 = media.download({_: 'document', id: 21, access_hash: 1, file_reference: new Uint8Array(), dc_id: 2, size: 10, mime_type: 'image/png'});
    const p2 = media.download({_: 'document', id: 22, access_hash: 1, file_reference: new Uint8Array(), dc_id: 2, size: 10, mime_type: 'image/png'});
    await Promise.resolve();
    expect(media.getCacheStats().activeDownloads).toBe(1);
    expect(media.getCacheStats().queuedDownloads).toBe(1);
    firstDeferred.resolve({ok: 'first'});
    await Promise.resolve();
    await Promise.resolve();
    secondDeferred.resolve({ok: 'second'});
    const results = await Promise.all([p1, p2]);
    expect(results).toEqual([{ok: 'first'}, {ok: 'second'}]);

    // errors are contained and counted
    scope.managers.apiFileManager.downloadMedia.mockRejectedValueOnce(new Error('network'));
    const failed = await media.download({_: 'document', id: 31, access_hash: 1, file_reference: new Uint8Array(), dc_id: 2, size: 10, mime_type: 'image/png', force: true});
    expect(failed).toBeUndefined();
    expect(media.getCacheStats().errors).toBeGreaterThanOrEqual(1);

    // config reload changes limits
    await host.setPluginConfig('svc.media', {maxCacheEntries: 1, maxConcurrentDownloads: 3});
    const updated: any = host.getService('media.cache');
    expect(updated.getCacheStats().maxEntries).toBe(1);
    expect(updated.getCacheStats().maxConcurrentDownloads).toBe(3);

    // missing rootScope degrades safely
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const {host: brokenHost} = await bootHost({scope: undefined, getRootScope: () => { throw new Error('no rootScope'); }});
      const broken: any = brokenHost.getService('media.cache');
      expect(broken.isAvailable()).toBe(false);
      await expect(broken.download({_: 'document', id: 1, access_hash: 1, file_reference: new Uint8Array(), dc_id: 2, size: 1, mime_type: 'image/png'})).resolves.toBeUndefined();
      expect(broken.getCacheStats().inFlight).toBe(0);
      await brokenHost.dispose();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('P3a stickers domain', () => {
  it('uses sticker helpers, caches sets, searches sets/stickers/emojis and falls back locally', async () => {
    const {host, scope} = await bootHost();
    const stickers: any = host.getService('sticker.sets');

    expect(stickers.getSetType({pFlags: {emojis: true}})).toBe('emojis');
    expect(stickers.getSetType({pFlags: {masks: true}})).toBe('masks');
    expect(stickers.getSetType({pFlags: {}})).toBe('stickers');
    expect(stickers.isSetAdded({installed_date: 10, pFlags: {}})).toBe(true);
    expect(stickers.isSetAdded({installed_date: 10, pFlags: {archived: true}})).toBe(false);
    expect(stickers.isSetAdded({pFlags: {}})).toBe(false);

    expect(stickers.getSetInput('@cats')).toEqual({_: 'inputStickerSetShortName', short_name: 'cats'});
    expect(stickers.getSetInput('EMOJI')).toEqual({_: 'inputStickerSetAnimatedEmoji'});
    expect(stickers.getSetInput({id: 7, access_hash: 8})).toEqual({_: 'inputStickerSetID', id: 7, access_hash: 8});

    expect(stickers.getStickeredMedia({_: 'messageMediaPhoto', photo: {id: 1, pFlags: {has_stickers: true}}})).toEqual({type: 'photo', id: 1});
    expect(stickers.getStickeredMedia({_: 'messageMediaDocument', document: {id: 2, attributes: [{_: 'documentAttributeHasStickers'}]}})).toEqual({type: 'document', id: 2});
    expect(stickers.getStickeredMedia({_: 'messageMediaPhoto', photo: {id: 3, pFlags: {}}})).toBeUndefined();

    const firstSet = await stickers.getSet('@cats');
    expect(firstSet.set.title).toBe('Cats');
    await stickers.getSet('@cats');
    expect(scope.managers.appStickersManager.getStickerSet).toHaveBeenCalledTimes(1);
    await stickers.toggleSet(firstSet.set);
    expect(scope.managers.appStickersManager.toggleStickerSet).toHaveBeenCalledTimes(1);
    await stickers.getSet('@cats');
    expect(scope.managers.appStickersManager.getStickerSet).toHaveBeenCalledTimes(2);

    const sets = await stickers.searchSets('cat');
    expect(sets.length).toBe(1);
    expect(sets[0].type).toBe('emojis');
    expect(sets[0].added).toBe(true);
    const localSets = await stickers.searchSets('Cats', {localOnly: true});
    expect(localSets.some((item: any) => item.title === 'Cats')).toBe(true);

    expect(await stickers.searchStickers('cat')).toEqual([{_: 'document', id: 101}]);
    const emojis = await stickers.searchEmojis('cat');
    expect(emojis[0]).toMatchObject({emoji: '😺', source: 'manager'});
    const fallback = await stickers.searchEmojis('fallback', {limit: 5});
    // manager returned [] -> local fallback (no keyword match for 'fallback', no non-ASCII chars)
    expect(Array.isArray(fallback)).toBe(true);
    // direct fallback path via local map when manager returns nothing
    const local = await stickers.searchEmojis('smile');
    expect(local[0].emoji).toBe('😺'); // manager returned result first
    scope.managers.appEmojiManager.prepareAndSearchEmojis.mockResolvedValueOnce([]);
    const smileFallback = await stickers.searchEmojis('smile');
    expect(smileFallback.some((entry: any) => entry.emoji === '😊' && entry.source === 'local')).toBe(true);

    const msg: any = {
      entities: [{_: 'messageEntityCustomEmoji', document_id: 9001}, {_: 'messageEntityBold'}],
      reactions: {results: [{reaction: {_: 'reactionCustomEmoji', document_id: 9002}}]},
      media: {todo: {title: {entities: [{_: 'messageEntityCustomEmoji', document_id: 9001}]}, list: []}}
    };
    expect(stickers.extractCustomEmojiIds(msg)).toEqual([9001, 9002]);
  });

  it('persists recent/favourites with caps and degrades when the manager is missing', async () => {
    const {host, scope} = await bootHost({
      config: [{id: 'svc.stickers', enabled: true, config: {maxRecent: 2, maxFavorites: 2}}]
    });
    const stickers: any = host.getService('sticker.sets');
    expect(stickers.recordRecent(101)).toBe(true);
    expect(stickers.recordRecent(102)).toBe(true);
    expect(stickers.recordRecent(103)).toBe(true);
    expect(stickers.getRecent().map((entry: any) => entry.id)).toEqual([103, 102]);
    expect(stickers.getRecent()[0].doc).toEqual({id: 103, doc: true});
    expect(await stickers.toggleFavorite(201)).toBe(true);
    expect(await stickers.toggleFavorite(202)).toBe(true);
    expect(await stickers.toggleFavorite(203)).toBe(true);
    expect(stickers.getFavorites().map((entry: any) => entry.id)).toEqual([203, 202]);
    expect(stickers.isFavorite(202)).toBe(true);
    expect(await stickers.toggleFavorite(202)).toBe(false);
    expect(stickers.isFavorite(202)).toBe(false);
    expect(scope.managers.appStickersManager.faveSticker).toHaveBeenCalled();

    // reload restores persisted state
    await host.reload('svc.stickers');
    const reloaded: any = host.getService('sticker.sets');
    expect(reloaded.getRecent().map((entry: any) => entry.id)).toEqual([103, 102]);
    expect(reloaded.getFavorites().map((entry: any) => entry.id)).toEqual([203]);

    await reloaded.clearRecent();
    expect(scope.managers.appStickersManager.clearRecentStickers).toHaveBeenCalledTimes(1);
    expect(reloaded.getRecent()).toEqual([]);

    const {host: noManagerHost, scope: noManagerScope} = await bootHost();
    delete noManagerScope.managers.appStickersManager;
    delete noManagerScope.managers.appEmojiManager;
    // new host boot after deleting managers (providers resolve lazily)
    await noManagerHost.dispose();
    const {host: emptyHost} = await bootHost({scope: noManagerScope});
    const empty: any = emptyHost.getService('sticker.sets');
    expect(empty.isAvailable()).toBe(false);
    expect(await empty.getSet('@cats')).toBeUndefined();
    expect(await empty.searchStickers('cat')).toEqual([]);
    const localOnly = await empty.searchEmojis('smile');
    expect(localOnly.some((entry: any) => entry.emoji === '😊' && entry.source === 'local')).toBe(true);
  });
});

describe('P3a search domain', () => {
  it('normalizes/classifies queries and resolves search type through tweb helper', async () => {
    expect(normalizeSearchQuery('  hello   world  ')).toBe('hello world');
    expect(classifySearchQuery('#cats')).toMatchObject({kind: 'hashtag', value: 'cats', scope: 'messages'});
    expect(classifySearchQuery('@Alice')).toMatchObject({kind: 'username', value: 'alice', scope: 'username'});
    expect(classifySearchQuery('t.me/Bob_1')).toMatchObject({kind: 'username', value: 'bob_1'});
    expect(classifySearchQuery('https://t.me/+abc')).toMatchObject({kind: 'invite', value: '+abc'});
    expect(classifySearchQuery('t.me/s/123')).toMatchObject({kind: 'story'});
    expect(classifySearchQuery('+1 555 123 4567')).toMatchObject({kind: 'phone', value: '+15551234567'});
    expect(classifySearchQuery('plain words')).toMatchObject({kind: 'text', value: 'plain words'});

    const {host} = await bootHost();
    const search: any = host.getService('search.global');
    expect(search.resolveSearchType({peerId: 1, inputFilter: {_: 'inputMessagesFilterPhoto'}})).toBe('cached');
    expect(search.resolveSearchType({peerId: 1, query: 'abc'})).toBe('uncached');
    expect(search.resolveSearchType({peerId: 1})).toBeUndefined();
  });

  it('fans out across scopes, caches results, degrades per scope and persists history', async () => {
    const {host, scope} = await bootHost();
    const search: any = host.getService('search.global');

    const result = await search.search('cats');
    expect(result.query).toBe('cats');
    expect(result.scopes).toEqual(['messages', 'contacts', 'username']);
    expect(result.counts).toEqual({messages: 1, contacts: 2, username: 1});
    expect(result.items.map((item: any) => item.scope)).toEqual(expect.arrayContaining(['messages', 'contacts', 'username']));
    expect(result.degraded).toBe(false);
    expect(scope.managers.appMessagesManager.getHistory).toHaveBeenCalledTimes(1);
    expect(scope.managers.appMessagesManager.getHistory.mock.calls[0][0]).toMatchObject({query: 'cats', searchType: 'uncached'});

    // cached second search does not hit managers again
    const cached = await search.search('cats');
    expect(cached.cached).toBe(true);
    expect(scope.managers.appMessagesManager.getHistory).toHaveBeenCalledTimes(1);

    // @username routes only to username scope
    const usernameResult = await search.search('@Alice');
    expect(usernameResult.scopes).toEqual(['username']);
    expect(usernameResult.items).toHaveLength(1);
    expect(usernameResult.items[0].raw.username).toBe('alice');

    // #hashtag routes only to messages
    const hashtagResult = await search.search('#cats');
    expect(hashtagResult.scopes).toEqual(['messages']);

    // partial failure: messages succeeds, contacts fails -> degraded, items preserved
    const partial = await search.search('contactsfail', {scopes: ['messages', 'contacts'], useCache: false});
    expect(partial.degraded).toBe(true);
    expect(partial.errors.contacts).toContain('contacts down');
    expect(partial.items.some((item: any) => item.scope === 'messages')).toBe(true);
    expect(partial.counts.messages).toBe(1);

    // total message failure still returns a degraded result
    const failed = await search.search('msgfail', {scopes: ['messages'], useCache: false});
    expect(failed.degraded).toBe(true);
    expect(failed.errors.messages).toContain('messages down');
    expect(failed.items).toEqual([]);

    // short/empty query returns nothing and does not record history
    expect((await search.search('')).items).toEqual([]);
    expect((await search.search('   ')).items).toEqual([]);

    expect(search.getHistory()[0]).toBe('msgfail');
    expect(search.getHistory()).toContain('cats');
    expect(search.clearHistory()).toBe(true);
    expect(search.getHistory()).toEqual([]);

    // invalidate clears cache entries
    await search.search('invalidate-me', {scopes: ['messages']});
    expect(search.invalidate('invalidate-me')).toBe(true);
    await search.search('invalidate-me', {scopes: ['messages']});
    expect(scope.managers.appMessagesManager.getHistory.mock.calls.filter((call: any) => call[0].query === 'invalidate-me').length).toBe(2);

    await host.setPluginConfig('svc.search', {maxHistory: 1, cacheResults: false, scopes: ['messages']});
    const configured: any = host.getService('search.global');
    await configured.search('one', {scopes: ['messages']});
    await configured.search('two', {scopes: ['messages']});
    expect(configured.getHistory()).toEqual(['two']);

    // reload restores persisted history (maxHistory=1)
    await host.reload('svc.search');
    const reloaded: any = host.getService('search.global');
    expect(reloaded.getHistory()).toEqual(['two']);
    expect(reloaded.getStats().maxResults).toBe(20);
  });
});

describe('P3a stories domain', () => {
  it('uses privacy/link/poll helpers, caches stories, tracks seen state and persists it', async () => {
    const {host, scope} = await bootHost();
    const stories: any = host.getService('stories.core');

    expect(stories.getPrivacyType({pFlags: {public: true}})).toBe('public');
    expect(stories.getPrivacyType({pFlags: {close_friends: true}})).toBe('close');
    expect(stories.getPrivacyType({pFlags: {contacts: true}})).toBe('contacts');
    expect(stories.getPrivacyType({pFlags: {selected_contacts: true}})).toBe('selected');
    expect(stories.getPrivacyType({privacy: [{_: 'privacyValueAllowAll'}]})).toBe('public');

    expect(stories.canPollPeer({_: 'user', pFlags: {}, status: {_: 'userStatusOnline'}})).toBe(true);
    expect(stories.canPollPeer({_: 'user', pFlags: {contact: true}, status: {_: 'userStatusOnline'}})).toBe(false);
    expect(stories.canPollPeer({_: 'channel', pFlags: {left: true}})).toBe(true);
    expect(stories.canPollPeer({_: 'channel', pFlags: {left: false}})).toBe(false);

    const publicStory = {_: 'storyItem', id: 1, pFlags: {public: true}};
    expect(stories.canCopyStoryLink(publicStory, {_: 'user', username: 'alice', pFlags: {}})).toBe(true);
    expect(stories.canCopyStoryLink(publicStory, {_: 'user', pFlags: {}})).toBe(false);
    expect(stories.canCopyStoryLink({_: 'storyItem', id: 1, pFlags: {}}, {_: 'user', username: 'alice', pFlags: {}})).toBe(false);

    const loaded = await stories.getStories(7);
    expect(loaded.stories).toHaveLength(2);
    expect(stories.getCachedStory(7, 1)).toEqual(expect.objectContaining({id: 1}));
    expect(stories.getUnreadIds(7)).toEqual([1, 2]);
    expect(stories.markSeen(7, 1)).toBe(true);
    expect(stories.isSeen(7, 1)).toBe(true);
    expect(stories.getUnreadIds(7)).toEqual([2]);

    const link = await stories.getStoryLink(7, 1);
    expect(link).toBe('https://t.me/manager/1');
    scope.managers.appStoriesManager.getStoryLink.mockRejectedValueOnce(new Error('link down'));
    const fallbackLink = await stories.getStoryLink(7, 9, {_: 'user', username: 'alice', pFlags: {}});
    expect(fallbackLink).toBe('https://t.me/alice/s/9');

    const read = await stories.readStories(7, 2);
    expect(read).toEqual({read: 2, peerId: 7});
    expect(stories.isSeen(7, 2)).toBe(true);
    expect(stories.getUnreadIds(7)).toEqual([]);

    // config: export nopublic link copyability; reload preserves seen registry
    expect(stories.getStats().seenCount).toBeGreaterThanOrEqual(2);
    await host.setPluginConfig('svc.stories', {storiesExportNoPublicLink: true, maxSeenPerPeer: 2});
    const configured: any = host.getService('stories.core');
    expect(configured.canCopyStoryLink(publicStory, {_: 'user', pFlags: {}})).toBe(true);
    expect(configured.getStats().maxSeenPerPeer).toBe(2);

    await host.reload('svc.stories');
    const reloaded: any = host.getService('stories.core');
    expect(reloaded.isSeen(7, 2)).toBe(true);
    expect(reloaded.clearSeen(7)).toBe(true);
    expect(reloaded.isSeen(7, 2)).toBe(false);
    expect(reloaded.clearSeen()).toBe(false);
  });
});

describe('P3a calls domain', () => {
  it('tracks calling/active/ended state, duration, recent history and preferences', async () => {
    const {host, scope} = await bootHost({config: [{id: 'svc.calls', enabled: true, config: {maxHistory: 2}}]});
    const calls: any = host.getService('calls.core');

    expect(calls.formatDuration(65000)).toBe('1:05');
    expect(calls.formatDuration(3661000)).toBe('1:01:01');
    expect(formatDuration(0)).toBe('0:00');

    const start = await calls.startCall({userId: 9, video: true, protocol: {_: 'p'}, g_a_hash: new Uint8Array([1])});
    expect(start).toMatchObject({ok: true, callId: 55, state: 'calling'});
    expect(scope.managers.appCallsManager.requestCall).toHaveBeenCalledTimes(1);
    expect(calls.getState().active).toMatchObject({callId: 55, state: 'calling', muted: true, speaker: false});
    expect((await calls.startCall({userId: 10})).reason).toBe('busy');

    const accepted = await calls.acceptCall({callId: 55, protocol: {_: 'p'}, g_b: new Uint8Array([2])});
    expect(accepted).toMatchObject({ok: true, callId: 55, state: 'active'});
    const startedAt = calls.getState().active.startedAt;
    expect(calls.getDurationMs(startedAt + 4200)).toBe(4200);

    calls.updateSettings({muted: false, speaker: true, muteOnJoin: false});
    expect(calls.getState().active).toMatchObject({muted: false, speaker: true});
    expect(calls.getState().settings.muteOnJoin).toBe(false);

    const hangup = await calls.hangUp({callId: 55});
    expect(hangup.ok).toBe(true);
    expect(hangup.ended).toBeTruthy();
    expect(scope.managers.appCallsManager.discardCall).toHaveBeenCalledTimes(1);
    expect(calls.getState().isActive).toBe(false);
    expect(calls.getRecentCalls()).toHaveLength(1);
    expect(calls.getRecentCalls()[0]).toMatchObject({callId: 55, userId: 9, video: true});

    // saveCall transitions create and end calls from manager updates
    await calls.saveCall({_: 'phoneCallRequested', id: 77, admin_id: 12, video: false});
    expect(calls.getState().active).toMatchObject({callId: 77, state: 'calling', direction: 'incoming'});
    await calls.saveCall({_: 'phoneCall', id: 77, admin_id: 12, video: false});
    expect(calls.getState().active.state).toBe('active');
    await calls.saveCall({_: 'phoneCallDiscarded', id: 77, reason: {_: 'phoneCallDiscardReasonMissed'}});
    expect(calls.getState().isActive).toBe(false);
    expect(calls.getRecentCalls()).toHaveLength(2);
    expect(calls.getRecentCalls()[0].reason).toBe('phoneCallDiscardReasonMissed');

    // maxHistory caps and persists across reload
    await calls.saveCall({_: 'phoneCallRequested', id: 88, admin_id: 13});
    await calls.hangUp({callId: 88});
    expect(calls.getRecentCalls()).toHaveLength(2);
    expect(calls.getRecentCalls()[0].callId).toBe(88);
    await host.reload('svc.calls');
    const reloaded: any = host.getService('calls.core');
    expect(reloaded.getRecentCalls()[0].callId).toBe(88);
    expect(reloaded.clearRecentCalls()).toBe(true);
    expect(reloaded.getRecentCalls()).toEqual([]);

    // manager missing: unavailable unless allowLocal, local tracking still works
    const {scope: noManagerScope} = await bootHost();
    delete noManagerScope.managers.appCallsManager;
    const {host: emptyHost} = await bootHost({scope: noManagerScope});
    const broken: any = emptyHost.getService('calls.core');
    expect(broken.isAvailable()).toBe(false);
    expect((await broken.startCall({userId: 1})).reason).toBe('unavailable');
    const localStart = await broken.startCall({userId: 1, allowLocal: true});
    expect(localStart.ok).toBe(true);
    const localEnd = await broken.hangUp({callId: localStart.callId});
    expect(localEnd.ok).toBe(true);
    expect(broken.getRecentCalls()).toHaveLength(1);
  });
});

describe('P3a notifications domain', () => {
  it('suppresses open chats/quiet hours/throttles, routes delivery and persists the decision log', async () => {
    const {host, scope} = await bootHost({
      config: [{
        id: 'svc.notifications',
        enabled: true,
        config: {
          quietHoursStart: 22,
          quietHoursEnd: 7,
          throttleMs: 5000,
          maxLog: 3,
          maxDedup: 2
        }
      }]
    });
    const notifications: any = host.getService('notify.core');

    const noon = new Date(2026, 0, 1, 12, 0, 0).getTime();
    const openChat: any = {accountNumber: 1, peerId: 10, threadId: undefined, idle: false};
    const notification = {accountNumber: 1, peerId: 10, mid: 1, kind: 'message', timestamp: noon};
    expect(notifications.evaluate(notification, {openChat})).toMatchObject({deliver: false, reason: 'open-chat'});
    expect(notifications.evaluate(notification, {openChat: {...openChat, idle: true}})).toMatchObject({deliver: true, reason: 'deliver'});
    expect(notifications.evaluate(notification, {openChat: {...openChat, accountNumber: 2}})).toMatchObject({deliver: true});
    expect(notifications.evaluate(notification, {openChat: {...openChat, peerId: 11}})).toMatchObject({deliver: true});

    expect(notifications.evaluate(notification, {muted: true})).toMatchObject({deliver: false, reason: 'muted', muted: true});
    expect(notifications.isMuted({_: 'peerNotifySettings', silent: true})).toBe(true);
    expect(notifications.isMuted({_: 'peerNotifySettings', silent: false})).toBe(false);

    const evening = new Date(2026, 0, 1, 23, 0, 0).getTime();
    expect(notifications.evaluate({...notification, timestamp: evening}, {now: evening})).toMatchObject({deliver: false, reason: 'quiet-hours'});
    expect(notifications.evaluate({...notification, timestamp: evening, mention: true}, {now: evening})).toMatchObject({deliver: true});
    expect(notifications.evaluate({...notification, timestamp: noon}, {now: noon})).toMatchObject({deliver: true});

    // delivery + throttle + record
    const nowTs = new Date(2026, 0, 1, 12, 0, 0).getTime();
    const first = await notifications.notify({...notification, timestamp: nowTs, payload: {text: 'hi'}}, {now: nowTs});
    expect(first).toMatchObject({deliver: true, routed: true});
    expect(scope.managers.appNotificationsManager.routeNotification).toHaveBeenCalledTimes(1);
    expect(scope.managers.appNotificationsManager.routeNotification.mock.calls[0][0]).toBe(10);

    const throttled = await notifications.notify({...notification, timestamp: nowTs + 1000}, {now: nowTs + 1000});
    expect(throttled).toMatchObject({deliver: false, reason: 'throttled', routed: false});
    expect(scope.managers.appNotificationsManager.routeNotification).toHaveBeenCalledTimes(1);
    const later = await notifications.notify({...notification, timestamp: nowTs + 6000}, {now: nowTs + 6000});
    expect(later.deliver).toBe(true);

    // suppressed notifications never route
    const suppressed = await notifications.notify({...notification, mid: 2, timestamp: noon}, {openChat, now: noon});
    expect(suppressed).toMatchObject({deliver: false, reason: 'open-chat', routed: false});
    expect(scope.managers.appNotificationsManager.routeNotification).toHaveBeenCalledTimes(2);

    notifications.resetDedupe();
    const again = await notifications.notify({...notification, timestamp: nowTs}, {now: nowTs});
    expect(again.deliver).toBe(true);

    // config runtime overrides
    notifications.updateSettings({sound: false, desktop: false, badge: false, soundName: 'chime'});
    const silentDecision = notifications.evaluate({...notification, mid: 3, timestamp: nowTs}, {now: nowTs});
    expect(silentDecision).toMatchObject({deliver: true, sound: false, desktop: false, badge: false, soundName: 'chime'});

    // log capped at maxLog and persisted across reload
    expect(notifications.getLog()).toHaveLength(3);
    expect(notifications.getStats().delivered).toBeGreaterThanOrEqual(3);
    expect(notifications.getStats().throttled).toBeGreaterThanOrEqual(1);
    await host.reload('svc.notifications');
    const reloaded: any = host.getService('notify.core');
    expect(reloaded.getLog()).toHaveLength(3);
    expect(reloaded.clearLog()).toBe(true);
    expect(reloaded.getLog()).toEqual([]);

    // manager missing -> routed false but decision still recorded
    const {scope: emptyScope} = await bootHost();
    delete emptyScope.managers.appNotificationsManager;
    const {host: emptyHost} = await bootHost({scope: emptyScope});
    const noManager: any = emptyHost.getService('notify.core');
    expect(noManager.isAvailable()).toBe(false);
    const unrouted = await noManager.notify({accountNumber: 1, peerId: 5, mid: 77, timestamp: noon}, {now: noon});
    expect(unrouted).toMatchObject({deliver: true, routed: false, error: 'manager-unavailable'});
  });
});

describe('P3a drafts domain', () => {
  it('caches drafts, skips equal edits, clamps length, flushes to manager and persists', async () => {
    const {host, scope} = await bootHost({
      config: [{id: 'svc.drafts', enabled: true, config: {autoSave: false, maxTextLength: 10, maxDrafts: 2}}]
    });
    const drafts: any = host.getService('msg.drafts');

    expect(drafts.setDraft(5, 0, 'hello')).toMatchObject({ok: true, changed: true, scheduled: false});
    expect(drafts.getDraft(5, 0).message).toBe('hello');
    const same = drafts.setDraft(5, 0, {_: 'draftMessage', message: 'hello', entities: [], date: 999});
    expect(same).toMatchObject({ok: true, changed: false});
    expect(drafts.listDrafts()).toHaveLength(1);
    expect(drafts.getStats().dirtyCount).toBe(1);

    const flush = await drafts.flush(5, 0);
    expect(flush).toMatchObject({ok: true, flushed: true});
    expect(scope.managers.appDraftsManager.syncDraft).toHaveBeenCalledTimes(1);
    expect(scope.managers.appDraftsManager.syncDraft.mock.calls[0][0]).toMatchObject({
      peerId: 5,
      threadId: undefined,
      saveOnServer: false
    });
    expect(drafts.getStats().dirtyCount).toBe(0);

    const clamped = drafts.setDraft(6, 0, '0123456789abcdef');
    expect(clamped.draft.message).toBe('0123456789');
    expect(drafts.setDraft(7, 0, 'third').changed).toBe(true);
    expect(drafts.listDrafts()).toHaveLength(2); // maxDrafts=2; peer 5 evicted

    const clearResult = drafts.clearDraft(6, 0);
    expect(clearResult.changed).toBe(true);
    const cleared = await drafts.flush(6, 0);
    expect(cleared.flushed).toBe(true);
    expect(drafts.getDraft(6, 0)).toBeUndefined();
    expect(drafts.listDrafts().some((item: any) => item.peerId === 6)).toBe(false);

    // flush errors keep dirty and count errors
    scope.managers.appDraftsManager.syncDraft.mockRejectedValueOnce(new Error('draft fail'));
    drafts.setDraft(8, 0, 'oops');
    const failed = await drafts.flush(8, 0);
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('draft fail');
    expect(drafts.getStats().errors).toBeGreaterThanOrEqual(1);

    // persisted draft restored after reload
    drafts.setDraft(9, 0, 'persisted');
    await host.reload('svc.drafts');
    const reloaded: any = host.getService('msg.drafts');
    expect(reloaded.getDraft(9, 0).message).toBe('persisted');

    // missing manager: local-only degradation
    const {scope: emptyScope} = await bootHost();
    delete emptyScope.managers.appDraftsManager;
    const {host: emptyHost} = await bootHost({scope: emptyScope, config: [{id: 'svc.drafts', enabled: true, config: {autoSave: false}}]});
    const local: any = emptyHost.getService('msg.drafts');
    expect(local.isAvailable()).toBe(false);
    local.setDraft(3, 0, 'local only');
    const localFlush = await local.flush(3, 0);
    expect(localFlush).toMatchObject({ok: true, flushed: false, reason: 'manager-unavailable', local: true});
    expect(local.getDraft(3, 0).message).toBe('local only');
    await emptyHost.dispose();

    const {host: clearHost, scope: clearScope} = await bootHost({config: [{id: 'svc.drafts', enabled: true, config: {autoSave: false}}]});
    const clearer: any = clearHost.getService('msg.drafts');
    await clearer.clearAll();
    expect(clearScope.managers.appDraftsManager.clearAllDrafts).toHaveBeenCalledTimes(1);
  });

  it('debounces auto-save through timers and cleans up on dispose', async () => {
    vi.useFakeTimers();
    const {host, scope} = await bootHost({
      config: [{id: 'svc.drafts', enabled: true, config: {autoSave: true, autoSaveDelayMs: 200}}]
    });
    const drafts: any = host.getService('msg.drafts');
    drafts.setDraft(11, 0, 'auto');
    expect(drafts.getStats().timerCount).toBe(1);
    expect(scope.managers.appDraftsManager.syncDraft).not.toHaveBeenCalled();
    drafts.setDraft(11, 0, 'auto!');
    expect(drafts.getStats().timerCount).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(scope.managers.appDraftsManager.syncDraft).toHaveBeenCalledTimes(1);
    expect(scope.managers.appDraftsManager.syncDraft.mock.calls[0][0].localDraft.message).toBe('auto!');
    expect(drafts.getStats().timerCount).toBe(0);

    drafts.setDraft(12, 0, 'pending');
    expect(drafts.getStats().timerCount).toBe(1);
    await host.dispose();
    activeHost = undefined;
    expect(drafts.getStats().timerCount).toBe(0);
  });
});

describe('P3a folders/filters domain', () => {
  it('orders folders with tweb helper, resolves archive/pin type and matches dialogs', async () => {
    const {host, scope} = await bootHost();
    const folders: any = host.getService('dialog.folders');

    const list = await folders.getFolders();
    expect(list.map((folder: any) => folder.id)).toEqual([0, 3, 2]); // archive filtered, sorted by localId
    expect(list.find((folder: any) => folder.id === 2).title).toBe('Work');
    const all = await folders.getFolders({includeArchive: true, force: true});
    expect(all.map((folder: any) => folder.id)).toEqual([0, 1, 3, 2]);

    expect(folders.getPinLimitType(1)).toBe('folderPin');
    expect(folders.getPinLimitType(2)).toBe('pin');
    expect(folders.isArchived({folder_id: 1})).toBe(true);
    expect(folders.isArchived({folder_id: 0})).toBe(false);
    expect(folders.getFolderTabOrder([{id: 1, localId: 1}, {id: 5, localId: 5}, {id: 3, localId: 3}]).map((f: any) => f.id)).toEqual([3, 5]);

    expect(folders.matchesDialog({peerId: 101, folder_id: 0}, 2)).toBe(true);
    expect(folders.matchesDialog({peerId: 999, folder_id: 0}, 2)).toBe(false);
    expect(scope.managers.filtersStorage.testDialogForFilterId).toHaveBeenCalled();

    expect(await folders.resolveFolderForDialog({peerId: 500, folder_id: 1})).toMatchObject({folderId: 1, archived: true, matchedBy: 'archive'});
    expect(await folders.resolveFolderForDialog({peerId: 101, folder_id: 0})).toMatchObject({folderId: 2, matchedBy: 'filter'});
    expect(await folders.resolveFolderForDialog({peerId: 999, folder_id: 0})).toMatchObject({folderId: 0, matchedBy: 'default'});
    expect(folders.getDefaultFolder()).toMatchObject({id: 0, isDefault: true});
    await expect(folders.getFolder(2)).resolves.toMatchObject({id: 2, title: 'Work'});
    expect(folders.invalidate()).toBe(true);
    expect(folders.getStats().loads).toBeGreaterThanOrEqual(1);
    expect(folders.getStats().source).toBe('manager');

    // persisted cache is used when manager and state are gone
    const cached = JSON.parse(localStorage.getItem('tweb.domain.folders.cache')!);
    expect(Array.isArray(cached)).toBe(true);
    expect(cached.some((item: any) => item.title === 'Work')).toBe(true);

    const {scope: offlineScope} = await bootHost();
    delete offlineScope.managers.filtersStorage;
    offlineScope.managers.appStateManager.getState = vi.fn(() => ({}));
    const {host: offlineHost} = await bootHost({scope: offlineScope});
    const offline: any = offlineHost.getService('dialog.folders');
    const offlineFolders = await offline.getFolders();
    expect(offlineFolders.some((folder: any) => folder.title === 'Work')).toBe(true);
    expect(offline.getStats().source).toBe('storage');
    expect(offline.getStats().stale).toBe(true);
  });

  it('falls back to local dialog matching and state filters when filtersStorage is absent', async () => {
    const {scope} = await bootHost();
    delete scope.managers.filtersStorage;
    scope.managers.appStateManager.getState = vi.fn(() => ({
      filtersArr: [
        {_: 'dialogFilter', id: 0, localId: 0, title: {text: 'All'}, pFlags: {}, include_peers: [], exclude_peers: [101], pinned_peers: []},
        {_: 'dialogFilter', id: 1, localId: 1, title: {text: 'Archive'}, pFlags: {}, include_peers: [], exclude_peers: [], pinned_peers: []},
        {_: 'dialogFilter', id: 4, localId: 4, title: {text: 'Groups'}, pFlags: {groups: true}, include_peers: [], exclude_peers: [], pinned_peers: []},
        {_: 'dialogFilter', id: 5, localId: 5, title: {text: 'Work'}, pFlags: {contacts: true}, include_peers: [], exclude_peers: [], pinned_peers: []}
      ]
    }));
    const {host} = await bootHost({scope});
    const folders: any = host.getService('dialog.folders');
    const list = await folders.getFolders();
    expect(folders.getStats().source).toBe('state');
    expect(list.map((folder: any) => folder.id)).toEqual([0, 4, 5]);
    expect(folders.matchesDialog({peerId: 101, folder_id: 0}, 0)).toBe(false); // excludePeerIds
    expect(folders.matchesDialog({peerId: 202, folder_id: 0}, 4)).toBe(true); // chat + groups flag
    expect(folders.matchesDialog({peerId: 101, folder_id: 0}, 5)).toBe(true); // contact
    expect(folders.matchesDialog({peerId: 102, folder_id: 0}, 5)).toBe(false); // bot, not contact
  });
});

describe('P3a contacts domain', () => {
  it('parses identifiers, resolves with cache/recent persistence and searches contacts', async () => {
    expect(parseContactQuery('@Alice')).toMatchObject({kind: 'username', username: 'alice'});
    expect(parseContactQuery('t.me/Bob_1')).toMatchObject({kind: 'username', username: 'bob_1'});
    expect(parseContactQuery('https://t.me/+abc')).toMatchObject({kind: 'invite'});
    expect(parseContactQuery('+1 (555) 123-4567')).toMatchObject({kind: 'phone', phone: '+15551234567'});
    expect(parseContactQuery('some name')).toMatchObject({kind: 'text'});

    const {host, scope} = await bootHost({
      config: [{id: 'svc.contacts', enabled: true, config: {recentLimit: 2, maxResults: 5}}]
    });
    const contacts: any = host.getService('user.contacts');

    const resolved = await contacts.resolve('@Alice');
    expect(resolved).toMatchObject({id: 301, username: 'alice'});
    expect(scope.managers.appUsersManager.resolveUsername).toHaveBeenCalledWith('alice');
    const cached = await contacts.resolve('@Alice');
    expect(cached.id).toBe(301);
    expect(scope.managers.appUsersManager.resolveUsername).toHaveBeenCalledTimes(1);
    expect(await contacts.resolve('plain words')).toBeUndefined();

    const byPhone = await contacts.resolve('+15551234567');
    expect(byPhone).toMatchObject({id: 302});
    expect(scope.managers.appUsersManager.resolvePhone).toHaveBeenCalled();
    await contacts.resolve('@Bob');
    expect(contacts.getRecent().map((entry: any) => entry.identifier)).toEqual([expect.stringMatching(/bob/), '+15551234567']);

    const searched = await contacts.searchContacts('team');
    expect(searched).toMatchObject({count: 2, degraded: false});
    expect(searched.ids).toEqual([101, 102]);
    expect(searched.users.map((u: any) => u.id)).toEqual([101, 102]);
    expect(scope.managers.appUsersManager.getContacts).toHaveBeenCalledWith('team', false, 'name');

    const failed = await contacts.searchContacts('contactsfail');
    expect(failed.degraded).toBe(true);
    expect(failed.error).toContain('contacts down');

    expect(await contacts.getContact(701)).toMatchObject({id: 701});
    expect(await contacts.getContact(701)).toMatchObject({id: 701});
    expect(scope.managers.appUsersManager.getUser).toHaveBeenCalledTimes(1);
    expect(contacts.isContact(101)).toBe(true);
    expect(contacts.isContact(999)).toBe(false);
    expect(await contacts.addContact({id: 801})).toEqual({added: {id: 801}});

    await host.reload('svc.contacts');
    const reloaded: any = host.getService('user.contacts');
    expect(reloaded.getRecent().length).toBe(2);
    expect(reloaded.clearRecent()).toBe(true);
    expect(reloaded.getRecent()).toEqual([]);
    expect(reloaded.getStats().recentLimit).toBe(2);

    // missing manager degrades
    const {scope: emptyScope} = await bootHost();
    delete emptyScope.managers.appUsersManager;
    const {host: emptyHost} = await bootHost({scope: emptyScope});
    const broken: any = emptyHost.getService('user.contacts');
    expect(broken.isAvailable()).toBe(false);
    expect(await broken.resolve('@Alice')).toBeUndefined();
    expect((await broken.searchContacts('team')).degraded).toBe(true);
  });
});

describe('P3a UI slot linkage and degradation', () => {
  it('contributes a settings.page domains row and reports active/disabled domain status', async () => {
    const {host} = await bootHost();
    setActivePluginHost(host);
    const contributions = host.getUISlots().listContributions('settings.page');
    const domainsContribution = contributions.find((item: any) => item.pluginId === 'ui.settings.domains');
    expect(domainsContribution).toBeTruthy();
    expect(domainsContribution.key).toBe('domains');
    const rawContribution = host.getUISlots().listRawContributions('settings.page')
    .find((item: any) => item.pluginId === 'ui.settings.domains');
    expect(rawContribution?.schema).toEqual({type: 'host', component: 'settingsRow', props: {row: 'domains'}});

    let status = collectDomainStatus(host);
    expect(status.kernelActive).toBe(true);
    expect(status.total).toBe(9);
    expect(status.activeCount).toBe(9);
    expect(status.disabledCount).toBe(0);
    expect(status.summary).toBe('9/9 active');
    expect(status.entries.every((entry) => entry.active && entry.summary)).toBe(true);

    await host.disable('svc.media');
    await host.disable('svc.drafts');
    status = collectDomainStatus(host);
    expect(status.activeCount).toBe(7);
    expect(status.disabledCount).toBe(2);
    expect(status.disabled).toEqual(expect.arrayContaining(['svc.media', 'svc.drafts']));
    expect(status.summary).toBe('7/9 active · 2 disabled');
    expect(status.details).toContain('svc.media');
    expect(status.entries.find((entry) => entry.pluginId === 'svc.media')?.active).toBe(false);

    const offline = collectDomainStatus({} as any);
    expect(offline.kernelActive).toBe(false);
    expect(offline.summary).toBe('disabled (9 fallback)');
  });

  it('cascades pending state through core service dependencies and degrades on throwing rootScope', async () => {
    const {host} = await bootHost();
    await host.disable('svc.files');
    expect(host.getPluginInfo('svc.media')?.state).toBe('pending');
    expect(host.getPluginInfo('svc.media')?.missing).toEqual(expect.arrayContaining(['app.files']));
    expect(host.getService('media.cache')).toBeUndefined();
    expect(host.getPluginInfo('svc.stickers')?.state).toBe('active');
    await host.enable('svc.files');
    await waitFor(() => host.getPluginInfo('svc.media')?.state === 'active');
    expect(host.getService('media.cache')).toBeTruthy();

    await host.disable('svc.messages');
    expect(host.getPluginInfo('svc.search')?.state).toBe('pending');
    expect(host.getPluginInfo('svc.drafts')?.state).toBe('pending');
    expect(host.getPluginInfo('svc.notifications')?.state).toBe('active');
    await host.enable('svc.messages');
    await waitFor(() => host.getPluginInfo('svc.search')?.state === 'active' && host.getPluginInfo('svc.drafts')?.state === 'active');

    await host.disable('svc.storage');
    for(const id of EXPECTED_DOMAIN_PLUGIN_IDS) {
      expect(host.getPluginInfo(id)?.state).toBe('pending');
    }
    await host.enable('svc.storage');
    await waitFor(() => EXPECTED_DOMAIN_PLUGIN_IDS.every((id) => host.getPluginInfo(id)?.state === 'active'));

    // config tree disable at boot: disabled domain has no token, UI row still reports degradation
    const {host: disabledHost} = await bootHost({
      config: [
        {id: 'svc.media', enabled: false},
        {id: 'svc.search', enabled: false}
      ]
    });
    expect(disabledHost.getPluginInfo('svc.media')?.state).toBe('disabled');
    expect(disabledHost.getService('media.cache')).toBeUndefined();
    expect(disabledHost.getService('search.global')).toBeUndefined();
    expect(disabledHost.getService('msg.drafts')).toBeTruthy();
    expect(collectDomainStatus(disabledHost).summary).toBe('7/9 active · 2 disabled');

    // throwing/missing rootScope: plugin boots active and every service call degrades safely
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const {host: brokenHost} = await bootHost({
        scope: undefined,
        getRootScope: () => {
          throw new Error('rootScope not ready');
        }
      });
      for(const id of EXPECTED_DOMAIN_PLUGIN_IDS) {
        expect(brokenHost.getPluginInfo(id)?.state).toBe('active');
      }
      const media: any = brokenHost.getService('media.cache');
      expect(media.isAvailable()).toBe(false);
      expect(media.planDownload({_: 'document', id: 1, access_hash: 1, file_reference: new Uint8Array(), dc_id: 1, size: 10, mime_type: 'image/png'}).ok).toBe(true);
      await expect(media.download({_: 'document', id: 1, access_hash: 1, file_reference: new Uint8Array(), dc_id: 1, size: 10, mime_type: 'image/png'})).resolves.toBeUndefined();
      const stickers: any = brokenHost.getService('sticker.sets');
      expect(stickers.isAvailable()).toBe(false);
      expect((await stickers.searchEmojis('smile')).some((entry: any) => entry.source === 'local')).toBe(true);
      const search: any = brokenHost.getService('search.global');
      expect(search.isAvailable()).toBe(false);
      const degraded = await search.search('hello', {scopes: ['messages']});
      expect(degraded.degraded).toBe(true);
      const stories: any = brokenHost.getService('stories.core');
      expect(stories.isAvailable()).toBe(false);
      expect(stories.markSeen(1, 1)).toBe(true);
      expect(stories.isSeen(1, 1)).toBe(true);
      const calls: any = brokenHost.getService('calls.core');
      expect(calls.isAvailable()).toBe(false);
      expect((await calls.startCall({userId: 1})).reason).toBe('unavailable');
      const notifications: any = brokenHost.getService('notify.core');
      expect(notifications.isAvailable()).toBe(false);
      const drafts: any = brokenHost.getService('msg.drafts');
      expect(drafts.isAvailable()).toBe(false);
      expect(drafts.setDraft(1, 0, 'offline').changed).toBe(true);
      const folders: any = brokenHost.getService('dialog.folders');
      expect(folders.isAvailable()).toBe(false);
      expect(folders.getDefaultFolder().id).toBe(0);
      const contacts: any = brokenHost.getService('user.contacts');
      expect(contacts.isAvailable()).toBe(false);
      expect(await contacts.resolve('@nobody')).toBeUndefined();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
