import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, SERVICE_PLUGINS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG, resolvePluginConfig} from '@/plugin/config';
import {
  CONFIG_MERGE_ORDER,
  formatPlanDiagnostics,
  mergeConfigWithSources,
  parseConfigInput,
  PLUGIN_API_VERSION,
  PLUGIN_BUNDLES,
  PLUGIN_PROFILES,
  resolvePluginPlan,
  type ConfigSource,
  type PluginDiagnostic,
  type PluginPlanDescriptor,
  type ResolvedPluginPlan
} from '@/plugin/plan';
import {
  checkServiceAccess,
  checkVisibilityRequirement,
  effectivePluginVisibility,
  getServiceVisibility,
  isServiceVisibleTo,
  isServiceVisibility,
  listServiceVisibilities,
  PluginVisibilityError,
  stricterVisibility
} from '@/plugin/visibility';
import {
  checkEventAccess,
  EVENT_DOMAIN_VISIBILITY,
  getEventDomain,
  getEventDomainInfo,
  getEventVisibility,
  isEventVisibleTo,
  LEGACY_EVENT_DESCRIPTORS,
  listEventDomains
} from '@/plugin/domains';
import {compareVersions, isValidRange, parseVersion, satisfiesVersionRange} from '@/plugin/semver';
import {
  APP_MESSAGES,
  APP_SERVICE_DEFINITIONS,
  APP_SERVICE_PLUGIN_IDS,
  APP_SERVICE_TOKENS,
  APP_STORAGE
} from '@/plugin/services/defs';
import {resetPluginRuntime} from '@/plugin/runtime';
import type {BuiltinPlugin, ServiceVisibility} from '@/plugin/types';

const ALL_BUILTIN_IDS = ['app-bridge', 'svc.storage', 'svc.network', 'svc.state', 'svc.settings', 'svc.account', 'svc.users', 'svc.chats', 'svc.messages', 'svc.files', 'markdown', 'latex', 'a2ui', 'renderer.code-highlight', 'renderer.instant-view', 'renderer.quote', 'renderer.placeholder', 'svc.media', 'svc.stickers', 'svc.search', 'svc.stories', 'svc.calls', 'svc.notifications', 'svc.drafts', 'svc.filters', 'svc.contacts', 'svc.docs', 'svc.photos', 'svc.web-files', 'svc.downloads', 'svc.uploads', 'svc.chat-rights', 'svc.communities', 'svc.message-utils', 'svc.reactions', 'svc.polls', 'svc.rich-message', 'svc.translation', 'svc.privacy', 'svc.gifts', 'svc.bots', 'svc.inline-bots', 'svc.attach-menu', 'svc.news', 'svc.payments', 'svc.text-utils', 'svc.emoji-text', 'svc.theme-utils', 'svc.shortcuts', 'svc.settings-search', 'svc.peers', 'svc.dialogs', 'svc.users-util', 'svc.search-index', 'svc.langpack', 'svc.themes', 'svc.storage-indexeddb', 'svc.storage-cache', 'svc.storage-runtime', 'svc.worker-port', 'svc.telemetry', 'svc.stories-viewer', 'svc.stories-albums', 'svc.stories-stealth', 'svc.group-calls', 'svc.rtmp', 'svc.premium', 'svc.stars-balance', 'svc.profiles', 'svc.boosts', 'ui.bubble.avatar', 'ui.bubble.botKeyboard', 'ui.bubble.comments', 'ui.bubble.dice', 'ui.bubble.edited', 'ui.bubble.forward', 'ui.bubble.geo', 'ui.bubble.gift', 'ui.bubble.media', 'ui.bubble.pinnedBadge', 'ui.bubble.poll', 'ui.bubble.reactions', 'ui.bubble.replies', 'ui.bubble.reply', 'ui.bubble.richMessage', 'ui.bubble.roundVideo', 'ui.bubble.scheduledBadge', 'ui.bubble.sender', 'ui.bubble.service', 'ui.bubble.status', 'ui.bubble.sticker', 'ui.bubble.time', 'ui.bubble.views', 'ui.bubble.webpage', 'ui.call.control.accept', 'ui.call.control.camera', 'ui.call.control.hangup', 'ui.call.control.mute', 'ui.call.control.screen', 'ui.call.control.settings', 'ui.chat.contextMenu.item.copy', 'ui.chat.contextMenu.item.delete', 'ui.chat.contextMenu.item.download', 'ui.chat.contextMenu.item.edit', 'ui.chat.contextMenu.item.forward', 'ui.chat.contextMenu.item.pin', 'ui.chat.contextMenu.item.quote', 'ui.chat.contextMenu.item.reply', 'ui.chat.contextMenu.item.report', 'ui.chat.contextMenu.item.save', 'ui.chat.contextMenu.item.select', 'ui.chat.contextMenu.item.translate', 'ui.chat.contextMenu.item.unpin', 'ui.chat.pinnedAction.hide', 'ui.chat.pinnedAction.pinlist', 'ui.chat.pinnedAction.unpin', 'ui.chat.topbar.back', 'ui.chat.topbar.call', 'ui.chat.topbar.groupCall', 'ui.chat.topbar.menu', 'ui.chat.topbar.search', 'ui.chatTips.card.appearance', 'ui.chatTips.card.chats', 'ui.chatTips.card.stickers', 'ui.composer.attachMenu.article', 'ui.composer.attachMenu.audio', 'ui.composer.attachMenu.checklist', 'ui.composer.attachMenu.collage', 'ui.composer.attachMenu.document', 'ui.composer.attachMenu.editMedia', 'ui.composer.attachMenu.giftPremium', 'ui.composer.attachMenu.location', 'ui.composer.attachMenu.media', 'ui.composer.attachMenu.music', 'ui.composer.attachMenu.poll', 'ui.composer.attachMenu.sendMoney', 'ui.composer.attachMenu.slideshow', 'ui.composer.button.emoji', 'ui.composer.button.gift', 'ui.composer.button.replyMarkup', 'ui.composer.button.scheduled', 'ui.composer.toolbar.ai', 'ui.composer.toolbar.formatting', 'ui.composer.toolbar.insert', 'ui.date.separator', 'ui.dialog.badge.botApp', 'ui.dialog.badge.gram', 'ui.dialog.badge.mentions', 'ui.dialog.badge.muted', 'ui.dialog.badge.pinnedSortable', 'ui.dialog.badge.pinnedTime', 'ui.dialog.badge.pollVotes', 'ui.dialog.badge.reactions', 'ui.dialog.badge.unread', 'ui.dialog.badge.unreadAvatar', 'ui.emoticons.tabContent.emoji', 'ui.emoticons.tabContent.gifs', 'ui.emoticons.tabContent.stickers', 'ui.emoticons.tabs.core', 'ui.emoticons.tabs.media', 'ui.foldersTabs.tab.all', 'ui.foldersTabs.tab.archive', 'ui.folderTags.tag.list', 'ui.folderTags.tag.more', 'ui.forumTab.menu.edit', 'ui.forumTab.menu.mute', 'ui.forumTab.menu.newTopic', 'ui.forumTab.menu.unmute', 'ui.groupCall.control.camera', 'ui.groupCall.control.leave', 'ui.groupCall.control.mute', 'ui.groupCall.control.settings', 'ui.mediaEditor.tab.adjustments', 'ui.mediaEditor.tab.brush', 'ui.mediaEditor.tab.crop', 'ui.mediaEditor.tab.stickers', 'ui.mediaEditor.tab.text', 'ui.mediaEditor.topbar.close', 'ui.mediaEditor.topbar.done', 'ui.mediaEditor.topbar.redo', 'ui.mediaEditor.topbar.undo', 'ui.mediaPeek.kind.gif', 'ui.mediaPeek.kind.photo', 'ui.mediaPeek.kind.sticker', 'ui.mediaPeek.kind.video', 'ui.mediaViewer.toolbar.close', 'ui.mediaViewer.toolbar.copy', 'ui.mediaViewer.toolbar.delete', 'ui.mediaViewer.toolbar.download', 'ui.mediaViewer.toolbar.edit', 'ui.mediaViewer.toolbar.forward', 'ui.mediaViewer.toolbar.rotate', 'ui.mediaViewer.toolbar.zoomin', 'ui.memberTag.field.input', 'ui.memberTag.field.preview', 'ui.news.action.headerToggle', 'ui.news.action.interesting', 'ui.news.action.notInterested', 'ui.news.action.share', 'ui.news.action.translate', 'ui.passcodeLock.action.logout', 'ui.passcodeLock.action.submit', 'ui.pdfViewer.toolbar.download', 'ui.pdfViewer.toolbar.findNext', 'ui.pdfViewer.toolbar.findPrev', 'ui.pdfViewer.toolbar.zoom', 'ui.popup.body.ageVerification', 'ui.popup.body.birthday', 'ui.popup.body.boost', 'ui.popup.body.chooseGift', 'ui.popup.body.chooseStory', 'ui.popup.body.contactDetails', 'ui.popup.body.createPoll', 'ui.popup.body.editMemberTag', 'ui.popup.body.forward', 'ui.popup.body.giftPremium', 'ui.popup.body.linkQrCode', 'ui.popup.body.payment', 'ui.popup.body.pickUser', 'ui.popup.body.reportAd', 'ui.popup.body.sendGift', 'ui.popup.body.stars', 'ui.popup.body.stickers', 'ui.popup.body.storyViewers', 'ui.popups.close', 'ui.popups.title', 'ui.premium.section.optionsForm', 'ui.premium.section.sponsoredToggle', 'ui.profile.actions.edit', 'ui.profile.actions.menu', 'ui.profile.closeButton', 'ui.profile.field.bio', 'ui.profile.field.phone', 'ui.profile.field.username', 'ui.richMessageInput.topbar.expand', 'ui.richMessageInput.topbar.redo', 'ui.richMessageInput.topbar.undo', 'ui.rtmp.action.copyKey', 'ui.rtmp.action.copyUrl', 'ui.rtmp.action.revoke', 'ui.settings.devices', 'ui.settings.domains', 'ui.settings.language', 'ui.settings.pluginCenter', 'ui.settings.section.premium', 'ui.settings.section.wallet', 'ui.settings.shortcuts', 'ui.settings.subtabs.account', 'ui.settings.subtabs.data', 'ui.settings.tab.activeSessions', 'ui.settings.tab.chatBackground', 'ui.settings.tab.data', 'ui.settings.tab.editProfile', 'ui.settings.tab.experimental', 'ui.settings.tab.folders', 'ui.settings.tab.general', 'ui.settings.tab.language', 'ui.settings.tab.notifications', 'ui.settings.tab.passkeys', 'ui.settings.tab.powerSaving', 'ui.settings.tab.privacy', 'ui.settings.tab.privacyMessages', 'ui.settings.tab.quickReaction', 'ui.settings.tab.shortcuts', 'ui.settings.tab.speakers', 'ui.settings.tab.stickers', 'ui.settings.tab.twoStep', 'ui.settings.tab.webSessions', 'ui.settings.versionButton', 'ui.sidebar.action.emojiStatus', 'ui.sidebar.action.lock', 'ui.sidebar.action.newsToggle', 'ui.sidebar.action.tools', 'ui.sidebar.action.update', 'ui.sidebar.menu.discovery', 'ui.sidebar.menu.main', 'ui.sidebar.newChatButton', 'ui.sidebar.section.help', 'ui.stories.albumMenu.addStories', 'ui.stories.albumMenu.copyLink', 'ui.stories.albumMenu.delete', 'ui.stories.albumMenu.rename', 'ui.stories.albumMenu.reorder', 'ui.stories.viewer.action.album', 'ui.stories.viewer.action.delete', 'ui.stories.viewer.action.pin', 'ui.stories.viewer.action.settings', 'ui.stories.viewer.action.speed', 'ui.stories.viewer.action.unpin', 'ui.theme.tokens', 'ui.wallet.header.back', 'ui.wallet.header.close', 'ui.wallet.menu.apps', 'ui.wallet.menu.currency', 'ui.wallet.menu.keys', 'ui.wallet.menu.passcode', 'ui.wallet.menu.whatIsWallet', 'ui.wallet.section.actions', 'ui.wallet.section.earnings', 'ui.wallet.section.parked'];

