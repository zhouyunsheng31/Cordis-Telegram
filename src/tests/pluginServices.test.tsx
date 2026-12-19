import {Context} from 'cordis';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, SERVICE_PLUGINS, SERVICE_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG, applyUrlPluginFilter, isRowEnabled, resolvePluginConfig} from '@/plugin/config';
import {createAppServices, MIGRATED_APP_SERVICE_TOKENS} from '@/plugin/services/appBridge';
import {
  APP_ACCOUNT,
  APP_CHATS,
  APP_FILES,
  APP_MESSAGES,
  APP_NETWORK,
  APP_SERVICE_DEFINITIONS,
  APP_SERVICE_PLUGIN_IDS,
  APP_SERVICE_TOKENS,
  APP_SETTINGS,
  APP_STATE,
  APP_STORAGE,
  APP_USERS,
  type AppServiceDefinition
} from '@/plugin/services/defs';
import {createMessagesService} from '@/plugin/services/domainServices';
import {resetPluginRuntime} from '@/plugin/runtime';
import type {BuiltinPlugin} from '@/plugin/types';

const EXPECTED_TOKENS = [
  'app.storage',
  'app.network',
  'app.state',
  'app.settings',
  'app.account',
  'app.users',
  'app.chats',
  'app.messages',
  'app.files'
];

const EXPECTED_SERVICE_PLUGIN_IDS = [
  'svc.storage',
  'svc.network',
  'svc.state',
  'svc.settings',
  'svc.account',
  'svc.users',
  'svc.chats',
  'svc.messages',
  'svc.files'
];

function createFakeScope() {
  const sent: any[] = [];
  const listeners = new Map<string, Set<(...args: any[]) => any>>();
  const scope: any = {
    sent,
    managers: {
      appMessagesManager: {
        sendText: vi.fn(async (options: any) => {
          sent.push(options);
          return {ok: true};
        }),
        sendFile: vi.fn(async (options: any) => ({file: options})),
        getHistory: vi.fn(async () => ['history']),
        getMessageByPeer: vi.fn(async () => null),
        editMessage: vi.fn(async (options: any) => ({edited: options})),
        deleteMessages: vi.fn(async (peerId: any, mids: number[]) => ({peerId, mids})),
        forwardMessages: vi.fn(async (options: any) => ({forwarded: options})),
        readHistory: vi.fn(() => true)
      },
      appChatsManager: {
        getChat: vi.fn(async (chatId: any) => ({chatId})),
        getChats: vi.fn(async (ids: any[]) => ids.map((chatId) => ({chatId}))),
        getInputPeer: vi.fn((chatId: any) => ({chatId})),
        hasChat: vi.fn(() => true),
        isChannel: vi.fn(() => true),
        isMegagroup: vi.fn(() => false),
        isForum: vi.fn(() => false),
        isBroadcast: vi.fn(() => true),
        joinChannel: vi.fn(async (chatId: any) => ({joined: chatId})),
        leaveChannel: vi.fn(async (chatId: any) => ({left: chatId})),
        editTitle: vi.fn(async (chatId: any, title: string) => ({chatId, title}))
      },
      appUsersManager: {
        getUser: vi.fn(async (userId: any) => ({userId})),
        getUsers: vi.fn(async (ids: any[]) => ids.map((userId) => ({userId}))),
        getSelf: vi.fn(async () => ({self: true})),
        resolveUsername: vi.fn(async (username: string) => ({username})),
        resolvePhone: vi.fn(async (phone: string) => ({phone})),
        getUserStatus: vi.fn(() => ({status: 'online'})),
        isBot: vi.fn(() => false),
        addContact: vi.fn(async (user: any) => ({added: user}))
      },
      appStateManager: {
        getState: vi.fn(() => ({settings: {theme: 'day'}})),
        setByKey: vi.fn(async (key: string, value: any) => ({key, value})),
        pushToState: vi.fn(async (key: string, value: any) => ({key, value})),
        updateLocalState: vi.fn(async (key: string, value: any) => ({key, value}))
      },
      appAccountManager: {
        getAccountTTL: vi.fn(async () => ({days: 30})),
        setAccountTTL: vi.fn(async (ttl: any) => ({ttl})),
        getAuthorizations: vi.fn(async () => []),
        resetAuthorization: vi.fn(async (hash: any) => ({hash}))
      },
      apiManager: {
        invokeApi: vi.fn(async (method: string, ...args: any[]) => ({method, args})),
        getTransportType: vi.fn(() => 'websocket')
      },
      apiFileManager: {
        download: vi.fn(async (options: any) => ({downloaded: options})),
        downloadMedia: vi.fn(async (options: any) => ({media: options})),
        downloadMediaURL: vi.fn(async (options: any) => ({url: options})),
        upload: vi.fn(async (options: any) => ({uploaded: options})),
        getDownload: vi.fn((reference: any) => ({reference})),
        getUpload: vi.fn((reference: any) => ({reference})),
        cancelDownload: vi.fn(() => true),
        isDownloading: vi.fn(() => false)
      },
      appDocsManager: {
        getDoc: vi.fn(async (docId: any) => ({docId})),
        saveDoc: vi.fn(async (doc: any) => ({saved: doc}))
      },
      appPeersManager: {
        getPeer: vi.fn(async (peerId: any) => ({peerId}))
      },
      appThemesManager: {
        getThemes: vi.fn(async () => [])
      },
      appLangPackManager: {}
    },
    addEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      if(!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    }),
    removeEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      listeners.get(event)?.delete(listener);
    }),
    dispatchEventSingle: vi.fn((name: string, ...args: any[]) => {
      for(const listener of listeners.get(name) ?? []) listener(...args);
    }),
    dispatchEvent: vi.fn(),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}})),
    getMyId: vi.fn(() => 42),
    getPremium: vi.fn(() => true)
  };
  return scope;
}

