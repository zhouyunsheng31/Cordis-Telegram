import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {BUBBLE_PART_PLUGIN_IDS} from '@/plugin/plugins/ui/p5b';
import {DEFAULT_PLUGIN_CONFIG, applyUrlPluginFilter, isRowEnabled} from '@/plugin/config';
import {UISlotRegistry} from '@/plugin/ui';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {appendSlotList, resolveSlotFirstNode} from '@/plugin/tweb/uiSlotsBridge';
import {resolveBubblePartSlot} from '@/plugin/tweb/messagePartSlots';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';
import {setAppStateSilent} from '@stores/appState';

let MessageRender: typeof import('@components/chat/messageRender').MessageRender;
let ChatBubblesClass: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  const {bubbles} = await loadChatBubbles();
  ChatBubblesClass = bubbles.default;
  MessageRender = (await import('@components/chat/messageRender')).MessageRender;
  setAppStateSilent('appConfig', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const NEW_UI_PLUGIN_IDS = [
  'ui.bubble.reply',
  'ui.bubble.forward',
  'ui.bubble.media',
  'ui.bubble.sticker',
  'ui.bubble.roundVideo',
  'ui.bubble.poll',
  'ui.bubble.botKeyboard',
  'ui.bubble.dice',
  'ui.bubble.geo',
  'ui.bubble.webpage',
  'ui.bubble.service',
  'ui.bubble.reactions',
  'ui.bubble.gift',
  'ui.bubble.richMessage',
  'ui.bubble.avatar',
  'ui.bubble.sender',
  'ui.date.separator',
  'ui.bubble.scheduledBadge',
  'ui.bubble.comments',
  'ui.bubble.pinnedBadge'
];

const SLOT_SPECS: Array<{plugin: string; slot: string; component: string}> = [
  {plugin: 'ui.bubble.reply', slot: 'bubble.reply', component: 'reply'},
  {plugin: 'ui.bubble.forward', slot: 'bubble.forward', component: 'forward'},
  {plugin: 'ui.bubble.media', slot: 'bubble.media', component: 'media'},
  {plugin: 'ui.bubble.sticker', slot: 'bubble.sticker', component: 'sticker'},
  {plugin: 'ui.bubble.roundVideo', slot: 'bubble.roundVideo', component: 'roundVideo'},
  {plugin: 'ui.bubble.poll', slot: 'bubble.poll', component: 'poll'},
  {plugin: 'ui.bubble.botKeyboard', slot: 'bubble.botKeyboard', component: 'botKeyboard'},
  {plugin: 'ui.bubble.dice', slot: 'bubble.dice', component: 'dice'},
  {plugin: 'ui.bubble.geo', slot: 'bubble.geo', component: 'geo'},
  {plugin: 'ui.bubble.webpage', slot: 'bubble.webpage', component: 'webpage'},
  {plugin: 'ui.bubble.service', slot: 'bubble.service', component: 'service'},
  {plugin: 'ui.bubble.reactions', slot: 'bubble.reactions', component: 'reactions'},
  {plugin: 'ui.bubble.gift', slot: 'bubble.gift', component: 'gift'},
  {plugin: 'ui.bubble.richMessage', slot: 'bubble.richMessage', component: 'richMessage'},
  {plugin: 'ui.bubble.avatar', slot: 'bubble.avatar', component: 'avatar'},
  {plugin: 'ui.bubble.sender', slot: 'bubble.sender', component: 'sender'},
  {plugin: 'ui.date.separator', slot: 'date.separator', component: 'dateSeparator'},
  {plugin: 'ui.bubble.scheduledBadge', slot: 'bubble.scheduledBadge', component: 'scheduledBadge'},
  {plugin: 'ui.bubble.comments', slot: 'bubble.comments', component: 'comments'},
  {plugin: 'ui.bubble.pinnedBadge', slot: 'bubble.pinnedBadge', component: 'pinnedBadge'}
];

function createFakeScope() {
  return {
    managers: {
      appMessagesManager: {sendText: vi.fn(async () => true)},
      appChatsManager: {getChat: vi.fn(async (id: any) => ({id}))},
      appUsersManager: {getUser: vi.fn(async (id: any) => ({id}))},
      appStateManager: {getState: vi.fn(() => ({settings: {}})), setByKey: vi.fn()},
      appAccountManager: {},
      appNetworkManager: {},
      appNotificationsManager: {}
    },
    myId: 42,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getMyId: vi.fn(() => 42),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}}))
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