function createFakeScope() {
  const sent: any[] = [];
  const scope: any = {
    sent,
    managers: {
      appMessagesManager: {
        sendText: vi.fn(async (options: any) => {
          sent.push(options);
          return {ok: true};
        }),
        getHistory: vi.fn(async () => ['history']),
        getMessageByPeer: vi.fn(async () => null),
        editMessage: vi.fn(async (options: any) => ({edited: options})),
        deleteMessages: vi.fn(async (peerId: any, mids: number[]) => ({peerId, mids})),
        forwardMessages: vi.fn(async (options: any) => ({forwarded: options})),
        readHistory: vi.fn(() => true)
      },
      appChatsManager: {
        getChat: vi.fn(async (chatId: any) => ({chatId})),
        hasChat: vi.fn(() => true)
      },
      appUsersManager: {
        getUser: vi.fn(async (userId: any) => ({userId}))
      },
      appStateManager: {
        getState: vi.fn(() => ({settings: {theme: 'day'}})),
        setByKey: vi.fn(async () => true)
      },
      appAccountManager: {},
      apiManager: {
        invokeApi: vi.fn(async (method: string, ...args: any[]) => ({method, args}))
      },
      apiFileManager: {},
      appDocsManager: {}
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEventSingle: vi.fn(),
    dispatchEvent: vi.fn(),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}})),
    getMyId: vi.fn(() => 42),
    getPremium: vi.fn(() => true)
  };
  return scope;
}

let activeHosts: TwebPluginHost[] = [];

type HostPluginEntry = BuiltinPlugin | [BuiltinPlugin, ServiceVisibility | undefined];

function createHost(plugins: HostPluginEntry[], options: Record<string, any> = {}) {
  const scope = options.scope ?? createFakeScope();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope,
    ...options
  });
  for(const entry of plugins) {
    if(Array.isArray(entry)) host.registerPlugin(entry[0], entry[1]);
    else host.registerPlugin(entry);
  }
  activeHosts.push(host);
  return {host, scope};
}

function noopPlugin(id: string, visibility: ServiceVisibility | undefined, extra: Record<string, any> = {}): BuiltinPlugin {
  return {
    manifest: {
      id,
      name: `Test ${id}`,
      version: '1.0.0',
      visibility,
      order: 200,
      ...extra
    },
    component: {
      name: id,
      inject: extra.inject ?? [],
      apply(_ctx: any) {}
    }
  };
}

function planPlugin(id: string, manifest: Record<string, any> = {}, extra: Record<string, any> = {}): PluginPlanDescriptor {
  return {
    manifest: {
      id,
      name: id,
      version: '1.0.0',
      ...manifest
    },
    ...extra
  };
}