async function waitFor(check: () => boolean, timeout = 1500): Promise<void> {
  const start = Date.now();
  while(!check()) {
    if(Date.now() - start > timeout) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let activeHosts: TwebPluginHost[] = [];

function createHost(plugins: BuiltinPlugin[], options: Record<string, any> = {}) {
  const scope = options.scope ?? createFakeScope();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope,
    ...options
  });
  for(const plugin of plugins) host.registerPlugin(plugin);
  activeHosts.push(host);
  return {host, scope};
}

function dependencyClosure(plugin: BuiltinPlugin): BuiltinPlugin[] {
  const byId = new Map(SERVICE_PLUGINS.map((item) => [item.manifest.id, item]));
  const ownerByToken = new Map<string, string>();
  for(const definition of APP_SERVICE_DEFINITIONS) {
    ownerByToken.set(definition.token, definition.pluginId);
  }

  const result = new Set<string>();
  const visit = (id: string) => {
    if(result.has(id)) return;
    result.add(id);
    const current = byId.get(id);
    const inject = current?.manifest.inject;
    const deps = Array.isArray(inject) ? inject : inject ? Object.keys(inject) : [];
    for(const dep of deps) {
      const owner = ownerByToken.get(dep);
      if(owner) visit(owner);
    }
  };
  visit(plugin.manifest.id);
  return [...result].map((id) => byId.get(id)!);
}

function createConsumerPlugin(id: string, injected: string, log: string[]): BuiltinPlugin {
  return {
    manifest: {
      id,
      name: `Consumer ${id}`,
      version: '0.1.0',
      inject: [injected],
      order: 200,
      tags: ['test', 'consumer']
    },
    component: {
      name: id,
      inject: [injected],
      apply(ctx: any) {
        log.push('active');
        ctx.effect(() => () => log.push('cleanup'), `${id}:effect`);
        // Force a real read through the injected service so a missing provider
        // would fail loudly instead of merely leaving the consumer idle.
        if(injected === APP_MESSAGES) {
          ctx.get(injected).getHistory({});
        }
      }
    }
  };
}

beforeEach(() => {
  resetPluginRuntime();
});

afterEach(async () => {
  for(const host of activeHosts.reverse()) {
    try {
      await host.dispose();
    } catch {}
  }
  activeHosts = [];
  resetPluginRuntime();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  document.body.innerHTML = '';
});

