import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {UISlotRegistry} from '@/plugin/ui';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {
  P5C_UI_PLUGINS,
  P5C_UI_PLUGIN_IDS,
  SETTINGS_TAB_SPECS,
  POPUP_BODY_SPECS,
  ATTACH_MENU_UI_SPECS,
  MEDIA_VIEWER_TOOLBAR_SPECS,
  EMOTICONS_TAB_CONTENT_SPECS,
  CONTEXT_MENU_UI_SPECS
} from '@/plugin/plugins/ui/p5c';
import {
  applyAttachMenuSlots,
  applyContextMenuItemSlots,
  resolveMediaViewerToolbarButton,
  resolveEmoticonsTabContent,
  ATTACH_MENU_PLUGIN_KEYS,
  CONTEXT_MENU_SLOT_KEYS
} from '@/plugin/tweb/p5cIntegrations';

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

const SLOT_CONTRIBUTION_COUNTS: Array<[string, string, number]> = [
  ['sidebar.tab', 'tabContent', SETTINGS_TAB_SPECS.length],
  ['popup.body', 'popupBody', POPUP_BODY_SPECS.length + 5],
  ['composer.attachMenu', 'attachMenuItem', ATTACH_MENU_UI_SPECS.length],
  ['mediaViewer.toolbar', 'mediaViewerToolbarButton', MEDIA_VIEWER_TOOLBAR_SPECS.length],
  ['emoticons.tabContent', 'emoticonsTabContent', EMOTICONS_TAB_CONTENT_SPECS.length],
  ['chat.contextMenu.item', 'contextMenuItem', CONTEXT_MENU_UI_SPECS.length]
];

describe('P5c UI area plugin catalog', () => {
  test('defines 73 slots with 6 new keyed P5c slots and boots all 69 new plugins', async() => {
    const registry = new UISlotRegistry();
    const byName = Object.fromEntries(registry.listSlots().map((slot) => [slot.name, slot]));
    expect(registry.listSlots()).toHaveLength(73);
    for(const [name] of SLOT_CONTRIBUTION_COUNTS) {
      const slot = byName[name];
      expect(slot, name).toBeTruthy();
      expect(slot.kind, name).toBe('first');
      expect(slot.keyed, name).toBe(true);
      expect(slot.visibility, name).toBe('external');
    }

    expect(P5C_UI_PLUGINS).toHaveLength(69);
    expect(P5C_UI_PLUGIN_IDS).toHaveLength(69);
    expect(new Set(P5C_UI_PLUGIN_IDS).size).toBe(69);
    expect([...P5C_UI_PLUGIN_IDS].sort()).toEqual(P5C_UI_PLUGINS.map((plugin) => plugin.manifest.id).sort());
    const configRows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of P5C_UI_PLUGIN_IDS) {
      expect(configRows.get(id)?.enabled, id).toBe(true);
      expect(UI_PLUGIN_IDS, id).toContain(id);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);

    const host = await bootHost();
    for(const id of P5C_UI_PLUGIN_IDS) {
      const info = host.getPluginInfo(id)!;
      expect(info, id).toBeTruthy();
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject, id).toEqual(['uiContributions']);
    }

    const expectedComponents: Record<string, string> = Object.fromEntries(
      SLOT_CONTRIBUTION_COUNTS.map(([slot, component]) => [slot, component])
    );
    for(const [slot, component, count] of SLOT_CONTRIBUTION_COUNTS) {
      const contribs = host.getUISlots().listContributions(slot);
      expect(contribs, slot).toHaveLength(count);
      const raw = host.getUISlots().listRawContributions(slot);
      for(const contribution of raw) {
        expect((contribution.schema as any)?.type, slot).toBe('host');
        expect((contribution.schema as any)?.component, slot).toBe(expectedComponents[slot]);
      }
    }
    expect(host.getUISlots().listContributions('sidebar.tab')
      .filter((entry) => entry.pluginId === 'ui.settings.tab.general')[0].key).toBe('Telegram.GeneralSettingsViewController');
    expect(host.getUISlots().listContributions('popup.body')
      .some((entry) => entry.pluginId === 'ui.popup.body.stars' && entry.key === 'stars')).toBe(true);
    expect(host.getUISlots().listContributions('chat.contextMenu.item')
      .some((entry) => entry.pluginId === 'ui.chat.contextMenu.item.delete' && entry.key === 'delete')).toBe(true);
  });

  test('new slots default to declarative/external and do not expose native render', async() => {
    const host = await bootHost();
    const provider = host.getUISlots();
    for(const [slot] of SLOT_CONTRIBUTION_COUNTS) {
      const definition = provider.getSlot(slot);
      expect(definition?.visibility, slot).toBe('external');
      const raw = provider.listRawContributions(slot);
      expect(raw.length, slot).toBeGreaterThan(0);
      for(const contribution of raw) {
        expect((contribution as any).render, slot).toBeUndefined();
        expect((contribution as any).schema, slot).toBeTruthy();
      }
    }
  });
});

