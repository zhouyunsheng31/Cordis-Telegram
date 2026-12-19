vi.mock('@lib/richTextProcessor/wrapRichText', () => ({
  default: (text: string) => {
    const fragment = document.createDocumentFragment();
    fragment.append(document.createTextNode(text));
    return fragment;
  }
}));

import {Context} from 'cordis';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {createAppServices} from '@/plugin/services/appBridge';
import {MessageRendererRegistry} from '@/plugin/services/messageRenderers';
import {matchMarkdown, renderMarkdownToFragment} from '@/plugin/plugins/markdown/renderMarkdown';
import {
  matchLatex,
  renderLatexMessage,
  splitMathSegments
} from '@/plugin/plugins/latex';
import {formatA2UIActionMessage} from '@/plugin/plugins/a2ui';
import {parseA2UIPayload} from '@/plugin/plugins/a2ui/protocol';
import {applyUrlPluginFilter, isRowEnabled, resolvePluginConfig} from '@/plugin/config';
import {getPluginUrlSelection, isPluginsEnabled} from '@/plugin/flags';
import {getActivePluginHost, resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';

const EXPECTED_BUILTIN_IDS = [
  'app-bridge',
  'svc.storage',
  'svc.network',
  'svc.state',
  'svc.settings',
  'svc.account',
  'svc.users',
  'svc.chats',
  'svc.messages',
  'svc.files',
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
  'ui.foldersTabs.tab.all',
  'ui.foldersTabs.tab.archive',
  'ui.folderTags.tag.list',
  'ui.folderTags.tag.more',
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
  'ui.wallet.section.parked'
];

function createFakeTelegramScope() {
  const listeners = new Map<string, Set<(...args: any[]) => any>>();
  const sent: any[] = [];
  const dispatched: Array<{name: string; args: any[]}> = [];
  const scope: any = {
    sent,
    dispatched,
    managers: {
      appMessagesManager: {
        sendText: vi.fn(async (options: any) => {
          sent.push(options);
        }),
        getHistory: vi.fn(async () => ['history'])
      },
      appChatsManager: {
        getChat: vi.fn(async (chatId: any) => ({chatId}))
      },
      appStateManager: {
        getState: vi.fn(() => ({settings: {theme: 'day'}})),
        setByKey: vi.fn()
      },
      appThemesManager: {
        getThemes: vi.fn(async () => [])
      },
      apiManager: {
        invokeApi: vi.fn(async (method: string, args: any) => ({method, args}))
      }
    },
    addEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      if(!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    }),
    removeEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      listeners.get(event)?.delete(listener);
    }),
    dispatchEventSingle: vi.fn((name: string, ...args: any[]) => {
      dispatched.push({name, args});
      for(const listener of listeners.get(name) ?? []) listener(...args);
    }),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}}))
  };
  return scope;
}

async function bootHost(options: Record<string, any> = {}) {
  const scope = options.scope ?? createFakeTelegramScope();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope,
    ...options
  });
  for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
  await host.boot();
  return {host, scope};
}

let activeHost: TwebPluginHost | undefined;

beforeEach(() => {
  resetPluginRuntime();
});

afterEach(async () => {
  if(activeHost) {
    await activeHost.dispose();
    activeHost = undefined;
  }
  resetPluginRuntime();
  delete (window as any).temml;
  try {
    localStorage.clear();
  } catch {}
});