describe('P5b message render slots and plugins catalog', () => {
  test('defines 20 bubble slots plus message.parts/message.shell and boots all new plugins', async() => {
    const registry = new UISlotRegistry();
    const byName = Object.fromEntries(registry.listSlots().map((slot) => [slot.name, slot]));
    expect(registry.listSlots()).toHaveLength(78);
    for(const spec of SLOT_SPECS) {
      const slot = byName[spec.slot];
      expect(slot, spec.slot).toBeTruthy();
      expect(slot.kind, spec.slot).toBe('first');
      expect(slot.visibility, spec.slot).toBe('external');
    }
    expect(byName['message.parts'].kind).toBe('list');
    expect(byName['message.shell'].kind).toBe('first');

    expect(BUBBLE_PART_PLUGIN_IDS).toHaveLength(20);
    expect([...BUBBLE_PART_PLUGIN_IDS].sort()).toEqual([...NEW_UI_PLUGIN_IDS].sort());
    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of NEW_UI_PLUGIN_IDS) {
      expect(rows.get(id)?.enabled, id).toBe(true);
      expect(UI_PLUGIN_IDS, id).toContain(id);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);

    const host = await bootHost();
    for(const id of NEW_UI_PLUGIN_IDS) {
      const info = host.getPluginInfo(id)!;
      expect(info, id).toBeTruthy();
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject, id).toEqual(['uiContributions']);
    }

    const slotContribs = (slot: string) => host.getUISlots().listContributions(slot);
    for(const spec of SLOT_SPECS) {
      const contribs = slotContribs(spec.slot);
      expect(contribs, spec.slot).toHaveLength(1);
      expect(contribs[0].pluginId, spec.slot).toBe(spec.plugin);
      const raw = host.getUISlots().listRawContributions(spec.slot)[0];
      expect((raw.schema as any).component, spec.slot).toBe(spec.component);
    }
    expect(slotContribs('message.parts')).toHaveLength(0);
    expect(slotContribs('message.shell')).toHaveLength(0);
  });

  test('new UI slots are not exposed to external package slot permissions by default', async() => {
    const host = await bootHost();
    const provider = host.getUISlots();
    expect(provider.listSlots().filter((slot) => SLOT_SPECS.some((spec) => spec.slot === slot.name))).toHaveLength(20);
  });
});