describe('P5c composer.attachMenu integration', () => {
  function makeAttachButtons() {
    return ATTACH_MENU_UI_SPECS.map((spec) => {
      const button: Record<string, any> = {id: spec.key, verify: vi.fn()};
      if(spec.key === 'music') {
        button.text = 'SharedMusicTab2';
      } else {
        const action = Object.entries({
          visualMedia: 'media', audio: 'audio', document: 'document', location: 'location',
          article: 'article', groupCollage: 'collage', groupSlideshow: 'slideshow',
          editMedia: 'editMedia', giftPremium: 'giftPremium', sendMoney: 'sendMoney',
          poll: 'poll', standaloneChecklist: 'checklist'
        }).find(([, key]) => key === spec.key)?.[0];
        button.richMessageAction = action;
      }
      return button;
    });
  }

  test('default plugins own all 13 items, disable falls back, show:false hides one', async() => {
    const host = await bootHost();
    const buttons = makeAttachButtons();
    expect(ATTACH_MENU_PLUGIN_KEYS).toHaveLength(13);
    const resolved = applyAttachMenuSlots(buttons, {peerId: 1});
    expect(resolved).toHaveLength(13);
    expect(resolved).toEqual(buttons);
    expect(resolved.every((button, index) => button === buttons[index])).toBe(true);

    await host.setPluginConfig('ui.composer.attachMenu.poll', {show: false});
    const hidden = applyAttachMenuSlots(buttons, {peerId: 1});
    expect(hidden).toHaveLength(12);
    expect(hidden.some((button) => button.id === 'poll')).toBe(false);

    await host.disable('ui.composer.attachMenu.document');
    expect(host.getUISlots().listContributions('composer.attachMenu').some((entry) => entry.pluginId === 'ui.composer.attachMenu.document')).toBe(false);
    const disabled = applyAttachMenuSlots(buttons, {peerId: 1});
    expect(disabled.some((button) => button.id === 'document')).toBe(true);
    expect(disabled.some((button) => button.id === 'poll')).toBe(false);

    await host.setPluginConfig('ui.composer.attachMenu.poll', {show: true});
    await host.enable('ui.composer.attachMenu.document');
    expect(applyAttachMenuSlots(buttons, {peerId: 1})).toHaveLength(13);
  });
});

describe('P5c chat.contextMenu.item integration', () => {
  function makeContextButtons() {
    const buttons: Array<Record<string, any>> = CONTEXT_MENU_SLOT_KEYS.map((key) => ({
      localName: key,
      text: `item-${key}`,
      verify: vi.fn()
    }));
    buttons.push({text: 'untouched', verify: vi.fn()});
    return buttons;
  }

  test('default plugins keep all 13 actions, disable falls back, show:false removes one', async() => {
    const host = await bootHost();
    const buttons = makeContextButtons();
    const resolved = applyContextMenuItemSlots(buttons, {chat: {peerId: 1}, message: {mid: 2}});
    expect(resolved).toHaveLength(14);
    expect(resolved.every((button, index) => button === buttons[index])).toBe(true);

    await host.setPluginConfig('ui.chat.contextMenu.item.delete', {show: false});
    const hidden = applyContextMenuItemSlots(buttons, {chat: {peerId: 1}});
    expect(hidden).toHaveLength(13);
    expect(hidden.some((button) => button.localName === 'delete')).toBe(false);
    expect(hidden.some((button) => button.text === 'untouched')).toBe(true);

    await host.disable('ui.chat.contextMenu.item.reply');
    expect(host.getUISlots().listContributions('chat.contextMenu.item').some((entry) => entry.pluginId === 'ui.chat.contextMenu.item.reply')).toBe(false);
    const disabled = applyContextMenuItemSlots(buttons, {chat: {peerId: 1}});
    expect(disabled.some((button) => button.localName === 'reply')).toBe(true);
    expect(disabled.some((button) => button.localName === 'delete')).toBe(false);

    await host.setPluginConfig('ui.chat.contextMenu.item.delete', {show: true});
    await host.enable('ui.chat.contextMenu.item.reply');
    expect(applyContextMenuItemSlots(buttons, {chat: {peerId: 1}})).toHaveLength(14);
  });
});