describe('Cordis 4 kernel primitives', () => {
  it('supports provide/inject, effect cleanup and dependent unload', async () => {
    const root = new Context();
    const log: string[] = [];

    const provider = {
      name: 'provider',
      apply(ctx: any) {
        ctx.effect(() => () => log.push('provider-effect'));
        ctx.provide('test.greeting', {hello: () => 'hi'});
      }
    };
    const consumer = {
      name: 'consumer',
      inject: ['test.greeting'],
      apply(ctx: any) {
        log.push(`consumer:${ctx.get('test.greeting').hello()}`);
        ctx.effect(() => () => log.push('consumer-effect'));
      }
    };

    const providerFiber = root.use(provider);
    const consumerFiber = root.use(consumer);
    await providerFiber;
    await consumerFiber;
    expect(log).toContain('consumer:hi');
    expect(root.get('test.greeting')).toEqual({hello: expect.any(Function)});

    await providerFiber.dispose();
    expect(log).toContain('provider-effect');
    expect(log).toContain('consumer-effect');
    expect(root.get('test.greeting')).toBeUndefined();
    expect(consumerFiber.state).toBe(0); // pending, waiting for the service again
    await (root as any).fiber?.dispose?.();
  });

  it('implements emit, bail, serial and waterfall semantics', async () => {
    const root = new Context();
    const log: string[] = [];

    root.on('ev' as any, (value: number) => {
      log.push(`a${value}`);
    });
    root.on('ev' as any, (value: number) => {
      log.push(`b${value}`);
    });
    root.emit('ev' as any, 1);
    expect(log).toEqual(['a1', 'b1']);

    root.on('need' as any, (value: number) => (value > 0 ? 'positive' : undefined));
    root.on('need' as any, () => 'fallback');
    expect(root.bail('need' as any, 5)).toBe('positive');
    expect(root.bail('need' as any, -1)).toBe('fallback');

    root.on('serial' as any, async (value: number) => {
      log.push(`s1:${value}`);
      return value > 0 ? 'first' : undefined;
    });
    root.on('serial' as any, async (value: number) => {
      log.push(`s2:${value}`);
      return 'second';
    });
    expect(await root.serial('serial' as any, 2)).toBe('first');
    expect(await root.serial('serial' as any, -2)).toBe('second');

    root.on('compute' as any, (value: number, next: () => number) => next() + 1);
    root.on('compute' as any, (_value: number, next: () => number) => next() * 10);
    expect(root.waterfall('compute' as any, 5, () => 1)).toBe(11);

    await (root as any).fiber?.dispose?.();
  });
});

describe('TwebPluginHost lifecycle and config', () => {
  it('boots all built-in plugins and exposes renderers and services', async () => {
    const {host} = await bootHost();
    activeHost = host;

    const info = host.list();
    expect(info.map((item) => item.id)).toEqual(EXPECTED_BUILTIN_IDS);
    for(const item of info) {
      expect(item.enabled).toBe(true);
      expect(item.state).toBe('active');
    }

    const renderers = host.listRenderers();
    expect(renderers.map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
    expect(renderers.map((renderer) => renderer.priority)).toEqual([100, 90, 80, 70, 60, 55, 40]);

    expect(host.getService('messageRenderers')).toBeTruthy();
    expect(host.getService('app.messages')).toBeTruthy();
    expect(host.listServices()).toEqual(expect.arrayContaining([
      'messageRenderers',
      'pluginManager',
      'app.messages',
      'app.rootScope',
      'tg.events'
    ]));
  });

  it('disables and re-enables a renderer plugin at runtime, reversing effects', async () => {
    const {host} = await bootHost();
    activeHost = host;

    expect(document.querySelector('style[data-tweb-plugin-style="markdown"]')).toBeTruthy();
    expect(host.listRenderers().map((renderer) => renderer.id)).toContain('markdown');

    await host.disable('markdown');
    expect(host.getPluginInfo('markdown')?.state).toBe('disabled');
    expect(host.listRenderers().map((renderer) => renderer.id)).not.toContain('markdown');
    expect(document.querySelector('style[data-tweb-plugin-style="markdown"]')).toBeFalsy();
    const registry = host.getMessageRenderers();
    expect(registry.select({text: '**bold**'})).toBeUndefined();

    await host.enable('markdown');
    expect(host.getPluginInfo('markdown')?.state).toBe('active');
    expect(host.listRenderers().map((renderer) => renderer.id)).toContain('markdown');
    expect(document.querySelector('style[data-tweb-plugin-style="markdown"]')).toBeTruthy();
    expect(registry.select({text: '**bold**'})?.id).toBe('markdown');
  });

  it('honours config tree rows, keeps required plugins on, and allows runtime enable', async () => {
    const scope = createFakeTelegramScope();
    const host = new TwebPluginHost({
      silent: true,
      getRootScope: () => scope,
      config: [
        {id: 'latex', enabled: false},
        {id: 'app-bridge', enabled: false}
      ]
    });
    for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
    await host.boot();
    activeHost = host;

    expect(host.getPluginInfo('latex')?.enabled).toBe(false);
    expect(host.getPluginInfo('markdown')?.state).toBe('active');
    expect(host.getPluginInfo('a2ui')?.state).toBe('active');
    // app-bridge is required: config cannot turn it off during boot
    expect(host.getPluginInfo('app-bridge')?.state).toBe('active');
    expect(host.listRenderers().map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'instant-view', 'markdown', 'quote', 'placeholder']);

    await host.enable('latex');
    expect(host.listRenderers().map((renderer) => renderer.id)).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
  });

  it('unloads dependents when a service-providing plugin is disabled and updates services', async () => {
    const {host} = await bootHost();
    activeHost = host;

    expect(host.getService('app.messages')).toBeTruthy();
    await host.disable('svc.messages');
    expect(host.getService('app.messages')).toBeUndefined();
    expect(host.getPluginInfo('svc.messages')?.state).toBe('disabled');

    await host.enable('svc.messages');
    expect(host.getService('app.messages')).toBeTruthy();
    expect(await host.getService<any>('app.messages').getHistory()).toEqual(['history']);

    // app-bridge now owns the legacy aliases only
    expect(host.getService('app.rootScope')).toBeTruthy();
    await host.disable('app-bridge');
    expect(host.getService('app.rootScope')).toBeUndefined();
    expect(host.getPluginInfo('app-bridge')?.state).toBe('disabled');
    await host.enable('app-bridge');
    expect(host.getService('app.rootScope')).toBeTruthy();
  });

  it('creates the window.__twebPlugins-style debug API', async () => {
    const {host} = await bootHost();
    activeHost = host;
    const api = host.createDebugApi();

    expect(api.list().map((item: any) => item.id)).toContain('markdown');
    expect(api.rendererIds()).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
    expect(api.services('messageRenderers')).toBe(host.getMessageRenderers());
    expect(typeof api.logs(10)).toBe('object');
    expect(api.logs().length).toBeGreaterThan(0);

    expect(await api.disable('latex')).toBe(true);
    expect(api.rendererIds()).toEqual(['a2ui', 'code-highlight', 'instant-view', 'markdown', 'quote', 'placeholder']);
    expect(await api.enable('latex')).toBe(true);
    expect(api.rendererIds()).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'markdown', 'quote', 'placeholder']);
  });

  it('rejects duplicate / invalid plugin manifestations', async () => {
    const host = new TwebPluginHost({silent: true});
    for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
    expect(() => host.registerPlugin(BUILTIN_PLUGINS[0])).toThrow(/duplicate plugin id/i);
    expect(() => host.registerPlugin({manifest: {id: 'bad id!', name: 'x'}, component: {apply() {}}} as any)).toThrow(/manifest\.id/);
    await host.dispose();
  });
});