describe('P1 service definitions', () => {
  it('declares typed tokens, provider plugins and an acyclic dependency graph', () => {
    expect(APP_SERVICE_TOKENS).toEqual(EXPECTED_TOKENS);
    expect(APP_SERVICE_PLUGIN_IDS).toEqual(EXPECTED_SERVICE_PLUGIN_IDS);
    expect(SERVICE_PLUGIN_IDS).toEqual(EXPECTED_SERVICE_PLUGIN_IDS);
    expect(SERVICE_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual(EXPECTED_SERVICE_PLUGIN_IDS);
    expect(BUILTIN_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([
      'app-bridge',
      ...EXPECTED_SERVICE_PLUGIN_IDS,
      'markdown',
      'latex',
      'a2ui',
      'renderer.code-highlight',
      'renderer.instant-view',
      'renderer.quote',
      'renderer.placeholder',
      'svc.media',
      'svc.stickers',
      'svc.search',
      'svc.stories',
      'svc.calls',
      'svc.notifications',
      'svc.drafts',
      'svc.filters',
      'svc.contacts',
      'svc.docs',
      'svc.photos',
      'svc.web-files',
      'svc.downloads',
      'svc.uploads',
      'svc.chat-rights',
      'svc.communities',
      'svc.message-utils',
      'svc.reactions',
      'svc.polls',
      'svc.rich-message',
      'svc.translation',
      'svc.privacy',
      'svc.gifts',
      'svc.bots',
      'svc.inline-bots',
      'svc.attach-menu',
      'svc.news',
      'svc.payments',
      'svc.text-utils',
      'svc.emoji-text',
      'svc.theme-utils',
      'svc.shortcuts',
      'svc.settings-search',
      'svc.peers',
      'svc.dialogs',
      'svc.users-util',
      'svc.search-index',
      'svc.langpack',
      'svc.themes',
      'svc.storage-indexeddb',
      'svc.storage-cache',
      'svc.storage-runtime',
      'svc.worker-port',
      'svc.telemetry',
      'svc.stories-viewer',
      'svc.stories-albums',
      'svc.stories-stealth',
      'svc.group-calls',
      'svc.rtmp',
      'svc.premium',
      'svc.stars-balance',
      'svc.profiles',
      'svc.boosts',
      'ui.bubble.avatar',
      'ui.bubble.botKeyboard',
      'ui.bubble.comments',
      'ui.bubble.dice',
      'ui.bubble.edited',
      'ui.bubble.forward',
      'ui.bubble.geo',
      'ui.bubble.gift',
      'ui.bubble.media',
      'ui.bubble.pinnedBadge',
      'ui.bubble.poll',
      'ui.bubble.reactions',
      'ui.bubble.replies',
      'ui.bubble.reply',
      'ui.bubble.richMessage',
      'ui.bubble.roundVideo',
      'ui.bubble.scheduledBadge',
      'ui.bubble.sender',
      'ui.bubble.service',
      'ui.bubble.status',
      'ui.bubble.sticker',
      'ui.bubble.time',
      'ui.bubble.views',
      'ui.bubble.webpage',
      'ui.call.control.accept',
      'ui.call.control.camera',
      'ui.call.control.hangup',
      'ui.call.control.mute',
      'ui.call.control.screen',
      'ui.call.control.settings',
      'ui.chat.contextMenu.item.copy',
      'ui.chat.contextMenu.item.delete',
      'ui.chat.contextMenu.item.download',
      'ui.chat.contextMenu.item.edit',
      'ui.chat.contextMenu.item.forward',
      'ui.chat.contextMenu.item.pin',
      'ui.chat.contextMenu.item.quote',
      'ui.chat.contextMenu.item.reply',
      'ui.chat.contextMenu.item.report',
      'ui.chat.contextMenu.item.save',
      'ui.chat.contextMenu.item.select',
      'ui.chat.contextMenu.item.translate',
      'ui.chat.contextMenu.item.unpin',
      'ui.chat.pinnedAction.hide',
      'ui.chat.pinnedAction.pinlist',
      'ui.chat.pinnedAction.unpin',
      'ui.chat.topbar.back',
      'ui.chat.topbar.call',
      'ui.chat.topbar.groupCall',
      'ui.chat.topbar.menu',
      'ui.chat.topbar.search',
      'ui.chatTips.card.appearance',
      'ui.chatTips.card.chats',
      'ui.chatTips.card.stickers',
      'ui.composer.attachMenu.article',
      'ui.composer.attachMenu.audio',
      'ui.composer.attachMenu.checklist',
      'ui.composer.attachMenu.collage',
      'ui.composer.attachMenu.document',
      'ui.composer.attachMenu.editMedia',
      'ui.composer.attachMenu.giftPremium',
      'ui.composer.attachMenu.location',
      'ui.composer.attachMenu.media',
      'ui.composer.attachMenu.music',
      'ui.composer.attachMenu.poll',
      'ui.composer.attachMenu.sendMoney',
      'ui.composer.attachMenu.slideshow',
      'ui.composer.button.emoji',
      'ui.composer.button.gift',
      'ui.composer.button.replyMarkup',
      'ui.composer.button.scheduled',
      'ui.composer.toolbar.ai',
      'ui.composer.toolbar.formatting',
      'ui.composer.toolbar.insert',
      'ui.date.separator',
      'ui.dialog.badge.botApp',
      'ui.dialog.badge.gram',
      'ui.dialog.badge.mentions',
      'ui.dialog.badge.muted',
      'ui.dialog.badge.pinnedSortable',
      'ui.dialog.badge.pinnedTime',
      'ui.dialog.badge.pollVotes',
      'ui.dialog.badge.reactions',
      'ui.dialog.badge.unread',
      'ui.dialog.badge.unreadAvatar',
      'ui.emoticons.tabContent.emoji',
      'ui.emoticons.tabContent.gifs',
      'ui.emoticons.tabContent.stickers',
      'ui.emoticons.tabs.core',
      'ui.emoticons.tabs.media',
      'ui.folderTags.tag.list',
      'ui.folderTags.tag.more',
      'ui.foldersTabs.tab.all',
      'ui.foldersTabs.tab.archive',
      'ui.forumTab.menu.edit',
      'ui.forumTab.menu.mute',
      'ui.forumTab.menu.newTopic',
      'ui.forumTab.menu.unmute',
      'ui.groupCall.control.camera',
      'ui.groupCall.control.leave',
      'ui.groupCall.control.mute',
      'ui.groupCall.control.settings',
      'ui.mediaEditor.tab.adjustments',
      'ui.mediaEditor.tab.brush',
      'ui.mediaEditor.tab.crop',
      'ui.mediaEditor.tab.stickers',
      'ui.mediaEditor.tab.text',
      'ui.mediaEditor.topbar.close',
      'ui.mediaEditor.topbar.done',
      'ui.mediaEditor.topbar.redo',
      'ui.mediaEditor.topbar.undo',
      'ui.mediaPeek.kind.gif',
      'ui.mediaPeek.kind.photo',
      'ui.mediaPeek.kind.sticker',
      'ui.mediaPeek.kind.video',
      'ui.mediaViewer.toolbar.close',
      'ui.mediaViewer.toolbar.copy',
      'ui.mediaViewer.toolbar.delete',
      'ui.mediaViewer.toolbar.download',
      'ui.mediaViewer.toolbar.edit',
      'ui.mediaViewer.toolbar.forward',
      'ui.mediaViewer.toolbar.rotate',
      'ui.mediaViewer.toolbar.zoomin',
      'ui.memberTag.field.input',
      'ui.memberTag.field.preview',
      'ui.news.action.headerToggle',
      'ui.news.action.interesting',
      'ui.news.action.notInterested',
      'ui.news.action.share',
      'ui.news.action.translate',
      'ui.passcodeLock.action.logout',
      'ui.passcodeLock.action.submit',
      'ui.pdfViewer.toolbar.download',
      'ui.pdfViewer.toolbar.findNext',
      'ui.pdfViewer.toolbar.findPrev',
      'ui.pdfViewer.toolbar.zoom',
      'ui.popup.body.ageVerification',
      'ui.popup.body.birthday',
      'ui.popup.body.boost',
      'ui.popup.body.chooseGift',
      'ui.popup.body.chooseStory',
      'ui.popup.body.contactDetails',
      'ui.popup.body.createPoll',
      'ui.popup.body.editMemberTag',
      'ui.popup.body.forward',
      'ui.popup.body.giftPremium',
      'ui.popup.body.linkQrCode',
      'ui.popup.body.payment',
      'ui.popup.body.pickUser',
      'ui.popup.body.reportAd',
      'ui.popup.body.sendGift',
      'ui.popup.body.stars',
      'ui.popup.body.stickers',
      'ui.popup.body.storyViewers',
      'ui.popups.close',
      'ui.popups.title',
      'ui.premium.section.optionsForm',
      'ui.premium.section.sponsoredToggle',
      'ui.profile.actions.edit',
      'ui.profile.actions.menu',
      'ui.profile.closeButton',
      'ui.profile.field.bio',
      'ui.profile.field.phone',
      'ui.profile.field.username',
      'ui.richMessageInput.topbar.expand',
      'ui.richMessageInput.topbar.redo',
      'ui.richMessageInput.topbar.undo',
      'ui.rtmp.action.copyKey',
      'ui.rtmp.action.copyUrl',
      'ui.rtmp.action.revoke',
      'ui.settings.devices',
      'ui.settings.domains',
      'ui.settings.language',
      'ui.settings.pluginCenter',
      'ui.settings.section.premium',
      'ui.settings.section.wallet',
      'ui.settings.shortcuts',
      'ui.settings.subtabs.account',
      'ui.settings.subtabs.data',
      'ui.settings.tab.activeSessions',
      'ui.settings.tab.chatBackground',
      'ui.settings.tab.data',
      'ui.settings.tab.editProfile',
      'ui.settings.tab.experimental',
      'ui.settings.tab.folders',
      'ui.settings.tab.general',
      'ui.settings.tab.language',
      'ui.settings.tab.notifications',
      'ui.settings.tab.passkeys',
      'ui.settings.tab.powerSaving',
      'ui.settings.tab.privacy',
      'ui.settings.tab.privacyMessages',
      'ui.settings.tab.quickReaction',
      'ui.settings.tab.shortcuts',
      'ui.settings.tab.speakers',
      'ui.settings.tab.stickers',
      'ui.settings.tab.twoStep',
      'ui.settings.tab.webSessions',
      'ui.settings.versionButton',
      'ui.sidebar.action.emojiStatus',
      'ui.sidebar.action.lock',
      'ui.sidebar.action.newsToggle',
      'ui.sidebar.action.tools',
      'ui.sidebar.action.update',
      'ui.sidebar.menu.discovery',
      'ui.sidebar.menu.main',
      'ui.sidebar.newChatButton',
      'ui.sidebar.section.help',
      'ui.stories.albumMenu.addStories',
      'ui.stories.albumMenu.copyLink',
      'ui.stories.albumMenu.delete',
      'ui.stories.albumMenu.rename',
      'ui.stories.albumMenu.reorder',
      'ui.stories.viewer.action.album',
      'ui.stories.viewer.action.delete',
      'ui.stories.viewer.action.pin',
      'ui.stories.viewer.action.settings',
      'ui.stories.viewer.action.speed',
      'ui.stories.viewer.action.unpin',
      'ui.theme.tokens',
      'ui.wallet.header.back',
      'ui.wallet.header.close',
      'ui.wallet.menu.apps',
      'ui.wallet.menu.currency',
      'ui.wallet.menu.keys',
      'ui.wallet.menu.passcode',
      'ui.wallet.menu.whatIsWallet',
      'ui.wallet.section.actions',
      'ui.wallet.section.earnings',
      'ui.wallet.section.parked',
    ]);

    const byToken = new Map<string, AppServiceDefinition>();
    for(const definition of APP_SERVICE_DEFINITIONS) {
      expect(definition.token).toMatch(/^app\.[a-z]+$/);
      expect(definition.pluginId).toMatch(/^svc\.[a-z]+$/);
      expect(definition.methods.length).toBeGreaterThanOrEqual(6);
      byToken.set(definition.token, definition);
    }

    // every inject target is a declared service token
    for(const definition of APP_SERVICE_DEFINITIONS) {
      for(const dep of definition.inject) {
        expect(byToken.has(dep)).toBe(true);
      }
    }

    // dependency graph must be acyclic
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (token: string) => {
      if(visiting.has(token)) throw new Error(`cycle at ${token}`);
      if(visited.has(token)) return;
      visiting.add(token);
      for(const dep of byToken.get(token)!.inject) visit(dep);
      visiting.delete(token);
      visited.add(token);
    };
    for(const token of byToken.keys()) visit(token);

    // manifests mirror definitions and all appear as default-enabled config rows
    const pluginById = new Map(SERVICE_PLUGINS.map((plugin) => [plugin.manifest.id, plugin]));
    const rowsById = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const definition of APP_SERVICE_DEFINITIONS) {
      const plugin = pluginById.get(definition.pluginId)!;
      expect(plugin).toBeTruthy();
      expect(plugin.manifest.inject).toEqual(definition.inject);
      expect(plugin.manifest.tags).toEqual(expect.arrayContaining(['service', 'app-service']));
      const row = rowsById.get(definition.pluginId);
      expect(row).toBeTruthy();
      expect(isRowEnabled(row!)).toBe(true);
    }
  });
});

describe('P1 service provider plugins', () => {
  it('loads each service plugin with its declared deps, provides its token and proxies lazily', async () => {
    interface Exercise {
      (service: any, scope: any): Promise<void> | void;
    }

    const exercise: Record<string, Exercise> = {
      [APP_STORAGE]: async (service) => {
        expect(service.setJSON('plugin.demo', {a: 1})).toBe(true);
        expect(service.getJSON('plugin.demo')).toEqual({a: 1});
        expect(service.local.getJSON('plugin.demo')).toEqual({a: 1});
        expect(service.session.set('k', 'v')).toBe(true);
        expect(service.session.get('k')).toBe('v');
        expect(service.remove('plugin.demo')).toBe(true);
      },
      [APP_NETWORK]: async (service, scope) => {
        expect(service.getConnectionStatus()).toEqual({main: {state: 'online'}});
        expect(service.isOnline()).toBe(true);
        expect(service.getTransportType()).toBe('websocket');
        expect(await service.invokeApi('help.getConfig', {x: 1})).toEqual({method: 'help.getConfig', args: [{x: 1}]});
        expect(scope.managers.apiManager.invokeApi).toHaveBeenCalled();
        expect(service.isAvailable()).toBe(true);
      },
      [APP_STATE]: async (service) => {
        expect(await service.getState()).toEqual({settings: {theme: 'day'}});
        expect(await service.setByKey('settings.theme', 'night')).toEqual({key: 'settings.theme', value: 'night'});
        expect(await service.pushToState('settings', {theme: 'day'})).toBeTruthy();
        expect(await service.updateLocalState('settings', {theme: 'day'})).toBeTruthy();
      },
      [APP_SETTINGS]: async (service) => {
        expect(service.getAll()).toEqual({settings: {theme: 'day'}});
        expect(service.getSettings()).toEqual({settings: {theme: 'day'}});
        expect(await service.setByKey('settings.theme', 'day')).toEqual({key: 'settings.theme', value: 'day'});
      },
      [APP_ACCOUNT]: async (service) => {
        expect(service.getMyId()).toBe(42);
        expect(service.getPremium()).toBe(true);
        expect(await service.getAccountTTL()).toEqual({days: 30});
        expect(await service.setAccountTTL({days: 60})).toEqual({ttl: {days: 60}});
        expect(await service.getAuthorizations()).toEqual([]);
        expect(await service.resetAuthorization('hash')).toEqual({hash: 'hash'});
      },
      [APP_USERS]: async (service) => {
        expect(await service.getUser(7)).toEqual({userId: 7});
        expect(await service.getUsers([7, 8])).toEqual([{userId: 7}, {userId: 8}]);
        expect(await service.getSelf()).toEqual({self: true});
        expect(await service.resolveUsername('ada')).toEqual({username: 'ada'});
        expect(await service.resolvePhone('+1')).toEqual({phone: '+1'});
        expect(service.getUserStatus(7)).toEqual({status: 'online'});
        expect(service.isBot(7)).toBe(false);
        expect(await service.addContact({id: 7})).toEqual({added: {id: 7}});
      },
      [APP_CHATS]: async (service, scope) => {
        expect(await service.getChat(10)).toEqual({chatId: 10});
        expect(await service.getChats([10, 11])).toEqual([{chatId: 10}, {chatId: 11}]);
        expect(service.getInputPeer(10)).toEqual({chatId: 10});
        expect(service.hasChat(10)).toBe(true);
        expect(service.isChannel(10)).toBe(true);
        expect(service.isMegagroup(10)).toBe(false);
        expect(service.isForum(10)).toBe(false);
        expect(service.isBroadcast(10)).toBe(true);
        expect(await service.joinChannel(10)).toEqual({joined: 10});
        expect(await service.leaveChannel(10)).toEqual({left: 10});
        expect(await service.editTitle(10, 'New')).toEqual({chatId: 10, title: 'New'});
        expect(scope.managers.appChatsManager.getChat).toHaveBeenCalledWith(10);
      },
      [APP_MESSAGES]: async (service, scope) => {
        expect(await service.sendText({peerId: 1, text: 'hi'})).toEqual({ok: true});
        expect(scope.sent).toEqual([{peerId: 1, text: 'hi'}]);
        expect(await service.sendFile({peerId: 1})).toEqual({file: {peerId: 1}});
        expect(await service.getHistory({peerId: 1, limit: 10})).toEqual(['history']);
        expect(await service.getMessageByPeer(1, 5)).toBeNull();
        expect(await service.editMessage({peerId: 1, mid: 5, text: 'x'})).toEqual({edited: {peerId: 1, mid: 5, text: 'x'}});
        expect(await service.deleteMessages(1, [5])).toEqual({peerId: 1, mids: [5]});
        expect(await service.forwardMessages({peerId: 1})).toEqual({forwarded: {peerId: 1}});
        expect(service.readHistory({peerId: 1})).toBe(true);
        expect(service.getManager()).toBe(scope.managers.appMessagesManager);
        expect(service.isAvailable()).toBe(true);
      },
      [APP_FILES]: async (service, scope) => {
        expect(await service.download({file: 1})).toEqual({downloaded: {file: 1}});
        expect(await service.downloadMedia({file: 2})).toEqual({media: {file: 2}});
        expect(await service.downloadMediaURL({file: 3})).toEqual({url: {file: 3}});
        expect(await service.upload({file: 4})).toEqual({uploaded: {file: 4}});
        expect(service.getDownload('ref')).toEqual({reference: 'ref'});
        expect(service.getUpload('ref')).toEqual({reference: 'ref'});
        expect(service.cancelDownload('ref')).toBe(true);
        expect(service.isDownloading('ref')).toBe(false);
        expect(await service.getDoc(9)).toEqual({docId: 9});
        expect(await service.saveDoc({id: 9})).toEqual({saved: {id: 9}});
        expect(scope.managers.appDocsManager.getDoc).toHaveBeenCalledWith(9);
      }
    };

    for(const definition of APP_SERVICE_DEFINITIONS) {
      const plugin = SERVICE_PLUGINS.find((item) => item.manifest.id === definition.pluginId)!;
      const closure = dependencyClosure(plugin);
      const {host, scope} = createHost(closure);
      await host.boot();

      for(const item of closure) {
        expect(host.getPluginInfo(item.manifest.id)?.state).toBe('active');
      }

      const service = host.getService(definition.token);
      expect(service).toBeTruthy();
      expect(host.listServices()).toContain(definition.token);
      await exercise[definition.token](service, scope);

      await host.dispose();
      expect(host.getService(definition.token)).toBeUndefined();
    }
  });

  it('stays lazy and error-contained before rootScope exists or when getRootScope throws', async () => {
    let currentScope: any = undefined;
    const {host} = createHost(BUILTIN_PLUGINS, {
      getRootScope: () => currentScope
    });
    await host.boot();
    for(const plugin of SERVICE_PLUGINS) {
      expect(host.getPluginInfo(plugin.manifest.id)?.state).toBe('active');
    }

    // Before rootScope exists every call resolves to a safe fallback.
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toBeUndefined();
    await expect(host.getService<any>(APP_MESSAGES).sendText({peerId: 1, text: 'x'})).resolves.toBeUndefined();
    expect(await host.getService<any>(APP_CHATS).getChat(1)).toBeUndefined();
    expect(await host.getService<any>(APP_USERS).getUser(1)).toBeUndefined();
    expect(await host.getService<any>(APP_FILES).download({})).toBeUndefined();
    expect(await host.getService<any>(APP_FILES).getDoc(1)).toBeUndefined();
    expect(host.getService<any>(APP_NETWORK).getConnectionStatus()).toEqual({});
    expect(await host.getService<any>(APP_NETWORK).invokeApi('x')).toBeUndefined();
    expect(host.getService<any>(APP_ACCOUNT).getMyId()).toBeUndefined();
    expect(host.getService<any>(APP_ACCOUNT).getPremium()).toBe(false);
    expect(host.getService<any>(APP_STATE).isAvailable()).toBe(false);
    expect(host.getService<any>(APP_SETTINGS).getAll()).toEqual({});
    expect(host.getService<any>(APP_STORAGE).set('k', 'v')).toBe(true);
    expect(host.getService<any>(APP_STORAGE).get('k')).toBe('v');

    // Once rootScope appears, the same proxies resolve live managers.
    currentScope = createFakeScope();
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['history']);
    expect(host.getService<any>(APP_ACCOUNT).getMyId()).toBe(42);
    expect(await host.getService<any>(APP_FILES).getDoc(3)).toEqual({docId: 3});

    // A throwing getRootScope must not break plugin boot or calls.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const {host: brokenHost} = createHost(SERVICE_PLUGINS, {
        getRootScope: () => {
          throw new Error('rootScope not ready');
        }
      });
      await brokenHost.boot();
      for(const plugin of SERVICE_PLUGINS) {
        expect(brokenHost.getPluginInfo(plugin.manifest.id)?.state).toBe('active');
      }
      expect(await brokenHost.getService<any>(APP_MESSAGES).getHistory({})).toBeUndefined();
      expect(brokenHost.getService<any>(APP_NETWORK).getConnectionStatus()).toEqual({});
      expect(brokenHost.getService<any>(APP_ACCOUNT).getPremium()).toBe(false);
      await brokenHost.dispose();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('keeps dependency order under Cordis inject: pending until missing service arrives', async () => {
    const plugins = SERVICE_PLUGINS.filter((plugin) => [
      'svc.storage',
      'svc.network',
      'svc.messages'
    ].includes(plugin.manifest.id));

    const {host} = createHost(plugins, {
      config: [
        {id: 'svc.storage', enabled: true},
        {id: 'svc.network', enabled: false},
        {id: 'svc.messages', enabled: true}
      ]
    });
    await host.boot();

    expect(host.getPluginInfo('svc.storage')?.state).toBe('active');
    expect(host.getPluginInfo('svc.network')?.enabled).toBe(false);
    expect(host.getPluginInfo('svc.messages')?.state).toBe('pending');
    expect(host.getPluginInfo('svc.messages')?.missing).toEqual(expect.arrayContaining([APP_NETWORK]));
    expect(host.getService(APP_MESSAGES)).toBeUndefined();

    // Supplying the missing network provider activates messages automatically.
    expect(await host.enable('svc.network')).toBe(true);
    await waitFor(() => host.getPluginInfo('svc.messages')?.state === 'active');
    expect(host.getService(APP_MESSAGES)).toBeTruthy();
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['history']);

    await host.dispose();

    // Transitive dependency: without storage, network and messages both wait.
    const {host: chainHost} = createHost(plugins, {
      config: [{id: 'svc.storage', enabled: false}]
    });
    await chainHost.boot();
    expect(chainHost.getPluginInfo('svc.storage')?.enabled).toBe(false);
    expect(chainHost.getPluginInfo('svc.network')?.state).toBe('pending');
    expect(chainHost.getPluginInfo('svc.network')?.missing).toEqual(expect.arrayContaining([APP_STORAGE]));
    expect(chainHost.getPluginInfo('svc.messages')?.state).toBe('pending');
    expect(chainHost.getPluginInfo('svc.messages')?.missing).toEqual(expect.arrayContaining([APP_NETWORK, APP_STORAGE]));
    expect(chainHost.getService(APP_MESSAGES)).toBeUndefined();

    expect(await chainHost.enable('svc.storage')).toBe(true);
    await waitFor(() => chainHost.getPluginInfo('svc.messages')?.state === 'active');
    expect(chainHost.getPluginInfo('svc.network')?.state).toBe('active');
    expect(await chainHost.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['history']);
  });
});