describe('P5c mediaViewer.toolbar and emoticons.tabContent integration', () => {
  test('toolbar buttons resolve, hide and fall back', async() => {
    const host = await bootHost();
    const build = (key: string) => () => {
      const button = document.createElement('button');
      button.className = `fallback-${key}`;
      return button;
    };

    const download = resolveMediaViewerToolbarButton('download', 'mediaViewer', build('download'))!;
    expect(download.className).toBe('fallback-download');
    expect(download.classList.contains('hide')).toBe(false);

    await host.setPluginConfig('ui.mediaViewer.toolbar.rotate', {show: false});
    const rotate = resolveMediaViewerToolbarButton('rotate', 'mediaViewer', build('rotate'))!;
    expect(rotate.className).toContain('fallback-rotate');
    expect(rotate.classList.contains('hide')).toBe(true);

    await host.disable('ui.mediaViewer.toolbar.copy');
    const copy = resolveMediaViewerToolbarButton('copy', 'mediaViewer', build('copy'))!;
    expect(copy.className).toBe('fallback-copy');
    expect(copy.classList.contains('hide')).toBe(false);
    expect(host.getUISlots().listContributions('mediaViewer.toolbar').some((entry) => entry.pluginId === 'ui.mediaViewer.toolbar.copy')).toBe(false);

    await host.setPluginConfig('ui.mediaViewer.toolbar.rotate', {show: true});
    await host.enable('ui.mediaViewer.toolbar.copy');
    for(const spec of MEDIA_VIEWER_TOOLBAR_SPECS) {
      const button = resolveMediaViewerToolbarButton(spec.key, 'mediaViewer', build(spec.key))!;
      expect(button.className, spec.key).toBe(`fallback-${spec.key}`);
    }
  });

  test('emoticons tab content resolves, hides and falls back', async() => {
    const host = await bootHost();
    const makeTabContainer = (key: string) => {
      const container = document.createElement('div');
      container.className = `tab-content-${key}`;
      return container;
    };

    for(const key of ['emoji', 'stickers', 'gifs'] as const) {
      const container = makeTabContainer(key);
      const resolved = resolveEmoticonsTabContent(key, {key}, container, () => container);
      expect(resolved).toBe(container);
      expect(container.classList.contains('hide')).toBe(false);
    }

    await host.setPluginConfig('ui.emoticons.tabContent.gifs', {show: false});
    const gifs = makeTabContainer('gifs');
    const hidden = resolveEmoticonsTabContent('gifs', {key: 'gifs'}, gifs, () => gifs);
    expect(hidden).toBe(gifs);
    expect(gifs.classList.contains('hide')).toBe(true);

    await host.disable('ui.emoticons.tabContent.stickers');
    const stickers = makeTabContainer('stickers');
    const fallback = document.createElement('div');
    fallback.className = 'fallback-stickers';
    const resolved = resolveEmoticonsTabContent('stickers', {key: 'stickers'}, stickers, () => fallback);
    expect(resolved).toBe(fallback);
    expect(stickers.classList.contains('hide')).toBe(false);

    await host.setPluginConfig('ui.emoticons.tabContent.gifs', {show: true});
    await host.enable('ui.emoticons.tabContent.stickers');
    const gifsAgain = makeTabContainer('gifs');
    expect(resolveEmoticonsTabContent('gifs', {key: 'gifs'}, gifsAgain, () => gifsAgain)).toBe(gifsAgain);
  });
});