describe('message renderer registry', () => {
  it('selects by priority, supports unregister and custom renderers', () => {
    const registry = new MessageRendererRegistry();
    const low = registry.register({
      id: 'low',
      priority: 1,
      match: (ctx) => ctx.text.includes('!'),
      render: () => 'low'
    });
    const high = registry.register({
      id: 'high',
      priority: 10,
      match: (ctx) => ctx.text.includes('!'),
      render: () => 'high'
    });

    expect(registry.select({text: 'hello!'})?.id).toBe('high');
    expect(registry.render({text: 'hello!'})?.rendererId).toBe('high');
    expect(registry.select({text: 'hello'})).toBeUndefined();
    expect(() => registry.register({id: 'high', render: () => ''})).toThrow(/duplicate/);

    high();
    expect(registry.list().map((renderer) => renderer.id)).toEqual(['low']);
    expect(registry.select({text: 'hello!'})?.id).toBe('low');
    low();
    expect(registry.list()).toEqual([]);
  });

  it('falls through renderers that decline by returning undefined', () => {
    const registry = new MessageRendererRegistry();
    registry.register({id: 'decline', priority: 10, render: () => undefined});
    registry.register({id: 'accept', priority: 1, render: (ctx) => `ok:${ctx.text}`});
    expect(registry.render({text: 'x'})?.rendererId).toBe('accept');
  });
});