function readPlan(plan: ResolvedPluginPlan): ResolvedPluginPlan {
  return plan;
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

describe('P1.5 service visibility tiers', () => {
  it('classifies the nine domain services, legacy bridge and external kernel APIs', () => {
    for(const definition of APP_SERVICE_DEFINITIONS) {
      expect(definition.visibility).toBe('trusted');
      expect(getServiceVisibility(definition.token)).toBe('trusted');
    }
    for(const token of APP_SERVICE_TOKENS) {
      expect(getServiceVisibility(token)).toBe('trusted');
    }
    for(const token of [
      'app.rootScope', 'app.managers', 'app.events', 'app.lang', 'app.peers',
      'app.stickers', 'app.notifications', 'app.calls', 'app.stories', 'app.theme', 'app.drafts',
      'tg.rootScope', 'tg.managers', 'tg.events', 'tg.lang',
      'pluginManager', 'events', 'reflect'
    ]) {
      expect(getServiceVisibility(token)).toBe('internal');
    }
    expect(getServiceVisibility('messageRenderers')).toBe('external');
    expect(getServiceVisibility('a2ui')).toBe('external');
    expect(getServiceVisibility('custom.unknown.service')).toBe('trusted');
    expect(getServiceVisibility('custom.unknown.service', {'custom.unknown.service': 'external'})).toBe('external');
    expect(getServiceVisibility('app.managers', {'app.managers': 'external'})).toBe('external');

    expect(isServiceVisibility('internal')).toBe(true);
    expect(isServiceVisibility('trusted')).toBe(true);
    expect(isServiceVisibility('external')).toBe(true);
    expect(isServiceVisibility('root')).toBe(false);

    const listed = listServiceVisibilities({'custom.service': 'internal'});
    expect(listed['app.messages']).toBe('trusted');
    expect(listed['app.managers']).toBe('internal');
    expect(listed['messageRenderers']).toBe('external');
    expect(listed['custom.service']).toBe('internal');
  });

  it('applies the visibility matrix and rejects external access with a clear PluginVisibilityError', () => {
    expect(isServiceVisibleTo('internal', 'internal')).toBe(true);
    expect(isServiceVisibleTo('internal', 'trusted')).toBe(false);
    expect(isServiceVisibleTo('internal', 'external')).toBe(false);
    expect(isServiceVisibleTo('trusted', 'internal')).toBe(true);
    expect(isServiceVisibleTo('trusted', 'trusted')).toBe(true);
    expect(isServiceVisibleTo('trusted', 'external')).toBe(false);
    expect(isServiceVisibleTo('external', 'internal')).toBe(true);
    expect(isServiceVisibleTo('external', 'trusted')).toBe(true);
    expect(isServiceVisibleTo('external', 'external')).toBe(true);

    expect(stricterVisibility('internal', 'external')).toBe('external');
    expect(stricterVisibility('trusted', 'internal')).toBe('trusted');
    expect(effectivePluginVisibility('external', 'internal')).toBe('external');
    expect(effectivePluginVisibility('internal', 'external')).toBe('external');
    expect(effectivePluginVisibility('internal', 'internal')).toBe('internal');

    const external = {id: 'ext.demo', visibility: 'external' as const};
    const internalDenied = checkServiceAccess(external, 'app.managers');
    expect(internalDenied.allowed).toBe(false);
    expect(internalDenied.error).toBeInstanceOf(PluginVisibilityError);
    expect(internalDenied.error!.code).toBe('VISIBILITY_SERVICE_DENIED');
    expect(internalDenied.error!.message).toContain('ext.demo');
    expect(internalDenied.error!.message).toContain('external');
    expect(internalDenied.error!.message).toContain('app.managers');
    expect(internalDenied.error!.message).toContain('internal');
    expect(internalDenied.error!.message).toMatch(/requires internal visibility/);

    const trustedDenied = checkServiceAccess(external, APP_MESSAGES);
    expect(trustedDenied.allowed).toBe(false);
    expect(trustedDenied.error!.message).toContain('app.messages');

    expect(checkServiceAccess(external, 'messageRenderers').allowed).toBe(true);
    expect(checkServiceAccess({id: 'trusted.x', visibility: 'trusted'}, APP_MESSAGES).allowed).toBe(true);
    expect(checkServiceAccess({id: 'trusted.x', visibility: 'trusted'}, 'app.managers').allowed).toBe(false);
    expect(checkServiceAccess({id: 'internal.x', visibility: 'internal'}, 'app.managers').allowed).toBe(true);

    const provideDenied = checkServiceAccess(external, APP_MESSAGES, undefined, 'provide');
    expect(provideDenied.allowed).toBe(false);
    expect(provideDenied.error!.code).toBe('VISIBILITY_PROVIDE_DENIED');
    expect(provideDenied.error!.message).toMatch(/cannot provide service/);

    expect(() => {
      const result = checkServiceAccess(external, 'app.managers');
      if(!result.allowed) throw result.error;
    }).toThrow(PluginVisibilityError);

    expect(checkVisibilityRequirement('ext.demo', 'internal', 'external')?.code).toBe('VISIBILITY_REQUIREMENT_UNSATISFIED');
    expect(checkVisibilityRequirement('ext.demo', 'internal', 'external')?.message).toMatch(/requires internal visibility but host grants external/);
    expect(checkVisibilityRequirement('ok', 'trusted', 'internal')).toBeUndefined();
    expect(checkVisibilityRequirement('ok', 'external', 'internal')).toBeUndefined();
    expect(checkVisibilityRequirement('ok', 'trusted', 'trusted')).toBeUndefined();
  });
});

describe('P1.5 host visibility enforcement', () => {
  it('rejects external plugins that inject internal or trusted services with clear errors', async () => {
    const internalReader = noopPlugin('ext.internal-reader', 'external', {inject: ['app.managers']});
    const trustedReader = noopPlugin('ext.trusted-reader', 'external', {inject: [APP_MESSAGES]});
    const allowedRenderer = noopPlugin('ext.renderer', 'external', {inject: ['messageRenderers']});
    const trustedConsumer = noopPlugin('trusted.consumer', 'trusted', {inject: [APP_MESSAGES]});

    const {host} = createHost([
      ...BUILTIN_PLUGINS,
      [internalReader, 'external'],
      [trustedReader, 'external'],
      [allowedRenderer, 'external'],
      [trustedConsumer, 'internal']
    ]);
    await host.boot();

    // Builtins keep working and report their tiers.
    for(const plugin of BUILTIN_PLUGINS) {
      expect(host.getPluginInfo(plugin.manifest.id)?.state).toBe('active');
    }
    expect(host.getPluginInfo('app-bridge')?.visibility).toBe('internal');
    expect(host.getPluginInfo('svc.messages')?.visibility).toBe('trusted');
    expect(host.getPluginInfo('markdown')?.visibility).toBe('external');
    expect(host.getPluginInfo('markdown')?.declaredVisibility).toBe('external');

    // Denied external plugins are disabled by the plan and never loaded.
    for(const id of ['ext.internal-reader', 'ext.trusted-reader']) {
      const info = host.getPluginInfo(id)!;
      expect(info.enabled).toBe(false);
      expect(info.state).toBe('disabled');
      expect(info.visibility).toBe('external');
      expect(info.disabledReason).toMatch(/^visibility-denied:/);
    }
    const plan = host.getPlan();
    const deniedDiagnostics = plan.diagnostics.filter((item) => item.code === 'visibility-denied');
    expect(deniedDiagnostics.length).toBeGreaterThanOrEqual(2);
    const managerDiag = deniedDiagnostics.find((item) => item.pluginId === 'ext.internal-reader')!;
    expect(managerDiag.severity).toBe('error');
    expect(managerDiag.message).toContain('ext.internal-reader');
    expect(managerDiag.message).toContain('app.managers');
    expect(managerDiag.message).toContain('external');
    expect(managerDiag.message).toContain('internal');
    expect(managerDiag.message).toMatch(/requires internal visibility/);
    expect(deniedDiagnostics.find((item) => item.pluginId === 'ext.trusted-reader')!.message).toContain(APP_MESSAGES);

    // Explicit runtime enable is rejected with the clear error on the plugin info.
    expect(await host.enable('ext.internal-reader')).toBe(false);
    const failed = host.getPluginInfo('ext.internal-reader')!;
    expect(failed.state).toBe('failed');
    expect(failed.error).toMatch(/Plugin "ext.internal-reader" \(visibility: external\) cannot access service "app\.managers" \(visibility: internal\)/);
    expect(host.getService(APP_MESSAGES)).toBeTruthy();
    expect(host.listServices()).not.toContain('ext.internal-reader');

    // Guarded APIs throw PluginVisibilityError on denied access.
    expect(() => host.getServiceFor('ext.internal-reader', 'app.managers')).toThrow(PluginVisibilityError);
    expect(() => host.getPluginApi('ext.internal-reader').getService('app.managers')).toThrow(/cannot access service "app\.managers"/);
    const check = host.checkServiceAccessFor('ext.internal-reader', 'app.managers');
    expect(check.allowed).toBe(false);
    expect(check.serviceVisibility).toBe('internal');
    expect(check.pluginVisibility).toBe('external');

    // External plugin using only external APIs is active.
    expect(host.getPluginInfo('ext.renderer')?.state).toBe('active');
    expect(host.getServiceFor('ext.renderer', 'messageRenderers')).toBe(host.getMessageRenderers());
    expect(() => host.getServiceFor('ext.renderer', 'app.managers')).toThrow(PluginVisibilityError);

    // Trusted plugin may consume trusted domain services.
    expect(host.getPluginInfo('trusted.consumer')?.state).toBe('active');
    expect(host.getServiceFor('trusted.consumer', APP_MESSAGES)).toBeTruthy();
    expect(() => host.getServiceFor('trusted.consumer', 'app.managers')).toThrow(PluginVisibilityError);

    // Old host.getService(name) remains unrestricted for kernel/test callers.
    expect(host.getService('app.managers')).toBeTruthy();
    expect(() => host.getService('app.managers', 'ext.internal-reader')).toThrow(PluginVisibilityError);
  });

  it('never lets a manifest self-upgrade beyond the host grant and rejects providing privileged services', async () => {
    const selfUpgrade = noopPlugin('ext.self-upgrade', 'internal', {inject: []});
    const externalProvider = noopPlugin('ext.provider', 'external', {provides: [APP_MESSAGES]});
    const trustedProvider: BuiltinPlugin = {
      manifest: {
        id: 'trusted.provider',
        name: 'Trusted Provider',
        version: '1.0.0',
        visibility: 'trusted',
        provides: ['test.trusted.service'],
        order: 200
      },
      component: {
        name: 'trusted.provider',
        inject: [],
        apply(ctx: any) {
          ctx.provide('test.trusted.service', {ok: true});
        }
      }
    };
    const {host} = createHost([
      [selfUpgrade, 'external'],
      [externalProvider, 'external'],
      [trustedProvider, 'internal']
    ]);
    await host.boot();

    const upgradeInfo = host.getPluginInfo('ext.self-upgrade')!;
    expect(upgradeInfo.enabled).toBe(false);
    expect(upgradeInfo.disabledReason).toMatch(/visibility-denied: requires internal, host grants external/);
    const plan = host.getPlan();
    const requirementDiag = plan.diagnostics.find((item) => item.pluginId === 'ext.self-upgrade' && item.code === 'visibility-denied')!;
    expect(requirementDiag.message).toMatch(/requires internal visibility but host grants external/);
    expect(await host.enable('ext.self-upgrade')).toBe(false);
    expect(host.getPluginInfo('ext.self-upgrade')?.error).toMatch(/requires internal visibility but host grants external/);

    const providerInfo = host.getPluginInfo('ext.provider')!;
    expect(providerInfo.enabled).toBe(false);
    expect(providerInfo.disabledReason).toMatch(/visibility-denied: cannot provide "app\.messages"/);
    expect(plan.diagnostics.find((item) => item.pluginId === 'ext.provider')?.message).toMatch(/cannot provide service "app\.messages"/);

    expect(host.getPluginInfo('trusted.provider')?.state).toBe('active');
    expect(host.getService('test.trusted.service')).toBeTruthy();
  });
});

describe('P1.5 ResolvedPluginPlan layers and provenance', () => {
  it('merges manifest/build/profile/bundles/remote/local/session with deep objects and replace-arrays semantics', () => {
    PLUGIN_PROFILES['test-profile'] = {
      plugins: [{id: 'p.core', config: {fromProfile: 'p', nested: {fromProfile: true}}}]
    };
    PLUGIN_BUNDLES['test-bundle'] = {
      plugins: [{id: 'p.core', config: {fromBundle: 'b', nested: {bundle: true}}}]
    };
    try {
      const plugins = [
        planPlugin('p.core', {
          version: '1.2.3',
          visibility: 'trusted',
          required: true,
          order: 5,
          defaultConfig: {
            fromManifest: 'm',
            onlyManifest: true,
            nested: {a: 1, b: 1},
            list: [1, 2]
          }
        }),
        planPlugin('p.opt', {version: '0.4.0', visibility: 'external'}, {grantedVisibility: 'internal', defaultConfig: {x: 1}})
      ];

      const plan = resolvePluginPlan({
        plugins,
        profile: 'test-profile',
        bundles: ['test-bundle'],
        buildDefaults: [
          {id: 'p.core', config: {fromBuild: 'build', nested: {b: 2}, list: [3]}}
        ],
        remoteConfig: [
          {id: 'p.core', config: {fromRemote: 'r', nested: {c: 3}}}
        ],
        localPatch: [
          {id: 'p.core', config: {fromLocal: 'l', nested: {a: 10}, list: [4, 5]}}
        ],
        sessionOverlay: [
          {id: 'p.core', config: {fromSession: 's', nested: {a: 99}, list: [9]}}
        ],
        includeStorage: false,
        includeWindow: false,
        search: ''
      });

      expect(plan.kernelEnabled).toBe(true);
      expect(plan.profile).toBe('test-profile');
      expect(plan.bundles).toEqual(['test-bundle']);
      expect(plan.enabled).toEqual(['p.core', 'p.opt']);
      expect(plan.order).toEqual(['p.core', 'p.opt']);
      expect(plan.versions).toEqual({'p.core': '1.2.3', 'p.opt': '0.4.0'});
      expect(plan.disabled).toEqual({});

      const config = plan.config['p.core'];
      expect(config).toEqual({
        fromManifest: 'm',
        onlyManifest: true,
        nested: {a: 99, b: 2, c: 3, fromProfile: true, bundle: true},
        list: [9],
        fromBuild: 'build',
        fromProfile: 'p',
        fromBundle: 'b',
        fromRemote: 'r',
        fromLocal: 'l',
        fromSession: 's'
      });
      // Arrays are replaced as a whole (no concat), objects deep-merge.
      expect(config.list).toEqual([9]);
      expect(config.nested).toEqual({a: 99, b: 2, c: 3, fromProfile: true, bundle: true});

      const sources = plan.configSources['p.core'];
      expect(sources['fromManifest']).toBe('manifestDefaults');
      expect(sources['onlyManifest']).toBe('manifestDefaults');
      expect(sources['nested.b']).toBe('buildDefaults');
      expect(sources['nested.fromProfile']).toBe('profile');
      expect(sources['nested.bundle']).toBe('bundles');
      expect(sources['nested.c']).toBe('remote');
      expect(sources['nested.a']).toBe('sessionOverlay');
      expect(sources['list']).toBe('sessionOverlay');
      expect(sources['fromBuild']).toBe('buildDefaults');
      expect(sources['fromProfile']).toBe('profile');
      expect(sources['fromBundle']).toBe('bundles');
      expect(sources['fromRemote']).toBe('remote');
      expect(sources['fromLocal']).toBe('localPatch');
      expect(sources['fromSession']).toBe('sessionOverlay');
      expect(plan.plugins['p.core'].configSources).toEqual(sources);
      expect(plan.plugins['p.core'].enabledSource).toBe('buildDefaults');

      expect(plan.layers).toEqual([
        'manifestDefaults',
        'buildDefaults',
        'profile',
        'bundles',
        'remote',
        'localPatch',
        'sessionOverlay',
        'securityPolicy'
      ]);
      // Order follows CONFIG_MERGE_ORDER without duplicates.
      const indices = plan.layers.map((layer) => CONFIG_MERGE_ORDER.indexOf(layer));
      expect([...indices].sort((a, b) => a - b)).toEqual(indices);
      expect(plan.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
      expect(plan.plugins['p.opt'].visibility).toBe('external');
      expect(plan.plugins['p.opt'].declaredVisibility).toBe('external');
      expect(plan.plugins['p.opt'].grantedVisibility).toBe('internal');
    } finally {
      delete PLUGIN_PROFILES['test-profile'];
      delete PLUGIN_BUNDLES['test-bundle'];
    }
  });

  it('keeps merge semantics explicit (deep objects, arrays replace) and tracks leaf sources', () => {
    const target: Record<string, any> = {arr: [1, 2], obj: {a: 1, keep: true}, scalar: 1};
    const sources: Record<string, ConfigSource> = {
      arr: 'manifestDefaults',
      'obj.a': 'manifestDefaults',
      'obj.keep': 'manifestDefaults',
      scalar: 'manifestDefaults'
    };
    mergeConfigWithSources(target, {arr: [3], obj: {b: 2}, scalar: 2, ignored: undefined}, 'bundles', sources);
    expect(target).toEqual({arr: [3], obj: {a: 1, keep: true, b: 2}, scalar: 2});
    expect(sources).toEqual({
      arr: 'bundles',
      'obj.a': 'manifestDefaults',
      'obj.keep': 'manifestDefaults',
      'obj.b': 'bundles',
      scalar: 'bundles'
    });
    mergeConfigWithSources(target, {arr: {not: 'array'}}, 'sessionOverlay', sources);
    expect(target.arr).toEqual({not: 'array'});
    expect(sources.arr).toBeUndefined();
    expect(sources['arr.not']).toBe('sessionOverlay');
  });

  it('supports built-in profiles and bundles and reports unknown profile/bundle diagnostics', () => {
    const catalog = BUILTIN_PLUGINS;
    const base = {
      plugins: catalog,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: ''
    };

    const standard = resolvePluginPlan({...base, profile: 'standard'});
    expect(standard.enabled).toEqual(ALL_BUILTIN_IDS);
    expect(Object.keys(standard.disabled)).toEqual([]);

    const web = resolvePluginPlan({...base, profile: 'web'});
    expect(web.profile).toBe('web');
    expect(web.enabled).toEqual(ALL_BUILTIN_IDS);

    const minimal = resolvePluginPlan({...base, profile: 'minimal'});
    expect(minimal.enabled).toEqual(['app-bridge', ...APP_SERVICE_PLUGIN_IDS]);
    expect(minimal.disabled['markdown']).toBe('config:profile');
    expect(minimal.disabled['latex']).toBe('config:profile');
    expect(minimal.disabled['a2ui']).toBe('config:profile');

    const vanilla = resolvePluginPlan({...base, profile: 'vanilla'});
    expect(vanilla.enabled).toEqual(['app-bridge']);
    expect(vanilla.disabled['svc.messages']).toBe('config:profile');
    expect(vanilla.disabled['markdown']).toBe('config:profile');

    const experimental = resolvePluginPlan({...base, profile: 'experimental'});
    expect(experimental.enabled).toEqual(ALL_BUILTIN_IDS);

    const withBundles = resolvePluginPlan({...base, profile: 'vanilla', bundles: ['core', 'markdown', 'ai-cards']});
    expect(withBundles.bundles).toEqual(['core', 'markdown', 'ai-cards']);
    expect(withBundles.enabled).toEqual(expect.arrayContaining(['app-bridge', ...APP_SERVICE_PLUGIN_IDS, 'markdown', 'a2ui']));
    expect(withBundles.enabled).not.toContain('latex');
    expect(withBundles.plugins['markdown'].enabledSource).toBe('bundles');
    expect(withBundles.plugins['svc.messages'].enabledSource).toBe('bundles');

    const developer = resolvePluginPlan({...base, profile: 'vanilla', bundles: ['developer']});
    expect(developer.enabled).toEqual(['app-bridge', 'latex', 'a2ui']);
    expect(developer.disabled['markdown']).toBe('config:profile');

    const unknownProfile = resolvePluginPlan({...base, profile: 'nope'});
    expect(unknownProfile.diagnostics.find((item) => item.code === 'unknown-profile')?.severity).toBe('error');
    // Falls back to build defaults (all builtins enabled).
    expect(unknownProfile.enabled).toEqual(ALL_BUILTIN_IDS);

    const unknownBundle = resolvePluginPlan({...base, profile: 'vanilla', bundles: ['does-not-exist', 'markdown']});
    expect(unknownBundle.diagnostics.find((item) => item.code === 'unknown-bundle')?.severity).toBe('error');
    // Valid bundles still apply after the unknown one.
    expect(unknownBundle.enabled).toEqual(['app-bridge', 'markdown']);
  });

  it('rejects security-field overrides in config layers and reports invalid config / unknown plugins', () => {
    const plugins = [planPlugin('p.a', {visibility: 'trusted', defaultConfig: {x: 1}})];
    const plan = resolvePluginPlan({
      plugins,
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: '',
      remoteConfig: [
        {id: 'p.a', config: {fromRemote: true}, visibility: 'external', trust: 'internal', permissions: ['message.send']} as any,
        {id: 'ghost', enabled: true} as any
      ],
      localPatch: [
        null as any,
        {id: ''} as any,
        {id: 'p.a', enabled: 'yes'} as any,
        {id: 'p.a', config: 'bad'} as any,
        'invalid-row' as any
      ]
    });

    const codes = plan.diagnostics.map((item) => item.code);
    expect(codes).toContain('security-override-ignored');
    const securityDiags = plan.diagnostics.filter((item) => item.code === 'security-override-ignored');
    expect(securityDiags.map((item) => item.message).join(' ')).toContain('visibility');
    expect(securityDiags.every((item) => item.severity === 'error' && item.layer === 'remote')).toBe(true);

    const unknown = plan.diagnostics.filter((item) => item.code === 'unknown-plugin');
    expect(unknown.length).toBe(1);
    expect(unknown[0].pluginId).toBe('ghost');
    expect(unknown[0].layer).toBe('remote');

    const invalid = plan.diagnostics.filter((item) => item.code === 'invalid-config');
    expect(invalid.length).toBeGreaterThanOrEqual(5);
    expect(invalid.every((item) => item.severity === 'error')).toBe(true);

    // Config values that are valid are still applied; visibility is unchanged.
    expect(plan.config['p.a']).toEqual({x: 1, fromRemote: true});
    expect(plan.plugins['p.a'].declaredVisibility).toBe('trusted');
    expect(plan.plugins['p.a'].visibility).toBe('trusted');
    expect(plan.enabled).toEqual(['p.a']);
    expect(plan.disabled['ghost']).toBeUndefined();
    expect(formatPlanDiagnostics(plan)).toContain('unknown-plugin');
  });

  it('reads local patch from storage, reports malformed JSON and respects includeStorage', () => {
    const plugins = [planPlugin('p.a', {defaultConfig: {x: 1}})];
    const storage = {
      getItem: () => '{not valid json'
    } as any;
    const broken = resolvePluginPlan({
      plugins,
      buildDefaults: [],
      storage,
      includeWindow: false,
      search: ''
    });
    expect(broken.diagnostics.find((item) => item.code === 'invalid-config' && item.layer === 'localPatch')?.severity).toBe('error');
    expect(broken.enabled).toEqual(['p.a']);
    expect(broken.config['p.a']).toEqual({x: 1});

    const ignored = resolvePluginPlan({
      plugins,
      buildDefaults: [],
      storage,
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(ignored.diagnostics.find((item) => item.layer === 'localPatch')).toBeUndefined();

    const workingStorage = {
      getItem: (key: string) => key === 'tweb.plugins.config' ? JSON.stringify([
        {id: 'p.a', enabled: false, config: {x: 2}}
      ]) : null
    } as any;
    const patched = resolvePluginPlan({
      plugins,
      buildDefaults: [],
      storage: workingStorage,
      includeWindow: false,
      search: ''
    });
    expect(patched.enabled).toEqual([]);
    expect(patched.disabled['p.a']).toBe('config:localPatch');
    expect(patched.config['p.a'].x).toBe(2);
    expect(patched.configSources['p.a'].x).toBe('localPatch');
  });

  it('parses legacy object-map config formats and row security fields safely', () => {
    const diagnostics: PluginDiagnostic[] = [];
    const fromMap = parseConfigInput({
      markdown: {breaks: false},
      latex: false,
      a2ui: {enabled: true, config: {priority: 5}},
      bad: 42
    } as any, 'localPatch', diagnostics);
    expect(fromMap).toEqual([
      {id: 'markdown', config: {breaks: false}},
      {id: 'latex', enabled: false},
      {id: 'a2ui', enabled: true, config: {priority: 5}}
    ]);
    expect(diagnostics.filter((item) => item.code === 'invalid-config').length).toBe(1);
    expect(diagnostics[0].pluginId).toBe('bad');
  });
});

describe('P1.5 safe fallback, security policy and URL precedence', () => {
  const base = {
    plugins: BUILTIN_PLUGINS,
    buildDefaults: DEFAULT_PLUGIN_CONFIG,
    includeStorage: false,
    includeWindow: false
  };

  it('keeps required plugins enabled despite config attempts and reports required-overridden', () => {
    const plan = resolvePluginPlan({
      ...base,
      profile: 'standard',
      sessionOverlay: [{id: 'app-bridge', enabled: false}, {id: 'markdown', enabled: false}],
      search: ''
    });
    expect(plan.enabled).toContain('app-bridge');
    expect(plan.enabled).not.toContain('markdown');
    expect(plan.disabled['markdown']).toBe('config:sessionOverlay');
    expect(plan.disabled['app-bridge']).toBeUndefined();
    expect(plan.plugins['app-bridge'].enabledSource).toBe('securityPolicy');
    const diag = plan.diagnostics.find((item) => item.code === 'required-overridden')!;
    expect(diag.severity).toBe('warning');
    expect(diag.pluginId).toBe('app-bridge');
    expect(diag.message).toMatch(/required plugin "app-bridge" cannot be disabled/i);
  });

  it('safe mode disables all optional plugins, keeps required plugins and beats session/URL enables', () => {
    const plan = resolvePluginPlan({
      ...base,
      profile: 'standard',
      sessionOverlay: [{id: 'markdown', enabled: true}],
      search: '?plugins=markdown,a2ui',
      safeMode: true
    });
    expect(plan.kernelEnabled).toBe(true);
    expect(plan.safeMode).toBe(true);
    expect(plan.fallback).toBe('safe-mode');
    expect(plan.enabled).toEqual(['app-bridge']);
    for(const id of ALL_BUILTIN_IDS.filter((item) => item !== 'app-bridge')) {
      expect(plan.disabled[id]).toBe('safe-mode');
    }
    expect(plan.layers).toContain('safeMode');
    expect(plan.layers.indexOf('safeMode')).toBeGreaterThan(plan.layers.indexOf('url'));
    expect(plan.diagnostics.find((item) => item.code === 'safe-mode')?.layer).toBe('safeMode');

    const urlSafe = resolvePluginPlan({...base, profile: 'standard', search: '?plugins=safe'});
    expect(urlSafe.safeMode).toBe(true);
    expect(urlSafe.fallback).toBe('safe-mode');
    expect(urlSafe.enabled).toEqual(['app-bridge']);
    const disabled = urlSafe.disabled['markdown'];
    expect(disabled).toBe('safe-mode');
  });

  it('?plugins=0 is the highest-priority safe fallback and disables even required plugins', () => {
    const plan = resolvePluginPlan({
      ...base,
      profile: 'standard',
      bundles: ['all'],
      sessionOverlay: [{id: 'markdown', enabled: true}],
      safeMode: true,
      search: '?plugins=0'
    });
    expect(plan.kernelEnabled).toBe(false);
    expect(plan.fallback).toBe('plugins=0');
    expect(plan.enabled).toEqual([]);
    expect(plan.order).toEqual([]);
    for(const id of ALL_BUILTIN_IDS) {
      expect(plan.disabled[id]).toBe('plugins=0 (safe fallback)');
      expect(plan.plugins[id].enabled).toBe(false);
    }
    expect(plan.diagnostics.find((item) => item.code === 'plugins-disabled')?.layer).toBe('securityPolicy');
    expect(plan.cycles).toEqual([]);

    const host = new TwebPluginHost({silent: true, buildDefaults: DEFAULT_PLUGIN_CONFIG, includeStorage: false, includeWindow: false, search: '?plugins=0'});
    for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
    activeHosts.push(host);
    return host.boot().then(() => {
      for(const plugin of BUILTIN_PLUGINS) {
        expect(host.getPluginInfo(plugin.manifest.id)?.state).toBe('disabled');
      }
    });
  });

  it('applies URL include/exclude selections after session overlay but before safe mode', () => {
    const excluded = resolvePluginPlan({...base, profile: 'standard', search: '?plugins=-svc.messages,-latex'});
    expect(excluded.disabled['svc.messages']).toBe('config:url');
    expect(excluded.disabled['latex']).toBe('config:url');
    expect(excluded.enabled).toContain('svc.storage');
    expect(excluded.enabled).toContain('markdown');
    expect(excluded.layers).toContain('url');

    const whitelist = resolvePluginPlan({...base, profile: 'standard', search: '?plugins=markdown,svc.messages'});
    expect(whitelist.enabled).toEqual(['app-bridge', 'svc.messages', 'markdown']);
    expect(whitelist.disabled['svc.storage']).toBe('config:url');
    expect(whitelist.diagnostics.find((item) => item.code === 'required-overridden' && item.pluginId === 'app-bridge')).toBeTruthy();

    const unknown = resolvePluginPlan({...base, profile: 'standard', search: '?plugins=markdown,ghost'});
    const diag = unknown.diagnostics.find((item) => item.code === 'unknown-plugin' && item.layer === 'url');
    expect(diag?.pluginId).toBe('ghost');
    expect(diag?.severity).toBe('warning');

    const urlOverSession = resolvePluginPlan({
      ...base,
      profile: 'standard',
      sessionOverlay: [{id: 'svc.messages', enabled: false}],
      search: '?plugins=svc.messages'
    });
    // URL selection sits above session overlay in the merge order.
    expect(urlOverSession.enabled).toContain('svc.messages');
    expect(urlOverSession.plugins['svc.messages'].enabledSource).toBe('url');
    const sessionWins2 = resolvePluginPlan({
      ...base,
      profile: 'standard',
      sessionOverlay: [{id: 'svc.messages', enabled: false}],
      search: '?plugins=1'
    });
    expect(sessionWins2.disabled['svc.messages']).toBe('config:sessionOverlay');
  });
});

describe('P1.5 URL profile selection and host plan debug API', () => {
  it('lets ?profile= select a predefined profile without granting security overrides', () => {
    const plan = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: '?profile=minimal'
    });
    expect(plan.profile).toBe('minimal');
    expect(plan.enabled).toEqual(['app-bridge', ...APP_SERVICE_PLUGIN_IDS]);
    expect(plan.disabled['markdown']).toBe('config:profile');

    const combined = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: '?profile=vanilla&plugins=markdown'
    });
    expect(combined.profile).toBe('vanilla');
    expect(combined.enabled).toEqual(['app-bridge', 'markdown']);

    // An explicit option profile wins over the URL profile.
    const explicit = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      profile: 'standard',
      includeStorage: false,
      includeWindow: false,
      search: '?profile=vanilla'
    });
    expect(explicit.profile).toBe('standard');
    expect(explicit.enabled).toEqual(ALL_BUILTIN_IDS);

    const unknown = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: '?profile=does-not-exist'
    });
    expect(unknown.diagnostics.find((item) => item.code === 'unknown-profile')?.severity).toBe('error');
    expect(unknown.enabled).toEqual(ALL_BUILTIN_IDS);
  });

  it('exposes the resolved plan, diagnostics and visibility through host debug API and supports host safe mode', async () => {
    const {host} = createHost(BUILTIN_PLUGINS, {
      includeStorage: false,
      includeWindow: false,
      search: '?profile=standard'
    });
    await host.boot();
    const api = host.createDebugApi();
    const plan = api.plan();
    expect(plan.enabled).toEqual(ALL_BUILTIN_IDS);
    expect(plan.profile).toBe('standard');
    expect(plan.plugins['svc.messages'].visibility).toBe('trusted');
    expect(plan.plugins['app-bridge'].visibility).toBe('internal');
    expect(plan.plugins['markdown'].visibility).toBe('external');
    expect(api.diagnostics().filter((item: any) => item.severity === 'error')).toEqual([]);
    expect(api.visibility('app.managers')).toBe('internal');
    expect(api.visibility('app.messages')).toBe('trusted');
    expect(api.visibility('messageRenderers')).toBe('external');
    expect(api.serviceVisibilities()['tg.events']).toBe('internal');
    expect(api.eventDomains().map((item: any) => item.domain)).toEqual(['session', 'live', 'cap']);
    expect(api.canAccessService('markdown', 'app.messages').allowed).toBe(false);
    expect(api.canAccessService('svc.messages', 'app.messages').allowed).toBe(true);
    expect(api.canAccessEvent('markdown', 'session/plugin-loaded').allowed).toBe(true);
    expect(api.canAccessEvent('markdown', 'live/before-send').allowed).toBe(false);

    const {host: safeHost} = createHost(BUILTIN_PLUGINS, {
      safeMode: true,
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    await safeHost.boot();
    expect(safeHost.getPlan().safeMode).toBe(true);
    expect(safeHost.getPlan().fallback).toBe('safe-mode');
    expect(safeHost.getPluginInfo('app-bridge')?.state).toBe('active');
    for(const id of ALL_BUILTIN_IDS.filter((item) => item !== 'app-bridge')) {
      expect(safeHost.getPluginInfo(id)?.state).toBe('disabled');
      expect(safeHost.getPluginInfo(id)?.disabledReason).toBe('safe-mode');
    }
  });
});

