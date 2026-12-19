import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {UISlotRegistry} from '@/plugin/ui';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {
  P5D_UI_PLUGINS,
  P5D_UI_PLUGIN_IDS,
  P5D_SLOT_KEYS
} from '@/plugin/plugins/ui/p5d';
import {createUISlotPlugin} from '@/plugin/plugins/ui/plugin';
import {requiredPermissionForUISlot} from '@/plugin/sdk/external/permissions';
import {
  applyMediaEditorTabSlots,
  resolveMediaEditorTopbarButton,
  resolvePdfViewerToolbarButton,
  resolvePdfViewerMenuButton,
  applyStoriesActionSlots,
  resolveCallControlElement,
  resolveGroupCallControlElement,
  applyWalletMenuSlots,
  isMediaPeekKindEnabled,
  applyChatTipsCardSlots,
  applyForumMenuSlots,
  applyNewsMenuSlots,
  applyNewsHeaderToggleSlot,
  isProfileFieldEnabled,
  resolveRichMessageInputTopbarButton
} from '@/plugin/tweb/p5dIntegrations';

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

describe('P5d UI remaining area plugin catalog', () => {
  test('defines 73 slots with 18 new keyed P5d slots and boots all 72 new plugins', async() => {
    const registry = new UISlotRegistry();
    const byName = Object.fromEntries(registry.listSlots().map((slot) => [slot.name, slot]));
    expect(registry.listSlots()).toHaveLength(78);
    expect(Object.keys(P5D_SLOT_KEYS)).toHaveLength(18);
    for(const slotName of Object.keys(P5D_SLOT_KEYS)) {
      const slot = byName[slotName];
      expect(slot, slotName).toBeTruthy();
      expect(slot.kind, slotName).toBe('first');
      expect(slot.keyed, slotName).toBe(true);
      expect(slot.visibility, slotName).toBe('external');
    }

    expect(P5D_UI_PLUGINS).toHaveLength(72);
    expect(P5D_UI_PLUGIN_IDS).toHaveLength(72);
    expect(new Set(P5D_UI_PLUGIN_IDS).size).toBe(72);
    expect([...P5D_UI_PLUGIN_IDS].sort()).toEqual(P5D_UI_PLUGINS.map((plugin) => plugin.manifest.id).sort());
    const configRows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of P5D_UI_PLUGIN_IDS) {
      expect(configRows.get(id)?.enabled, id).toBe(true);
      expect(UI_PLUGIN_IDS, id).toContain(id);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);

    const host = await bootHost();
    for(const id of P5D_UI_PLUGIN_IDS) {
      const info = host.getPluginInfo(id)!;
      expect(info, id).toBeTruthy();
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject, id).toEqual(['uiContributions']);
    }

    for(const [slot, keys] of Object.entries(P5D_SLOT_KEYS)) {
      const contribs = host.getUISlots().listContributions(slot);
      expect(contribs, slot).toHaveLength(keys.length);
      const raw = host.getUISlots().listRawContributions(slot);
      for(const contribution of raw) {
        expect((contribution as any).render, slot).toBeUndefined();
        expect((contribution as any).schema?.type, slot).toBe('host');
      }
    }

    // Existing popup.body slot gained 5 more keyed entries (13 P5c + 5 P5d = 18).
    const popupContribs = host.getUISlots().listContributions('popup.body');
    expect(popupContribs).toHaveLength(18);
    for(const key of ['ageVerification', 'birthday', 'boost', 'editMemberTag', 'contactDetails']) {
      expect(popupContribs.some((c) => c.pluginId === `ui.popup.body.${key}` && c.key === key), key).toBe(true);
    }
  });

  test('P5d slots are external declarative and not opened to external packages', async() => {
    const host = await bootHost();
    const provider = host.getUISlots();
    for(const slot of Object.keys(P5D_SLOT_KEYS)) {
      expect(provider.getSlot(slot)?.visibility, slot).toBe('external');
      expect(requiredPermissionForUISlot(slot), slot).toBeNull();
      for(const raw of provider.listRawContributions(slot)) {
        expect((raw as any).render, slot).toBeUndefined();
        expect((raw as any).schema, slot).toBeTruthy();
      }
    }
  });
});