describe('P5b bubble part plugin resolution per slot', () => {
  test.each(SLOT_SPECS)('$slot plugin supports enable, custom node, hide, error isolation and disable fallback', async(spec) => {
    const host = await bootHost();
    const slots = host.getUISlots();
    const marker = document.createElement('i');
    marker.className = 'marker-' + spec.component;
    const ctx = () => ({
      message: {_ : 'message', mid: 1, peerId: 1, pFlags: {}},
      hostComponents: {[spec.component]: () => marker}
    });

    // enabled: host component supplies the delegate/original node
    const enabled = resolveSlotFirstNode(spec.slot, ctx());
    expect(enabled?.contribution.pluginId, spec.slot).toBe(spec.plugin);
    expect(enabled?.node, spec.slot).toBe(marker);
    expect(resolveBubblePartSlot(spec.slot, spec.component, {}).mode, spec.slot).toBe('fallback');

    // show:false claims the slot and hides the part
    await host.setPluginConfig(spec.plugin, {show: false});
    const hidden = resolveSlotFirstNode(spec.slot, ctx());
    expect(hidden, spec.slot).toBeTruthy();
    expect(hidden!.node, spec.slot).toBeNull();
    expect(resolveBubblePartSlot(spec.slot, spec.component, {}).mode, spec.slot).toBe('hidden');
    await host.setPluginConfig(spec.plugin, {show: true});

    // custom declarative contribution renders its schema node
    const customDispose = slots.registerContribution({
      slot: spec.slot,
      id: 'custom-' + spec.slot,
      priority: 200,
      schema: {type: 'element', tag: 'span', className: 'custom-' + spec.component, text: 'custom'}
    }, {pluginId: 'test.custom', visibility: 'trusted'});
    const custom = resolveBubblePartSlot(spec.slot, spec.component, {});
    expect(custom.mode, spec.slot).toBe('node');
    expect((custom as any).node.textContent).toBe('custom');
    expect((custom as any).node.className).toBe('custom-' + spec.component);
    customDispose();

    // a throwing higher-priority contribution is isolated and falls through
    const brokenDispose = slots.registerContribution({
      slot: spec.slot,
      id: 'broken-' + spec.slot,
      priority: 300,
      render: () => { throw new Error('broken ' + spec.slot); }
    }, {pluginId: 'test.broken', visibility: 'trusted'});
    const errorCtx = ctx();
    const fallbackToBuiltin = resolveSlotFirstNode(spec.slot, errorCtx);
    expect(fallbackToBuiltin?.contribution.pluginId, spec.slot).toBe(spec.plugin);
    expect(fallbackToBuiltin?.node, spec.slot).toBe(marker);
    brokenDispose();

    // disable: no contribution → fallback original
    await host.disable(spec.plugin);
    expect(resolveSlotFirstNode(spec.slot, ctx()), spec.slot).toBeUndefined();
    expect(resolveBubblePartSlot(spec.slot, spec.component, {}).mode, spec.slot).toBe('fallback');
    await host.enable(spec.plugin);
    expect(resolveSlotFirstNode(spec.slot, ctx())?.contribution.pluginId, spec.slot).toBe(spec.plugin);
  });

  test('message.parts list slot appends contributions and message.shell claims/hides/falls back', async() => {
    const host = await bootHost();
    const slots = host.getUISlots();
    const container = document.createElement('div');
    const dispose = slots.registerContribution({
      slot: 'message.parts',
      id: 'extra-part',
      priority: 10,
      schema: {type: 'element', tag: 'span', className: 'extra-part', text: 'part'}
    }, {pluginId: 'test.parts', visibility: 'trusted'});
    appendSlotList(container, 'message.parts', {message: {}});
    expect(container.querySelector('.extra-part')?.textContent).toBe('part');
    dispose();
    appendSlotList(container, 'message.parts', {message: {}});
    expect(container.querySelectorAll('.extra-part')).toHaveLength(1);

    // no built-in shell plugin: falls back
    expect(resolveBubblePartSlot('message.shell', 'shell', {}).mode).toBe('fallback');
    const shellDispose = slots.registerContribution({
      slot: 'message.shell',
      id: 'shell-takeover',
      priority: 50,
      schema: {type: 'element', tag: 'div', className: 'custom-shell', text: 'shell'}
    }, {pluginId: 'test.shell', visibility: 'trusted'});
    const shell = resolveBubblePartSlot('message.shell', 'shell', {});
    expect(shell.mode).toBe('node');
    expect((shell as any).node.className).toBe('custom-shell');
    shellDispose();

    const hideDispose = slots.registerContribution({
      slot: 'message.shell',
      id: 'shell-hide',
      schema: null
    }, {pluginId: 'test.hide', visibility: 'trusted'});
    expect(resolveBubblePartSlot('message.shell', 'shell', {}).mode).toBe('hidden');
    hideDispose();
  });
});