describe('P1.5 diagnostics, versions and cycles', () => {
  it('reports invalid manifests and still resolves the valid catalog', () => {
    const plan = resolvePluginPlan({
      plugins: [
        planPlugin('p.good'),
        {manifest: {id: 'bad id!', name: 'bad'}},
        planPlugin('p.badmanifest', {
          version: 'not-a-version',
          visibility: 'superuser',
          dependencies: {x: 1},
          provides: 'not-array',
          apiVersion: 5
        }),
        planPlugin('p.good') // duplicate
      ],
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(plan.enabled).toEqual(['p.good']);
    const invalid = plan.diagnostics.filter((item) => item.code === 'invalid-manifest');
    expect(invalid.length).toBeGreaterThanOrEqual(3);
    expect(invalid.some((item) => /manifest\.id/.test(item.message))).toBe(true);
    expect(invalid.some((item) => item.pluginId === 'p.badmanifest' && /invalid version/.test(item.message))).toBe(true);
    expect(invalid.some((item) => item.pluginId === 'p.badmanifest' && /invalid visibility/.test(item.message))).toBe(true);
    expect(invalid.some((item) => /Duplicate plugin id "p\.good"/.test(item.message))).toBe(true);
    expect(plan.disabled['p.badmanifest']).toMatch(/^invalid-manifest:/);
    expect(plan.plugins['p.badmanifest'].enabled).toBe(false);
  });

  it('checks host apiVersion and dependency version ranges', () => {
    const plan = resolvePluginPlan({
      plugins: [
        planPlugin('p.dep', {version: '1.2.0'}),
        planPlugin('p.ok', {version: '1.0.0', apiVersion: '^1.0.0', dependencies: {'p.dep': '^1.0.0'}}),
        planPlugin('p.new-api', {version: '1.0.0', apiVersion: '^2.0.0'}),
        planPlugin('p.wrong-dep', {version: '1.0.0', dependencies: {'p.dep': '^2.0.0'}}),
        planPlugin('p.missing-dep', {version: '1.0.0', dependencies: {'p.ghost': '^1.0.0'}})
      ],
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(plan.enabled).toEqual(['p.dep', 'p.ok']);
    expect(plan.plugins['p.new-api'].disabledReason).toMatch(/^version-mismatch: apiVersion \^2\.0\.0 vs host/);
    expect(plan.disabled['p.new-api']).toContain(PLUGIN_API_VERSION);
    expect(plan.plugins['p.wrong-dep'].disabledReason).toMatch(/^version-mismatch: p\.dep \^2\.0\.0/);
    expect(plan.plugins['p.missing-dep'].disabledReason).toBe('missing-dependency: p.ghost');
    const mismatch = plan.diagnostics.filter((item) => item.code === 'version-mismatch');
    expect(mismatch.length).toBe(2);
    expect(mismatch.map((item) => item.pluginId).sort()).toEqual(['p.new-api', 'p.wrong-dep']);
    expect(plan.diagnostics.find((item) => item.code === 'missing-dependency' && item.pluginId === 'p.missing-dep')?.severity).toBe('error');
  });

  it('disables dependents when an explicit dependency is disabled', () => {
    const plan = resolvePluginPlan({
      plugins: [
        planPlugin('p.dep', {version: '1.0.0'}),
        planPlugin('p.consumer', {version: '1.0.0', dependencies: {'p.dep': '^1.0.0'}})
      ],
      buildDefaults: [],
      sessionOverlay: [{id: 'p.dep', enabled: false}],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(plan.enabled).toEqual([]);
    expect(plan.disabled['p.dep']).toBe('config:sessionOverlay');
    expect(plan.disabled['p.consumer']).toBe('dependency-disabled: p.dep');
    expect(plan.diagnostics.find((item) => item.code === 'missing-dependency' && item.pluginId === 'p.consumer')?.severity).toBe('warning');
  });

  it('detects dependency cycles (explicit, self and service-inject) and disables cycle members', () => {
    const explicit = resolvePluginPlan({
      plugins: [
        planPlugin('a', {version: '1.0.0', dependencies: {b: '^1.0.0'}}),
        planPlugin('b', {version: '1.0.0', dependencies: {a: '^1.0.0'}}),
        planPlugin('c', {version: '1.0.0'})
      ],
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(explicit.cycles.length).toBe(1);
    expect(explicit.cycles[0][0]).toBe(explicit.cycles[0][explicit.cycles[0].length - 1]);
    expect(new Set(explicit.cycles[0])).toEqual(new Set(['a', 'b']));
    expect(explicit.enabled).toEqual(['c']);
    expect(explicit.disabled['a']).toMatch(/^dependency-cycle:/);
    expect(explicit.disabled['b']).toMatch(/^dependency-cycle:/);
    const cycleDiag = explicit.diagnostics.find((item) => item.code === 'dependency-cycle')!;
    expect(cycleDiag.severity).toBe('error');
    expect(cycleDiag.message).toMatch(/Dependency cycle detected: /);

    const self = resolvePluginPlan({
      plugins: [planPlugin('self', {provides: ['svc.self'], inject: ['svc.self']})],
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(self.cycles.length).toBe(1);
    expect(self.cycles[0]).toEqual(['self', 'self']);
    expect(self.disabled['self']).toMatch(/^dependency-cycle:/);

    const serviceCycle = resolvePluginPlan({
      plugins: [
        planPlugin('p.x', {provides: ['svc.x'], inject: ['svc.y']}),
        planPlugin('p.y', {provides: ['svc.y'], inject: ['svc.x']})
      ],
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(serviceCycle.cycles.length).toBe(1);
    expect(new Set(serviceCycle.cycles[0])).toEqual(new Set(['p.x', 'p.y']));
    expect(serviceCycle.enabled).toEqual([]);
    expect(serviceCycle.disabled['p.x']).toMatch(/^dependency-cycle:/);
    expect(serviceCycle.disabled['p.y']).toMatch(/^dependency-cycle:/);
  });

  it('orders enabled plugins topologically by dependencies before manifest order', () => {
    const plan = resolvePluginPlan({
      plugins: [
        planPlugin('p.app', {order: 50, dependencies: {'p.lib': '^1.0.0'}}),
        planPlugin('p.lib', {order: 100}),
        planPlugin('p.free', {order: 1}),
        planPlugin('p.service-consumer', {order: 0, inject: ['svc.provided']}),
        planPlugin('p.service-provider', {order: 90, provides: ['svc.provided']})
      ],
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(plan.order.indexOf('p.lib')).toBeLessThan(plan.order.indexOf('p.app'));
    expect(plan.order.indexOf('p.service-provider')).toBeLessThan(plan.order.indexOf('p.service-consumer'));
    expect(plan.order[0]).toBe('p.free');
    expect(plan.enabled).toEqual(plan.order);
    expect(plan.versions['p.app']).toBe('1.0.0');
  });

  it('validates the semver helper used by manifest version checks', () => {
    expect(parseVersion('1.2.3')).toMatchObject({major: 1, minor: 2, patch: 3});
    expect(parseVersion('v2.0.0-beta.1')).toMatchObject({major: 2, minor: 0, patch: 0, prerelease: 'beta.1'});
    expect(parseVersion('nope')).toBeNull();
    expect(compareVersions('1.2.3', '1.2.4')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('2.0.0-beta', '2.0.0')).toBe(-1);

    expect(satisfiesVersionRange('1.0.0', '^1.0.0')).toBe(true);
    expect(satisfiesVersionRange('1.9.9', '^1.2.3')).toBe(true);
    expect(satisfiesVersionRange('2.0.0', '^1.0.0')).toBe(false);
    expect(satisfiesVersionRange('0.1.5', '^0.1.0')).toBe(true);
    expect(satisfiesVersionRange('0.2.0', '^0.1.0')).toBe(false);
    expect(satisfiesVersionRange('1.2.9', '~1.2.0')).toBe(true);
    expect(satisfiesVersionRange('1.3.0', '~1.2.0')).toBe(false);
    expect(satisfiesVersionRange('1.5.0', '>=1.0.0 <2.0.0')).toBe(true);
    expect(satisfiesVersionRange('2.0.0', '>=1.0.0 <2.0.0')).toBe(false);
    expect(satisfiesVersionRange('3.0.0', '1.0.0 || ^3.0.0')).toBe(true);
    expect(satisfiesVersionRange('1.2.3', '*')).toBe(true);
    expect(satisfiesVersionRange('1.2.3', 'invalid range')).toBe(false);
    expect(isValidRange('^1.2.0')).toBe(true);
    expect(isValidRange('>=1.0.0 <2.0.0 || ^3.0.0')).toBe(true);
    expect(isValidRange('not a range')).toBe(false);
  });
});

describe('P1.5 event domains and guarded event API', () => {
  it('maps canonical and legacy events to domains with visibility boundaries', () => {
    expect(EVENT_DOMAIN_VISIBILITY).toEqual({session: 'external', live: 'trusted', cap: 'internal'});
    expect(getEventDomain('session/plugin-loaded')).toBe('session');
    expect(getEventVisibility('session/plugin-loaded')).toBe('external');
    expect(getEventDomain('live/before-send')).toBe('live');
    expect(getEventVisibility('live/before-send')).toBe('trusted');
    expect(getEventDomain('cap/storage')).toBe('cap');
    expect(getEventVisibility('cap/storage')).toBe('internal');

    const legacyLoaded = getEventDomainInfo('tweb/plugin-loaded');
    expect(legacyLoaded.domain).toBe('session');
    expect(legacyLoaded.visibility).toBe('external');
    expect(legacyLoaded.legacy).toBe(true);
    expect(legacyLoaded.canonical).toBe('session/plugin-loaded');
    const legacyMessage = getEventDomainInfo('tweb/message-action');
    expect(legacyMessage.domain).toBe('live');
    expect(legacyMessage.visibility).toBe('trusted');
    expect(Object.keys(LEGACY_EVENT_DESCRIPTORS)).toContain('tweb/a2ui-action');

    expect(getEventVisibility('custom/unknown')).toBe('internal');
    expect(getEventVisibility('custom/unknown', {'custom/unknown': 'external'})).toBe('external');

    expect(isEventVisibleTo('session/x', 'external')).toBe(true);
    expect(isEventVisibleTo('live/before-send', 'external')).toBe(false);
    expect(isEventVisibleTo('live/before-send', 'trusted')).toBe(true);
    expect(isEventVisibleTo('cap/network', 'trusted')).toBe(false);
    expect(isEventVisibleTo('cap/network', 'internal')).toBe(true);

    const external = {id: 'ext.demo', visibility: 'external' as const};
    expect(checkEventAccess(external, 'session/a2ui-action').allowed).toBe(true);
    const liveDenied = checkEventAccess(external, 'live/before-send', 'on');
    expect(liveDenied.allowed).toBe(false);
    expect(liveDenied.error).toBeInstanceOf(PluginVisibilityError);
    expect(liveDenied.error!.code).toBe('VISIBILITY_EVENT_DENIED');
    expect(liveDenied.error!.message).toContain('live/before-send');
    expect(liveDenied.error!.message).toContain('domain: live');
    expect(liveDenied.error!.message).toMatch(/requires trusted visibility/);
    expect(checkEventAccess(external, 'cap/storage', 'emit').allowed).toBe(false);
    expect(checkEventAccess({id: 'trusted.x', visibility: 'trusted'}, 'live/before-send').allowed).toBe(true);
    expect(checkEventAccess({id: 'trusted.x', visibility: 'trusted'}, 'cap/storage').allowed).toBe(false);
    expect(checkEventAccess({id: 'internal.x', visibility: 'internal'}, 'cap/storage').allowed).toBe(true);

    const domains = listEventDomains();
    expect(domains.map((item) => item.domain)).toEqual(['session', 'live', 'cap']);
    expect(domains.map((item) => item.visibility)).toEqual(['external', 'trusted', 'internal']);
  });

  it('enforces event boundaries through host guarded APIs and plugin APIs', async () => {
    const {host} = createHost([
      noopPlugin('test.ext', 'external'),
      noopPlugin('test.trusted', 'trusted'),
      noopPlugin('test.internal', 'internal')
    ], {buildDefaults: [], includeStorage: false, includeWindow: false, search: ''});
    await host.boot();

    const extApi = host.getPluginApi('test.ext');
    const trustedApi = host.getPluginApi('test.trusted');
    const internalApi = host.getPluginApi('test.internal');

    expect(extApi.visibility).toBe('external');
    expect(trustedApi.visibility).toBe('trusted');
    expect(internalApi.visibility).toBe('internal');

    const received: any[] = [];
    const offSession = extApi.on('session/test-fact', (payload: any) => received.push(['session', payload]));
    host.emit('session/test-fact', {a: 1});
    expect(received).toEqual([['session', {a: 1}]]);
    offSession();
    host.emit('session/test-fact', {a: 2});
    expect(received.length).toBe(1);

    // External plugin cannot listen/emit live or cap events.
    expect(() => extApi.on('live/before-send', () => {})).toThrow(PluginVisibilityError);
    expect(() => extApi.on('live/before-send', () => {})).toThrow(/cannot on event "live\/before-send".*requires trusted visibility/);
    expect(() => extApi.emit('live/message-action', {})).toThrow(/cannot emit event/);
    expect(() => extApi.on('cap/storage', () => {})).toThrow(/requires internal visibility/);
    expect(() => extApi.on('tweb/message-action', () => {})).toThrow(PluginVisibilityError);
    // Legacy session event remains accessible to external plugins.
    expect(extApi.checkEvent('tweb/a2ui-action', 'on').allowed).toBe(true);
    const offLegacy = extApi.on('tweb/a2ui-action', (payload: any) => received.push(['legacy', payload]));
    host.emit('tweb/a2ui-action', {surfaceId: 's'});
    expect(received[received.length - 1]).toEqual(['legacy', {surfaceId: 's'}]);
    offLegacy();

    // Trusted plugin can use live events but not cap events.
    const trustedLive: any[] = [];
    const offTrusted = trustedApi.on('live/test-event', (payload: any) => trustedLive.push(payload));
    trustedApi.emit('live/test-event', {ok: true});
    expect(trustedLive).toEqual([{ok: true}]);
    offTrusted();
    expect(() => trustedApi.on('cap/network', () => {})).toThrow(PluginVisibilityError);

    // Internal plugin can use cap events.
    const capSeen: any[] = [];
    const offCap = internalApi.on('cap/network', (payload: any) => capSeen.push(payload));
    internalApi.emit('cap/network', {url: 'https://example.com'});
    expect(capSeen).toEqual([{url: 'https://example.com'}]);
    offCap();

    const extCheck = host.canAccessEvent('test.ext', 'live/before-send');
    expect(extCheck.allowed).toBe(false);
    expect(extCheck.domain).toBe('live');
    expect(extCheck.eventVisibility).toBe('trusted');
    expect(host.canAccessEvent('test.ext', 'session/anything').allowed).toBe(true);
  });

  it('emits canonical session lifecycle events alongside legacy tweb events', async () => {
    const {host} = createHost([noopPlugin('test.one', 'trusted')], {
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    const legacyLoaded: any[] = [];
    const sessionLoaded: any[] = [];
    const legacyUnloaded: any[] = [];
    const sessionUnloaded: any[] = [];
    host.root.on('tweb/plugin-loaded' as any, (info: any) => legacyLoaded.push(info.id));
    host.root.on('session/plugin-loaded' as any, (info: any) => sessionLoaded.push(info.id));
    host.root.on('tweb/plugin-unloaded' as any, (id: any) => legacyUnloaded.push(id));
    host.root.on('session/plugin-unloaded' as any, (id: any) => sessionUnloaded.push(id));
    await host.boot();
    expect(legacyLoaded).toContain('test.one');
    expect(sessionLoaded).toContain('test.one');
    await host.disable('test.one');
    expect(legacyUnloaded).toContain('test.one');
    expect(sessionUnloaded).toContain('test.one');
  });

  it('runs the live/before-send waterfall for trusted listeners and lets them rewrite or veto messages', async () => {
    const {host, scope} = createHost([], {
      buildDefaults: [],
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    host.registerPlugin(noopPlugin('test.ext', 'external'), 'external');
    host.registerPlugin(noopPlugin('test.trusted', 'trusted'));
    // A minimal app.messages-like service for createMessageActions().sendText.
    const sentService: any = {
      sendText: vi.fn(async (options: any) => {
        scope.sent.push(options);
        return true;
      })
    };
    (host.root as any).provide(APP_MESSAGES, sentService);
    await host.boot();

    expect(() => host.onFor('test.ext', 'live/before-send', () => {})).toThrow(PluginVisibilityError);
    host.onFor('test.trusted', 'live/before-send', (payload: any, next: () => any) => {
      const base = next();
      if(payload.text === 'blocked') return null;
      return {...base, text: `[trusted] ${base.text}`};
    });

    const messageActions: any[] = [];
    host.root.on('tweb/message-action' as any, (payload: any) => messageActions.push(['tweb', payload]));
    host.root.on('live/message-action' as any, (payload: any) => messageActions.push(['live', payload]));

    const actions = host.createMessageActions({message: {peerId: 42}});
    expect(await actions.sendText('hello')).toBe(true);
    expect(scope.sent).toEqual([{peerId: 42, text: '[trusted] hello'}]);
    expect(messageActions.some(([name, payload]) => name === 'tweb' && payload.text === '[trusted] hello')).toBe(true);
    expect(messageActions.some(([name, payload]) => name === 'live' && payload.text === '[trusted] hello')).toBe(true);

    expect(await actions.sendText('blocked')).toBe(false);
    expect(scope.sent.length).toBe(1);
  });
});

describe('P1.5 compatibility with P0/P1 config helpers', () => {
  it('keeps resolvePluginConfig legacy behavior and default builtin profile', () => {
    const rows = resolvePluginConfig({
      includeWindow: false,
      includeStorage: false,
      overrides: [
        {id: 'markdown', disabled: true, config: {breaks: false}},
        {id: 'latex', config: {priority: 99}}
      ],
      search: '?plugins=markdown,a2ui'
    });
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    expect(byId['markdown'].enabled).toBe(true);
    expect(byId['markdown'].config).toEqual({breaks: false});
    expect(byId['latex'].disabled).toBe(true);
    expect(byId['a2ui'].enabled).toBe(true);
    // Legacy applyUrlPluginFilter whitelist keeps only listed rows on.
    expect(byId['app-bridge'].enabled).toBe(false);

    const plan = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: ''
    });
    expect(plan.enabled).toEqual(ALL_BUILTIN_IDS);
    expect(Object.keys(plan.config).sort()).toEqual([...ALL_BUILTIN_IDS].sort());
    expect(plan.versions['markdown']).toBe('0.1.0');
    expect(plan.configSources['markdown'].priority).toBe('manifestDefaults');
  });
});