describe('Markdown plugin', () => {
  it('matches markdown syntax and renders safe DOM', () => {
    expect(matchMarkdown('# Title')).toBe(true);
    expect(matchMarkdown('**bold**')).toBe(true);
    expect(matchMarkdown('plain hello')).toBe(false);

    const fragment = renderMarkdownToFragment(
      '# Title\n\n**bold** and *italic* with [safe](https://example.com) and [bad](javascript:alert(1))\n\n- one\n- two\n\n```js\nconst x = 1;\n```\n\n<script>alert(1)</script>'
    );
    const container = document.createElement('div');
    container.appendChild(fragment);

    expect(container.querySelector('h1')?.textContent).toBe('Title');
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('italic');
    expect(container.querySelectorAll('li').length).toBe(2);
    expect(container.querySelector('pre code')?.textContent).toBe('const x = 1;');

    const anchors = [...container.querySelectorAll('a')];
    expect(anchors.length).toBe(1);
    expect(anchors[0].getAttribute('href')).toBe('https://example.com');
    expect(anchors[0].getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(anchors[0].getAttribute('target')).toBe('_blank');

    // Raw HTML is never parsed; it stays a text node.
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('renders the markdown renderer via the host registry', async () => {
    const {host} = await bootHost();
    activeHost = host;
    const result = host.getMessageRenderers().render({text: '## Hello\n\n**world**'});
    expect(result?.rendererId).toBe('markdown');
    const container = document.createElement('div');
    container.appendChild(result!.output as Node);
    expect(container.querySelector('h2')?.textContent).toBe('Hello');
    expect(container.querySelector('strong')?.textContent).toBe('world');
  });
});

describe('LaTeX plugin', () => {
  it('splits inline, display, fenced and escaped math segments', () => {
    const segments = splitMathSegments('Energy $E=mc^2$ and $$a+b$$ plus \\(x\\)\n```latex\n\\frac{1}{2}\n```');
    const maths = segments.filter((segment) => segment.type === 'math') as Array<Extract<typeof segments[number], {type: 'math'}>>;
    expect(maths.map((segment) => segment.source)).toEqual(['E=mc^2', 'a+b', 'x', '\\frac{1}{2}']);
    expect(maths.map((segment) => segment.display)).toEqual([false, true, false, true]);

    expect(matchLatex('$5 and $10')).toBe(false);
    expect(matchLatex('$x$')).toBe(true);
    expect(matchLatex('plain text')).toBe(false);
  });

  it('renders math with an injected Temml loader and keeps source fallback', async () => {
    const rendered: any[] = [];
    const fakeTemml = {
      render: vi.fn((source: string, element: HTMLElement, options: any) => {
        rendered.push({source, options});
        element.textContent = `TEX:${source}`;
      })
    };
    const element = renderLatexMessage('before $x+1$ after $$y$$', {
      loadTemml: async () => fakeTemml
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(element.classList.contains('tweb-latex')).toBe(true);
    expect(element.querySelectorAll('.tweb-math').length).toBe(2);
    expect(rendered[0].source).toBe('x+1');
    expect(rendered[0].options.displayMode).toBe(false);
    expect(rendered[0].options.maxNodes).toBe(4000);
    expect(rendered[0].options.maxExpandTokens).toBe(100000);
    expect(rendered[1].source).toBe('y');
    expect(rendered[1].options.displayMode).toBe(true);
    expect(element.querySelector('.tweb-math--display')?.textContent).toBe('TEX:y');
  });

  it('uses window.temml through the default loader and is selected by the host', async () => {
    (window as any).temml = {
      render: vi.fn((source: string, element: HTMLElement) => {
        element.textContent = `OK:${source}`;
      })
    };
    const {host} = await bootHost();
    activeHost = host;
    const result = host.getMessageRenderers().render({text: 'formula $a^2$'});
    expect(result?.rendererId).toBe('latex');
    await Promise.resolve();
    await Promise.resolve();
    const element = result!.output as HTMLElement;
    expect(element.className).toContain('tweb-latex');
    expect(element.querySelector('.tweb-math')?.textContent).toBe('OK:a^2');
  });
});

describe('A2UI plugin', () => {
  const payload = {
    a2ui: {
      version: 'v1.0',
      surfaceId: 'surface-1',
      messages: [
        {
          createSurface: {
            surfaceId: 'surface-1',
            catalogId: 'loom.basic.v1',
            dataModel: {name: 'Ada', count: 3},
            components: [
              {id: 'root', component: 'Column', children: ['title', 'subtitle', 'confirm']},
              {id: 'title', component: 'Heading', text: 'Hello **Ada**'},
              {id: 'subtitle', component: 'Text', text: {'@path': '/name'}},
              {id: 'confirm', component: 'Button', text: 'Confirm', action: {event: {name: 'confirm', context: {name: {'@path': '/name'}}}}}
            ]
          }
        }
      ]
    }
  };
  const payloadText = '```a2ui\n' + JSON.stringify(payload) + '\n```';

  it('parses v1.0 envelopes and fences', () => {
    const parsed = parseA2UIPayload(payloadText);
    expect(parsed?.surfaceId).toBe('surface-1');
    expect(parsed?.ops.length).toBe(1);
    expect(parseA2UIPayload('not a2ui')).toBeNull();
    expect(parseA2UIPayload('```a2ui\n{bad json\n```')).toBeNull();
  });

  it('wins priority over markdown, renders components and sends actions back', async () => {
    const {host} = await bootHost();
    activeHost = host;

    const receivedActions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (actionPayload: any) => receivedActions.push(actionPayload));

    const sendText = vi.fn(async () => true);
    const rendered = host.getMessageRenderers().render({
      text: payloadText,
      messageId: '10:20',
      actions: {sendText}
    });
    expect(rendered?.rendererId).toBe('a2ui');
    const output = rendered!.output as {node: HTMLElement; dispose: () => void};
    document.body.appendChild(output.node);

    expect(output.node.querySelector('.a2ui-surface')).toBeTruthy();
    expect(output.node.querySelector('h2.a2ui-heading')?.textContent).toBe('Hello **Ada**');
    expect(output.node.querySelectorAll('.a2ui-text')[0]?.textContent).toBe('Ada');
    expect(output.node.querySelector('script')).toBeNull();

    const button = output.node.querySelector('button.a2ui-btn') as HTMLButtonElement;
    expect(button).toBeTruthy();
    button.click();
    await Promise.resolve();

    expect(sendText).toHaveBeenCalledWith(
      formatA2UIActionMessage({
        surfaceId: 'surface-1',
        catalogId: 'loom.basic.v1',
        name: 'confirm',
        context: {name: 'Ada'},
        origin: 'user',
        messageId: '10:20'
      }),
      expect.objectContaining({source: 'a2ui', surfaceId: 'surface-1', action: 'confirm'})
    );
    expect(receivedActions.length).toBe(1);
    expect(receivedActions[0]).toMatchObject({
      surfaceId: 'surface-1',
      name: 'confirm',
      context: {name: 'Ada'},
      origin: 'user'
    });

    const a2uiService = host.getService<any>('a2ui');
    expect(a2uiService.listSurfaces().map((surface: any) => surface.surfaceId)).toEqual(['surface-1']);
    expect(a2uiService.updateSurfaceData('surface-1', {'/name': 'Grace'})).toBe(true);
    expect(output.node.textContent).toContain('Grace');

    output.dispose();
    document.body.removeChild(output.node);
  });

  it('falls through to markdown when a2ui payload is invalid', async () => {
    const {host} = await bootHost();
    activeHost = host;
    const result = host.getMessageRenderers().render({text: '**just markdown**'});
    expect(result?.rendererId).toBe('markdown');
  });
});

describe('app service bridge', () => {
  it('lazily proxies managers and events to rootScope', async () => {
    const scope = createFakeTelegramScope();
    let currentScope: any = undefined;
    const services = createAppServices(() => currentScope);

    // Before rootScope exists, calls resolve to undefined instead of throwing.
    expect(await services['app.messages'].getHistory()).toBeUndefined();

    currentScope = scope;
    expect(await services['app.messages'].getHistory()).toEqual(['history']);
    expect(services['app.messages'].__managerName).toBe('appMessagesManager');
    expect(scope.managers.appMessagesManager.getHistory).toHaveBeenCalled();

    await services['app.messages'].sendText({peerId: 42, text: 'hi'});
    expect(scope.sent).toEqual([{peerId: 42, text: 'hi'}]);

    expect(await services['app.chats'].getChat(7)).toEqual({chatId: 7});
    expect(services['app.settings'].getAll()).toEqual({settings: {theme: 'day'}});
    expect(services['app.network'].getConnectionStatus()).toEqual({main: {state: 'online'}});

    const listener = vi.fn();
    const off = services['app.events'].on('message_new', listener);
    expect(services['app.events'].emit('message_new', {id: 1})).toBe(true);
    expect(listener).toHaveBeenCalledWith({id: 1});
    off();
    services['app.events'].emit('message_new', {id: 2});
    expect(listener).toHaveBeenCalledTimes(1);

    const storage = services['app.storage'];
    expect(storage.setJSON('demo', {a: 1})).toBe(true);
    expect(storage.getJSON('demo')).toEqual({a: 1});
    expect(storage.remove('demo')).toBe(true);
    expect(storage.get('demo')).toBeUndefined();

    expect(services['app.rootScope']).toBeTruthy();
    expect(services['tg.events']).toBeTruthy();
  });
});

describe('browser boot entry', () => {
  it('boots from boot.ts, exposes window.__twebPlugins and shuts down cleanly', async () => {
    const {bootTwebPlugins, resetPluginBootForTests, shutdownTwebPlugins} = await import('@/plugin/boot');
    resetPluginBootForTests();
    const scope = createFakeTelegramScope();
    const host = await bootTwebPlugins({
      silent: true,
      config: [{id: 'markdown', enabled: false}],
      getRootScope: () => scope
    });
    activeHost = host;
    expect(host).toBeTruthy();
    expect(getActivePluginHost()).toBe(host);
    expect((window as any).__twebPlugins).toBeTruthy();
    expect((window as any).__twebPlugins.rendererIds()).toEqual(['a2ui', 'code-highlight', 'latex', 'instant-view', 'quote', 'placeholder']);
    expect((window as any).__twebPlugins.list().map((item: any) => item.id)).toEqual(EXPECTED_BUILTIN_IDS);

    await shutdownTwebPlugins();
    expect(getActivePluginHost()).toBeUndefined();
    expect((window as any).__twebPlugins).toBeUndefined();
    activeHost = undefined;
    resetPluginBootForTests();
  });
});

describe('flags and config tree', () => {
  it('parses URL flags for plugin enablement and selection', () => {
    expect(isPluginsEnabled('?foo=1')).toBe(true);
    expect(isPluginsEnabled('?plugins=0')).toBe(false);
    expect(isPluginsEnabled('?plugins=off')).toBe(false);
    expect(getPluginUrlSelection('?plugins=markdown,a2ui')).toEqual(['markdown', 'a2ui']);
    expect(getPluginUrlSelection('?plugins=1')).toBeNull();
    expect(getPluginUrlSelection('?plugins=0')).toEqual([]);
  });

  it('merges defaults, overrides and URL filter', () => {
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
    expect(isRowEnabled(byId['markdown'])).toBe(true); // URL filter re-enables listed plugin
    expect(isRowEnabled(byId['latex'])).toBe(false);
    expect(isRowEnabled(byId['a2ui'])).toBe(true);
    expect(byId['markdown'].config).toEqual({breaks: false});
    expect(byId['latex'].config).toEqual({priority: 99});

    const filtered = applyUrlPluginFilter(rows, '?plugins=markdown');
    expect(filtered.filter(isRowEnabled).map((row) => row.id)).toEqual(['markdown']);
  });
});

describe('tweb SolidMessageTextBody integration', () => {
  it('renders through the plugin chain and falls back when the plugin is disabled', async () => {
    const {host} = await bootHost();
    activeHost = host;
    setActivePluginHost(host);

    const {createSolidMessageText} = await import('@components/chat/bubbleParts/solidMessageText');
    const element = document.createElement('div');
    document.body.appendChild(element);
    const controller = createSolidMessageText(element, {
      sourceRevision: 1,
      source: {_: 'textWithEntities', text: '# Hi\n\n**bold**', entities: []},
      phase: 'final'
    }, {message: () => ({peerId: 1, mid: 2}) as any});

    expect(element.querySelector('.tweb-plugin-message[data-plugin-renderer="markdown"]')).toBeTruthy();
    expect(element.querySelector('h1')?.textContent).toBe('Hi');
    expect(element.querySelector('strong')?.textContent).toBe('bold');

    await host.disable('markdown');
    expect(element.querySelector('.tweb-plugin-message')).toBeNull();
    expect(element.textContent).toContain('# Hi');

    controller.dispose();
    element.remove();
  });
});

describe('message renderer Solid mount', () => {
  it('mounts a plugin renderer, updates and cleans up on runtime disable', async () => {
    const {host} = await bootHost();
    activeHost = host;
    setActivePluginHost(host);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const {render} = await import('solid-js/web');
    const {PluginMessageMount} = await import('@/plugin/tweb/PluginMessageMount');

    const markdown = host.getMessageRenderers().list().find((renderer) => renderer.id === 'markdown')!;
    const dispose = render(() => (
      <PluginMessageMount
        renderer={markdown}
        text={() => '# Hello\n\n**plugin**'}
        class="content"
      />
    ), container);

    expect(container.querySelector('.tweb-plugin-message[data-plugin-renderer="markdown"]')).toBeTruthy();
    expect(container.querySelector('h1')?.textContent).toBe('Hello');
    expect(container.querySelector('strong')?.textContent).toBe('plugin');

    dispose();
    container.remove();
    expect(getActivePluginHost()).toBe(host);
  });
});