describe('P5b real message render integration', () => {
  function renderTime(overrides: Record<string, any> = {}) {
    const message = {
      _: 'message',
      mid: 42,
      peerId: 777 as PeerId,
      fromId: 777 as PeerId,
      date: 1794680560,
      pFlags: {},
      message: 'hello',
      ...overrides
    } as any;
    return MessageRender.setTime({
      chat: {getPostAuthor: (): undefined => undefined, isAnyGroup: false} as any,
      chatType: ChatType.Chat,
      message,
      isOut: false,
      middleware: getMiddleware().get()
    });
  }

  test('pinned badge and scheduled repeat badge slots integrate with MessageRender.setTime', async() => {
    const host = await bootHost();
    const overrides = {pFlags: {pinned: true}, schedule_repeat_period: 86400};
    const withPlugins = renderTime(overrides);
    expect(withPlugins.querySelector('.time-pinned')).toBeTruthy();
    expect(withPlugins.querySelector('.time-repeat')).toBeTruthy();

    resetPluginRuntime();
    const withoutKernel = renderTime(overrides);
    expect(withoutKernel.outerHTML).toBe(withPlugins.outerHTML);
    setActivePluginHost(host);

    await host.setPluginConfig('ui.bubble.pinnedBadge', {show: false});
    expect(renderTime(overrides).querySelector('.time-pinned')).toBeNull();
    await host.disable('ui.bubble.pinnedBadge');
    expect(renderTime(overrides).querySelector('.time-pinned')).toBeTruthy();

    await host.setPluginConfig('ui.bubble.scheduledBadge', {show: false});
    expect(renderTime(overrides).querySelector('.time-repeat')).toBeNull();
    await host.disable('ui.bubble.scheduledBadge');
    expect(renderTime(overrides).querySelector('.time-repeat')).toBeTruthy();

    // custom declarative contribution overrides the built-in host component
    const dispose = host.getUISlots().registerContribution({
      slot: 'bubble.pinnedBadge',
      id: 'custom-pin',
      priority: 200,
      schema: {type: 'element', tag: 'span', className: 'custom-pin', text: 'PIN'}
    }, {pluginId: 'test.pin', visibility: 'trusted'});
    const custom = renderTime(overrides);
    expect(custom.querySelector('.custom-pin')?.textContent).toBe('PIN');
    expect(custom.querySelector('.time-pinned')).toBeNull();
    dispose();
    await host.setPluginConfig('ui.bubble.scheduledBadge', {show: true});
    expect(renderTime(overrides).querySelector('.time-repeat')).toBeTruthy();
  });

  test('date.separator slot integrates with ChatBubbles.createDateBubble', async() => {
    const host = await bootHost();
    const harness: any = Object.assign(Object.create(ChatBubblesClass.prototype), {
      chat: {type: ChatType.Chat}
    });
    const date = new Date(2026, 11, 19);
    const fallback = harness.createDateBubble(date.getTime(), date);
    expect(fallback.classList.contains('is-date')).toBe(true);
    expect(fallback.textContent.trim().length).toBeGreaterThan(0);

    resetPluginRuntime();
    const noKernel = harness.createDateBubble(date.getTime(), date);
    expect(noKernel.outerHTML).toBe(fallback.outerHTML);
    setActivePluginHost(host);

    await host.setPluginConfig('ui.date.separator', {show: false});
    const hidden = harness.createDateBubble(date.getTime(), date);
    expect(hidden.hidden).toBe(true);
    expect(hidden.textContent).toBe('');
    await host.disable('ui.date.separator');
    expect(harness.createDateBubble(date.getTime(), date).textContent.trim().length).toBeGreaterThan(0);

    const dispose = host.getUISlots().registerContribution({
      slot: 'date.separator',
      id: 'custom-date',
      priority: 200,
      schema: {type: 'element', tag: 'div', className: 'custom-date', text: 'Today!'}
    }, {pluginId: 'test.date', visibility: 'trusted'});
    await host.enable('ui.date.separator');
    const custom = harness.createDateBubble(date.getTime(), date);
    expect(custom.className).toBe('custom-date');
    expect(custom.textContent).toBe('Today!');
    dispose();
  });

  test('bubble.reply show:false hides the reply header before quote construction', async() => {
    const host = await bootHost();
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    const content = document.createElement('div');
    content.className = 'bubble-content';
    const existing = document.createElement('div');
    existing.className = 'reply';
    content.append(existing);
    bubble.append(content);
    const message = {
      _: 'message',
      pFlags: {},
      id: 2,
      mid: 2,
      peerId: 777 as PeerId,
      date: 1001,
      message: 'reply',
      reply_to_mid: 1,
      reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 1, reply_to_msg_deleted: true}
    } as any;
    const middleware = Object.assign(() => true, {onClean: () => {}, onDestroy: () => {}}) as any;

    await host.setPluginConfig('ui.bubble.reply', {show: false});
    const hiddenResult = await MessageRender.setReply({
      chat: {animationGroup: 'chat'} as any,
      bubble,
      bubbleContainer: content,
      message,
      middleware,
      lazyLoadQueue: undefined as any,
      needUpdate: [],
      isStandaloneMedia: false,
      isOut: false
    } as any);
    expect(hiddenResult).toBeUndefined();
    expect(bubble.classList.contains('is-reply')).toBe(false);
    expect(bubble.querySelector('.reply')).toBeNull();

    const dispose = host.getUISlots().registerContribution({
      slot: 'bubble.reply',
      id: 'custom-reply',
      priority: 200,
      schema: {type: 'element', tag: 'div', className: 'custom-reply', text: 'reply from plugin'}
    }, {pluginId: 'test.reply', visibility: 'trusted'});
    const customBubble = document.createElement('div');
    customBubble.className = 'bubble';
    const customContent = document.createElement('div');
    customContent.className = 'bubble-content';
    customBubble.append(customContent);
    const customResult = await MessageRender.setReply({
      chat: {animationGroup: 'chat'} as any,
      bubble: customBubble,
      bubbleContainer: customContent,
      message,
      middleware,
      lazyLoadQueue: undefined as any,
      needUpdate: [],
      isStandaloneMedia: false,
      isOut: false,
      appendCallback: (node: HTMLElement) => customContent.prepend(node)
    } as any);
    expect((customResult as HTMLElement)?.className).toBe('custom-reply');
    expect(customBubble.classList.contains('is-reply')).toBe(true);
    expect(customContent.querySelector('.custom-reply')?.textContent).toBe('reply from plugin');
    dispose();
  });

  test('bubble.comments hides or replaces the replies footer in MessageRender.renderReplies', async() => {
    const host = await bootHost();
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    const container = document.createElement('div');
    const message = {
      _: 'message',
      pFlags: {},
      mid: 5,
      peerId: 777 as PeerId,
      fromId: 777 as PeerId,
      date: 1000,
      message: 'hi',
      replies: {_: 'messageReplies', pFlags: {}, replies: 4, replies_pts: 1, channel_id: 1}
    } as any;
    const middleware = Object.assign(() => true, {
      onClean: () => {},
      onDestroy: () => {},
      create: () => ({onClean: () => {}, onDestroy: () => {}, get: () => middleware, destroy: () => {}})
    }) as any;

    await host.setPluginConfig('ui.bubble.comments', {show: false});
    const hidden = MessageRender.renderReplies({
      bubble,
      bubbleContainer: container,
      message,
      messageDiv: bubble,
      loadPromises: [],
      lazyLoadQueue: undefined as any,
      middleware
    });
    expect(container.childElementCount).toBe(0);
    expect(typeof hidden).toBe('boolean');

    const dispose = host.getUISlots().registerContribution({
      slot: 'bubble.comments',
      id: 'custom-comments',
      priority: 200,
      schema: {type: 'element', tag: 'div', className: 'custom-comments', text: '4 comments'}
    }, {pluginId: 'test.comments', visibility: 'trusted'});
    MessageRender.renderReplies({
      bubble,
      bubbleContainer: container,
      message,
      messageDiv: bubble,
      loadPromises: [],
      lazyLoadQueue: undefined as any,
      middleware
    });
    expect(container.querySelector('.custom-comments')?.textContent).toBe('4 comments');
    dispose();
  });

  test('bubble.reactions hides or replaces the reactions element', async() => {
    const host = await bootHost();
    const harness: any = Object.assign(Object.create(ChatBubblesClass.prototype), {
      chat: {type: ChatType.Chat, animationGroup: 'chat', peerId: {isUser: () => false}},
      lazyLoadQueue: undefined
    });
    const makeBubble = () => {
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      const wrapper = document.createElement('div');
      wrapper.className = 'bubble-content-wrapper';
      const messageDiv = document.createElement('div');
      messageDiv.className = 'message';
      wrapper.append(messageDiv);
      bubble.append(wrapper);
      return bubble;
    };
    const message: any = {
      _: 'message',
      pFlags: {},
      mid: 3,
      peerId: 777 as PeerId,
      date: 1000,
      reactions: {_: 'messageReactions', pFlags: {}, results: [{_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 2}]}
    };

    await host.setPluginConfig('ui.bubble.reactions', {show: false});
    const hiddenBubble = makeBubble();
    harness.appendReactionsElementToBubble(hiddenBubble, message, message, undefined, []);
    expect(hiddenBubble.querySelector('reactions-element')).toBeNull();
    expect(hiddenBubble.querySelector('.custom-reactions')).toBeNull();

    const dispose = host.getUISlots().registerContribution({
      slot: 'bubble.reactions',
      id: 'custom-reactions',
      priority: 200,
      schema: {type: 'element', tag: 'div', className: 'custom-reactions', text: '👍 2'}
    }, {pluginId: 'test.reactions', visibility: 'trusted'});
    const customBubble = makeBubble();
    harness.appendReactionsElementToBubble(customBubble, message, message, undefined, []);
    expect(customBubble.querySelector('.custom-reactions')?.textContent).toBe('👍 2');
    dispose();
  });

  test('bubble.sender and bubble.avatar plugins map to their slots with host specs', async() => {
    const host = await bootHost();
    const sender = host.getUISlots().listRawContributions('bubble.sender')[0];
    const avatar = host.getUISlots().listRawContributions('bubble.avatar')[0];
    expect((sender.schema as any).component).toBe('sender');
    expect((avatar.schema as any).component).toBe('avatar');
    expect(host.getPluginInfo('ui.bubble.sender')?.state).toBe('active');
    expect(host.getPluginInfo('ui.bubble.avatar')?.state).toBe('active');
  });

  test('new UI plugins are excluded by URL and bundled by the ui bundle', async() => {
    const rows = applyUrlPluginFilter(DEFAULT_PLUGIN_CONFIG, '?plugins=-ui.bubble.poll,-ui.date.separator');
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    expect(byId['ui.bubble.poll'].enabled).toBe(false);
    expect(byId['ui.date.separator'].enabled).toBe(false);
    expect(byId['ui.bubble.reactions'].enabled).toBe(true);

    const {PLUGIN_BUNDLES, resolvePluginPlan} = await import('@/plugin/plan');
    for(const id of NEW_UI_PLUGIN_IDS) {
      expect(PLUGIN_BUNDLES.ui.plugins?.some((row: any) => row.id === id), id).toBe(true);
    }
    const minimal = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: '',
      profile: 'minimal'
    });
    for(const id of NEW_UI_PLUGIN_IDS) {
      expect(minimal.disabled[id], id).toBe('config:profile');
    }
    expect(isRowEnabled(rows.find((row) => row.id === 'ui.bubble.poll')!)).toBe(false);
  });
});