describe('P5d integration helpers default / disable / hide / error fallback', () => {
  test('mediaEditor tabs and topbar resolve, hide and fall back', async() => {
    const host = await bootHost();
    const makeTab = (key: string) => {
      const el = document.createElement('div');
      el.className = `tab-${key}`;
      return {key, element: el};
    };

    const tabs = ['adjustments', 'crop', 'text', 'brush', 'stickers'].map(makeTab);
    const defaultTabs = applyMediaEditorTabSlots(tabs, {});
    expect(defaultTabs).toHaveLength(5);
    expect(defaultTabs.every((tab, index) => tab.element === tabs[index].element)).toBe(true);

    await host.setPluginConfig('ui.mediaEditor.tab.brush', {show: false});
    const hiddenTabs = applyMediaEditorTabSlots(tabs, {});
    expect(hiddenTabs).toHaveLength(4);
    expect(hiddenTabs.some((tab) => tab.key === 'brush')).toBe(false);

    await host.disable('ui.mediaEditor.tab.crop');
    const disabledTabs = applyMediaEditorTabSlots(tabs, {});
    expect(disabledTabs).toHaveLength(4);
    expect(disabledTabs.some((tab) => tab.key === 'crop')).toBe(true);
    expect(disabledTabs.some((tab) => tab.key === 'brush')).toBe(false);

    const button = document.createElement('button');
    expect(resolveMediaEditorTopbarButton('done', button, {}).node).toBe(button);
    await host.setPluginConfig('ui.mediaEditor.topbar.done', {show: false});
    expect(resolveMediaEditorTopbarButton('done', button, {}).hidden).toBe(true);
    await host.disable('ui.mediaEditor.topbar.undo');
    expect(resolveMediaEditorTopbarButton('undo', button, {}).node).toBe(button);
    expect(resolveMediaEditorTopbarButton('undo', button, {}).hidden).toBe(false);

    await host.setPluginConfig('ui.mediaEditor.tab.brush', {show: true});
    await host.enable('ui.mediaEditor.tab.crop');
    expect(applyMediaEditorTabSlots(tabs, {})).toHaveLength(5);
  });

  test('pdfViewer toolbar buttons and menu entries resolve, hide and fall back', async() => {
    const host = await bootHost();
    const button = document.createElement('button');
    expect(resolvePdfViewerToolbarButton('download', button, {viewer: 'pdf'})).toEqual({element: button, hidden: false});
    await host.setPluginConfig('ui.pdfViewer.toolbar.download', {show: false});
    expect(resolvePdfViewerToolbarButton('download', button, {viewer: 'pdf'}).hidden).toBe(true);
    await host.disable('ui.pdfViewer.toolbar.findPrev');
    expect(resolvePdfViewerToolbarButton('findPrev', button, {viewer: 'pdf'}).hidden).toBe(false);

    const zoomMenu = {icon: 'zoom', verify: () => true, onClick: vi.fn()};
    expect(resolvePdfViewerMenuButton('zoom', zoomMenu, {viewer: 'pdf'})).toBe(zoomMenu);
    await host.setPluginConfig('ui.pdfViewer.toolbar.zoom', {show: false});
    const hiddenZoom = resolvePdfViewerMenuButton('zoom', zoomMenu, {viewer: 'pdf'});
    expect(hiddenZoom).not.toBe(zoomMenu);
    expect(hiddenZoom.verify()).toBe(false);
    await host.disable('ui.pdfViewer.toolbar.zoom');
    expect(resolvePdfViewerMenuButton('zoom', zoomMenu, {viewer: 'pdf'})).toBe(zoomMenu);
    await host.setPluginConfig('ui.pdfViewer.toolbar.download', {show: true});
    await host.enable('ui.pdfViewer.toolbar.findPrev');
  });

  test('stories, wallet, forumTab and news menu slots filter and fall back', async() => {
    const host = await bootHost();

    const makeMenu = (slotKey: string, id: string) => ({slotKey, id, onClick: vi.fn()});
    const stories = ['album', 'speed', 'settings', 'pin', 'unpin', 'delete'].map((key) => makeMenu(key, `story-${key}`));
    expect(applyStoriesActionSlots(stories, {peerId: 1})).toEqual(stories);
    await host.setPluginConfig('ui.stories.viewer.action.pin', {show: false});
    const hiddenStories = applyStoriesActionSlots(stories, {peerId: 1});
    expect(hiddenStories.some((b) => b.id === 'story-pin')).toBe(false);
    expect(hiddenStories).toHaveLength(5);
    await host.disable('ui.stories.viewer.action.speed');
    const disabledStories = applyStoriesActionSlots(stories, {peerId: 1});
    expect(disabledStories.some((b) => b.id === 'story-speed')).toBe(true);
    expect(disabledStories.some((b) => b.id === 'story-pin')).toBe(false);

    const wallet = ['currency', 'keys', 'apps', 'passcode', 'whatIsWallet'].map((key) => makeMenu(key, `wallet-${key}`));
    expect(applyWalletMenuSlots(wallet, {})).toEqual(wallet);
    await host.setPluginConfig('ui.wallet.menu.apps', {show: false});
    expect(applyWalletMenuSlots(wallet, {}).some((b) => b.id === 'wallet-apps')).toBe(false);
    await host.disable('ui.wallet.menu.keys');
    expect(applyWalletMenuSlots(wallet, {}).some((b) => b.id === 'wallet-keys')).toBe(true);

    const forum = ['edit', 'mute', 'unmute', 'newTopic'].map((key) => makeMenu(key, `forum-${key}`));
    expect(applyForumMenuSlots(forum, {})).toHaveLength(4);
    await host.setPluginConfig('ui.forumTab.menu.mute', {show: false});
    expect(applyForumMenuSlots(forum, {}).map((b) => b.id)).toEqual(['forum-edit', 'forum-unmute', 'forum-newTopic']);
    await host.disable('ui.forumTab.menu.edit');
    expect(applyForumMenuSlots(forum, {}).some((b) => b.id === 'forum-edit')).toBe(true);

    const news = ['interesting', 'notInterested', 'translate', 'share'].map((key) => makeMenu(key, `news-${key}`));
    news.push({id: 'untagged'} as any);
    expect(applyNewsMenuSlots(news, {})).toHaveLength(5);
    await host.setPluginConfig('ui.news.action.translate', {show: false});
    expect(applyNewsMenuSlots(news, {}).some((b) => b.id === 'news-translate')).toBe(false);
    await host.disable('ui.news.action.share');
    expect(applyNewsMenuSlots(news, {}).some((b) => b.id === 'news-share')).toBe(true);

    const toggle = document.createElement('div');
    applyNewsHeaderToggleSlot(toggle, {});
    expect(toggle.style.display).toBe('');
    await host.setPluginConfig('ui.news.action.headerToggle', {show: false});
    applyNewsHeaderToggleSlot(toggle, {});
    expect(toggle.style.display).toBe('none');
    await host.disable('ui.news.action.headerToggle');
    const toggle2 = document.createElement('div');
    applyNewsHeaderToggleSlot(toggle2, {});
    expect(toggle2.style.display).toBe('');

    await host.setPluginConfig('ui.stories.viewer.action.pin', {show: true});
    await host.enable('ui.stories.viewer.action.speed');
    await host.setPluginConfig('ui.wallet.menu.apps', {show: true});
    await host.enable('ui.wallet.menu.keys');
    await host.setPluginConfig('ui.forumTab.menu.mute', {show: true});
    await host.enable('ui.forumTab.menu.edit');
    await host.setPluginConfig('ui.news.action.translate', {show: true});
    await host.enable('ui.news.action.share');
  });

  test('mediaPeek kind and profile fields flags resolve, hide and fall back', async() => {
    const host = await bootHost();
    for(const kind of ['sticker', 'gif', 'photo', 'video']) {
      expect(isMediaPeekKindEnabled(kind), kind).toBe(true);
    }
    await host.setPluginConfig('ui.mediaPeek.kind.gif', {show: false});
    expect(isMediaPeekKindEnabled('gif')).toBe(false);
    expect(isMediaPeekKindEnabled('photo')).toBe(true);
    await host.disable('ui.mediaPeek.kind.gif');
    expect(isMediaPeekKindEnabled('gif')).toBe(true);

    for(const field of ['phone', 'username', 'bio']) {
      expect(isProfileFieldEnabled(field), field).toBe(true);
    }
    await host.setPluginConfig('ui.profile.field.phone', {show: false});
    expect(isProfileFieldEnabled('phone')).toBe(false);
    expect(isProfileFieldEnabled('bio')).toBe(true);
    await host.disable('ui.profile.field.phone');
    expect(isProfileFieldEnabled('phone')).toBe(true);
    await host.setPluginConfig('ui.mediaPeek.kind.gif', {show: true});
  });

  test('chatTips cards and richMessageInput topbar resolve, hide and fall back', async() => {
    const host = await bootHost();
    const A = (): null => null;
    const B = (): null => null;
    const C = (): null => null;
    const tips = [
      {key: 'appearance', component: A},
      {key: 'stickers', component: B},
      {key: 'chats', component: C}
    ];
    expect(applyChatTipsCardSlots(tips, {})).toEqual([A, B, C]);
    await host.setPluginConfig('ui.chatTips.card.stickers', {show: false});
    expect(applyChatTipsCardSlots(tips, {})).toEqual([A, C]);
    await host.disable('ui.chatTips.card.chats');
    expect(applyChatTipsCardSlots(tips, {})).toEqual([A, C]);
    await host.setPluginConfig('ui.chatTips.card.stickers', {show: true});
    await host.enable('ui.chatTips.card.chats');
    expect(applyChatTipsCardSlots(tips, {})).toEqual([A, B, C]);

    const undo = document.createElement('button');
    expect(resolveRichMessageInputTopbarButton('undo', undo, {})).toBe(undo);
    expect(undo.classList.contains('hide')).toBe(false);
    await host.setPluginConfig('ui.richMessageInput.topbar.undo', {show: false});
    expect(resolveRichMessageInputTopbarButton('undo', undo, {})).toBe(undo);
    expect(undo.classList.contains('hide')).toBe(true);
    await host.disable('ui.richMessageInput.topbar.redo');
    const redo = document.createElement('button');
    expect(resolveRichMessageInputTopbarButton('redo', redo, {})).toBe(redo);
    expect(redo.classList.contains('hide')).toBe(false);
    await host.setPluginConfig('ui.richMessageInput.topbar.undo', {show: true});
    await host.enable('ui.richMessageInput.topbar.redo');
  });

  test('call and groupCall control DOM nodes resolve, hide and fall back', async() => {
    const host = await bootHost();
    const node = () => document.createElement('button');
    const callSettings = node();
    expect(resolveCallControlElement('settings', callSettings, {call: {}})).toBe(callSettings);
    await host.setPluginConfig('ui.call.control.settings', {show: false});
    expect(resolveCallControlElement('settings', callSettings, {call: {}})).toBeNull();
    await host.disable('ui.call.control.settings');
    expect(resolveCallControlElement('settings', callSettings, {call: {}})).toBe(callSettings);

    const gcMute = node();
    expect(resolveGroupCallControlElement('mute', gcMute, {call: {}})).toBe(gcMute);
    await host.setPluginConfig('ui.groupCall.control.mute', {show: false});
    expect(resolveGroupCallControlElement('mute', gcMute, {call: {}})).toBeNull();
    await host.disable('ui.groupCall.control.mute');
    expect(resolveGroupCallControlElement('mute', gcMute, {call: {}})).toBe(gcMute);
    await host.setPluginConfig('ui.call.control.settings', {show: true});
  });

  test('host component errors are isolated and fall back to original UI', async() => {
    const broken = createUISlotPlugin({
      id: 'test.p5d.broken',
      name: 'Broken P5d host',
      description: 'throws from a missing host component',
      tags: ['test'],
      contributions: [{
        slot: 'call.control',
        key: 'camera',
        id: 'call.control.camera.broken',
        priority: 500,
        schema: {type: 'host', component: 'missingHostComponent'}
      }]
    });
    const host = await bootHost({plugins: [...BUILTIN_PLUGINS, broken]});
    expect(host.getPluginInfo('test.p5d.broken')?.state).toBe('active');
    const camera = document.createElement('button');
    expect(resolveCallControlElement('camera', camera, {call: {}})).toBe(camera);
  });
});