describe('P1 service lifecycle and compatibility', () => {
  it('disabling/reloading one service revokes it, suspends dependents and restores cleanly', async () => {
    const log: string[] = [];
    const consumer = createConsumerPlugin('test.messages-consumer', APP_MESSAGES, log);
    const {host} = createHost([...BUILTIN_PLUGINS, consumer]);
    await host.boot();

    expect(host.getPluginInfo('test.messages-consumer')?.state).toBe('active');
    expect(log).toEqual(['active']);
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['history']);

    // Disabling the provider removes the service and unloads its consumer.
    await host.disable('svc.messages');
    expect(host.getPluginInfo('svc.messages')?.state).toBe('disabled');
    expect(host.getPluginInfo('test.messages-consumer')?.state).toBe('pending');
    expect(host.getService(APP_MESSAGES)).toBeUndefined();
    expect(host.listServices()).not.toContain(APP_MESSAGES);
    expect(log).toEqual(['active', 'cleanup']);

    // Re-enabling brings back the service and re-runs the consumer.
    await host.enable('svc.messages');
    await waitFor(() => host.getPluginInfo('test.messages-consumer')?.state === 'active');
    expect(host.getService(APP_MESSAGES)).toBeTruthy();
    expect(log).toEqual(['active', 'cleanup', 'active']);

    // Reload is disable + enable; service and consumer stay usable.
    await host.reload('svc.messages');
    await waitFor(() => host.getPluginInfo('test.messages-consumer')?.state === 'active');
    expect(host.getPluginInfo('svc.messages')?.state).toBe('active');
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['history']);

    // Disabling the base storage provider suspends every dependent service.
    await host.disable('svc.storage');
    expect(host.getService(APP_STORAGE)).toBeUndefined();
    for(const token of MIGRATED_APP_SERVICE_TOKENS) {
      if(token === APP_STORAGE) continue;
      expect(host.getService(token)).toBeUndefined();
    }
    for(const id of EXPECTED_SERVICE_PLUGIN_IDS) {
      if(id === 'svc.storage') expect(host.getPluginInfo(id)?.state).toBe('disabled');
      else expect(host.getPluginInfo(id)?.state).toBe('pending');
    }
    expect(host.getPluginInfo('app-bridge')?.state).toBe('active');
    expect(log).toEqual(['active', 'cleanup', 'active', 'cleanup', 'active', 'cleanup']);

    // Re-enabling storage restores the whole dependency DAG.
    await host.enable('svc.storage');
    await waitFor(() => EXPECTED_SERVICE_PLUGIN_IDS.every((id) => host.getPluginInfo(id)?.state === 'active') &&
      host.getPluginInfo('test.messages-consumer')?.state === 'active');
    for(const token of MIGRATED_APP_SERVICE_TOKENS) {
      expect(host.getService(token)).toBeTruthy();
    }
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['history']);

    // Disposal leaves no services behind.
    await host.dispose();
    expect(host.getService(APP_MESSAGES)).toBeUndefined();
    expect(host.listServices()).not.toContain(APP_MESSAGES);
  });

  it('disabling service plugins does not affect app-bridge, renderers or other plugins', async () => {
    const {host, scope} = createHost(BUILTIN_PLUGINS);
    await host.boot();

    expect(host.listRenderers().map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
    expect(host.getService<any>('app.rootScope').getMyId()).toBe(42);
    expect(host.getService('tg.events')).toBeTruthy();

    await host.disable('svc.messages');
    await host.disable('svc.files');

    expect(host.getPluginInfo('app-bridge')?.state).toBe('active');
    for(const id of ['markdown', 'latex', 'a2ui']) {
      expect(host.getPluginInfo(id)?.state).toBe('active');
    }
    expect(host.listRenderers().map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
    const rendered = host.getMessageRenderers().render({text: '**still markdown**'});
    expect(rendered?.rendererId).toBe('markdown');
    expect(host.getService<any>('app.rootScope').getMyId()).toBe(42);
    expect(host.getService<any>('app.peers')).toBeTruthy();
    expect(host.list().filter((item) => item.state === 'failed')).toEqual([]);

    // Legacy full factory still exposes all 24 P0 services outside the host.
    const legacy = createAppServices(() => scope);
    expect(Object.keys(legacy).sort()).toEqual([
      'app.account', 'app.calls', 'app.chats', 'app.drafts', 'app.events', 'app.files',
      'app.lang', 'app.managers', 'app.messages', 'app.network', 'app.notifications',
      'app.peers', 'app.rootScope', 'app.settings', 'app.state', 'app.stickers',
      'app.storage', 'app.stories', 'app.theme', 'app.users',
      'tg.events', 'tg.lang', 'tg.managers', 'tg.rootScope'
    ]);
    expect(await legacy['app.messages'].getHistory()).toEqual(['history']);
    expect(legacy['app.chats'].__managerName).toBe('appChatsManager');

    // Disabling app-bridge removes legacy aliases but leaves svc.* and renderers alone.
    await host.disable('app-bridge');
    expect(host.getService('app.rootScope')).toBeUndefined();
    expect(host.getService('tg.events')).toBeUndefined();
    expect(host.getPluginInfo('svc.chats')?.state).toBe('active');
    expect(host.getPluginInfo('svc.state')?.state).toBe('active');
    expect(host.listRenderers().map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
  });

  it('supports config-tree and URL exclusions for individual service plugins', async () => {
    // Config tree row disables one provider at boot.
    const {host} = createHost(BUILTIN_PLUGINS, {
      config: [
        {id: 'app-bridge', enabled: true},
        {id: 'svc.messages', enabled: false}
      ]
    });
    await host.boot();
    expect(host.getPluginInfo('svc.messages')?.enabled).toBe(false);
    expect(host.getPluginInfo('svc.messages')?.state).toBe('disabled');
    expect(host.getService(APP_MESSAGES)).toBeUndefined();
    expect(host.getPluginInfo('svc.storage')?.state).toBe('active');
    expect(host.listRenderers().map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);

    // URL filter: `-id` / `!id` excludes single services; `all,-a,-b` mixes.
    const excluded = applyUrlPluginFilter(DEFAULT_PLUGIN_CONFIG, '?plugins=-svc.messages');
    const excludedMap = Object.fromEntries(excluded.map((row) => [row.id, isRowEnabled(row)]));
    expect(excludedMap['svc.messages']).toBe(false);
    expect(excludedMap['svc.storage']).toBe(true);
    expect(excludedMap['app-bridge']).toBe(true);
    expect(excludedMap['markdown']).toBe(true);

    const mixed = applyUrlPluginFilter(DEFAULT_PLUGIN_CONFIG, '?plugins=all,-svc.messages,-latex');
    const mixedMap = Object.fromEntries(mixed.map((row) => [row.id, isRowEnabled(row)]));
    expect(mixedMap['svc.messages']).toBe(false);
    expect(mixedMap['latex']).toBe(false);
    expect(mixedMap['svc.files']).toBe(true);
    expect(mixedMap['markdown']).toBe(true);

    const resolved = resolvePluginConfig({
      includeWindow: false,
      includeStorage: false,
      search: '?plugins=-svc.network'
    });
    const resolvedMap = Object.fromEntries(resolved.map((row) => [row.id, isRowEnabled(row)]));
    expect(resolvedMap['svc.network']).toBe(false);
    expect(resolvedMap['svc.messages']).toBe(true);

    // P0 whitelist semantics stay intact.
    const whitelist = applyUrlPluginFilter(DEFAULT_PLUGIN_CONFIG, '?plugins=svc.storage,svc.messages,markdown');
    expect(whitelist.filter(isRowEnabled).map((row) => row.id)).toEqual(['svc.storage', 'svc.messages', 'markdown']);
  });

  it('lets an alternate provider satisfy the same Service Definition', async () => {
    const log: string[] = [];
    const consumer = createConsumerPlugin('test.alt-consumer', APP_MESSAGES, log);
    const plugins = SERVICE_PLUGINS.filter((plugin) => ['svc.storage', 'svc.network', 'svc.messages'].includes(plugin.manifest.id));
    const {host} = createHost([...plugins, consumer]);
    await host.boot();

    await host.disable('svc.messages');
    await waitFor(() => host.getPluginInfo('test.alt-consumer')?.state === 'pending');
    expect(host.getService(APP_MESSAGES)).toBeUndefined();

    const customMessages = {
      getHistory: vi.fn(async () => ['custom-history']),
      sendText: vi.fn(async () => ({ok: 'custom'})),
      getManager: () => ({custom: true}),
      isAvailable: () => true
    };
    const customProvider: BuiltinPlugin = {
      manifest: {
        id: 'test.custom-messages',
        name: 'Custom Messages Provider',
        version: '0.1.0',
        inject: [],
        order: 50,
        tags: ['test', 'provider']
      },
      component: {
        name: 'test.custom-messages',
        inject: [],
        apply(ctx: any) {
          ctx.provide(APP_MESSAGES, customMessages);
        }
      }
    };
    host.registerPlugin(customProvider);
    await host.enable('test.custom-messages');
    await waitFor(() => host.getPluginInfo('test.alt-consumer')?.state === 'active');

    expect(host.getService(APP_MESSAGES)).toBe(customMessages);
    expect(await host.getService<any>(APP_MESSAGES).getHistory({})).toEqual(['custom-history']);
    expect(log).toEqual(['active', 'cleanup', 'active']);

    await host.disable('test.custom-messages');
    await waitFor(() => host.getPluginInfo('test.alt-consumer')?.state === 'pending');
    expect(host.getService(APP_MESSAGES)).toBeUndefined();
    expect(log).toEqual(['active', 'cleanup', 'active', 'cleanup']);
  });
});

describe('P1 definitions runtime sanity', () => {
  it('builds a standalone typed service proxy from the definition factory', async () => {
    const scope = createFakeScope();
    const service = createMessagesService(() => scope);
    expect(service.isAvailable()).toBe(true);
    expect(await service.getHistory({peerId: 1})).toEqual(['history']);
    expect(service.getManager()).toBe(scope.managers.appMessagesManager);

    // Cordis accepts dotted service tokens in inject just like other services.
    const root = new Context();
    const seen: string[] = [];
    root.provide(APP_MESSAGES as any, service as any);
    const consumer = {
      name: 'typed-consumer',
      inject: [APP_MESSAGES],
      apply(ctx: any) {
        seen.push(ctx.get(APP_MESSAGES).isAvailable() ? 'ok' : 'no');
      }
    };
    await root.use(consumer as any);
    expect(seen).toEqual(['ok']);
    await (root as any).fiber?.dispose?.();
  });
});
