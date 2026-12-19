import {render} from 'solid-js/web';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {UISlotRegistry} from '@/plugin/ui';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {P5E_UI_PLUGINS, P5E_UI_PLUGIN_IDS, P5E_SLOT_KEYS} from '@/plugin/plugins/ui/p5e';
import {createUISlotPlugin} from '@/plugin/plugins/ui/plugin';
import {requiredPermissionForUISlot} from '@/plugin/sdk/external/permissions';
import {P5dSlotHost} from '@/plugin/tweb/P5dSlotHost';
import {applyStoriesAlbumMenuSlots, applyPinnedMessageMenuSlots} from '@/plugin/tweb/p5eIntegrations';

beforeAll(() => {
  stubBrowserGlobals();
});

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
  const host = new TwebPluginHost({silent: true, getRootScope: () => createFakeScope(), ...options});
  for(const plugin of options.plugins ?? BUILTIN_PLUGINS) host.registerPlugin(plugin);
  await host.boot();
  hosts.push(host);
  setActivePluginHost(host);
  return host;
}

const wait = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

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

describe('P5e UI final area plugin catalog', () => {
  test('defines 78 slots with 5 new keyed P5e slots and boots all 15 new plugins', async() => {
    const registry = new UISlotRegistry();
    const byName = Object.fromEntries(registry.listSlots().map((slot) => [slot.name, slot]));
    expect(registry.listSlots()).toHaveLength(78);
    expect(Object.keys(P5E_SLOT_KEYS)).toHaveLength(5);
    for(const slotName of Object.keys(P5E_SLOT_KEYS)) {
      const slot = byName[slotName];
      expect(slot, slotName).toBeTruthy();
      expect(slot.kind, slotName).toBe('first');
      expect(slot.keyed, slotName).toBe(true);
      expect(slot.visibility, slotName).toBe('external');
    }

    expect(P5E_UI_PLUGINS).toHaveLength(15);
    expect(P5E_UI_PLUGIN_IDS).toHaveLength(15);
    expect(new Set(P5E_UI_PLUGIN_IDS).size).toBe(15);
    expect([...P5E_UI_PLUGIN_IDS].sort()).toEqual(P5E_UI_PLUGINS.map((plugin) => plugin.manifest.id).sort());
    const configRows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of P5E_UI_PLUGIN_IDS) {
      expect(configRows.get(id)?.enabled, id).toBe(true);
      expect(UI_PLUGIN_IDS, id).toContain(id);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);

    const host = await bootHost();
    for(const id of P5E_UI_PLUGIN_IDS) {
      const info = host.getPluginInfo(id)!;
      expect(info, id).toBeTruthy();
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject, id).toEqual(['uiContributions']);
    }

    for(const [slot, keys] of Object.entries(P5E_SLOT_KEYS)) {
      const contribs = host.getUISlots().listContributions(slot);
      expect(contribs, slot).toHaveLength(keys.length);
      const raw = host.getUISlots().listRawContributions(slot);
      for(const contribution of raw) {
        expect((contribution as any).render, slot).toBeUndefined();
        expect((contribution as any).schema?.type, slot).toBe('host');
      }
    }
  });

  test('P5e slots are external declarative and not opened to external packages', async() => {
    const host = await bootHost();
    const provider = host.getUISlots();
    for(const slot of Object.keys(P5E_SLOT_KEYS)) {
      expect(provider.getSlot(slot)?.visibility, slot).toBe('external');
      expect(requiredPermissionForUISlot(slot), slot).toBeNull();
      for(const raw of provider.listRawContributions(slot)) {
        expect((raw as any).render, slot).toBeUndefined();
        expect((raw as any).schema, slot).toBeTruthy();
      }
    }
  });
});

describe('P5e integration helpers default / disable / hide / error fallback', () => {
  test('stories album menu and pinned message menu resolve, hide and fall back', async() => {
    const host = await bootHost();
    const make = (key: string, text: string) => ({slotKey: key, icon: key, text, onClick: () => {}});
    const albumButtons = ['copyLink', 'addStories', 'rename', 'reorder', 'delete'].map((key) => make(key, key));
    const defaultAlbum = applyStoriesAlbumMenuSlots(albumButtons, {peerId: 1, albumId: 2});
    expect(defaultAlbum).toHaveLength(5);
    expect(defaultAlbum[0]).toBe(albumButtons[0]);

    await host.setPluginConfig('ui.stories.albumMenu.rename', {show: false});
    const hidden = applyStoriesAlbumMenuSlots(albumButtons, {peerId: 1, albumId: 2});
    expect(hidden).toHaveLength(4);
    expect(hidden.some((button) => button.text === 'rename')).toBe(false);

    await host.disable('ui.stories.albumMenu.delete');
    const disabled = applyStoriesAlbumMenuSlots(albumButtons, {peerId: 1, albumId: 2});
    expect(disabled.some((button) => button.text === 'delete')).toBe(true);
    expect(disabled.some((button) => button.text === 'rename')).toBe(false);

    const pinned = ['pinlist', 'unpin', 'hide'].map((key) => make(key, key));
    expect(applyPinnedMessageMenuSlots(pinned, {peerId: 1})).toHaveLength(3);
    await host.setPluginConfig('ui.chat.pinnedAction.unpin', {show: false});
    expect(applyPinnedMessageMenuSlots(pinned, {peerId: 1})).toHaveLength(2);
    await host.disable('ui.chat.pinnedAction.pinlist');
    const after = applyPinnedMessageMenuSlots(pinned, {peerId: 1});
    expect(after.some((button) => button.text === 'pinlist')).toBe(true);
    expect(after.some((button) => button.text === 'unpin')).toBe(false);

    await host.setPluginConfig('ui.chat.pinnedAction.unpin', {show: true});
    await host.enable('ui.chat.pinnedAction.pinlist');
    await host.setPluginConfig('ui.stories.albumMenu.rename', {show: true});
    await host.enable('ui.stories.albumMenu.delete');
    expect(applyStoriesAlbumMenuSlots(albumButtons, {peerId: 1, albumId: 2})).toHaveLength(5);
    expect(applyPinnedMessageMenuSlots(pinned, {peerId: 1})).toHaveLength(3);
  });

  test('throwing host component is isolated and falls back to original menu item', async() => {
    const broken = createUISlotPlugin({
      id: 'test.p5e.broken',
      name: 'Broken P5e Host',
      description: 'broken host test',
      contributions: [{
        slot: 'rtmp.action',
        key: 'copyUrl',
        id: 'rtmp.action.copyUrl',
        title: 'broken',
        priority: 200,
        schema: {type: 'host', component: 'rtmpAction', props: {}}
      }]
    });
    const host = await bootHost({plugins: [...BUILTIN_PLUGINS, broken]});
    expect(host.getPluginInfo('test.p5e.broken')?.state).toBe('active');
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <P5dSlotHost
        slot="rtmp.action"
        slotKey="copyUrl"
        hostComponent="rtmpAction"
        fallback={() => <div class="rtmp-fallback">rtmp</div>}
      />
    ), container);
    await wait();
    expect(container.querySelector('.rtmp-fallback')?.textContent).toBe('rtmp');
    dispose();
  });
});

describe('P5e Solid bindings for new slots', () => {
  test('wallet header button, folders tab and rtmp action host render fallback, hide and restore', async() => {
    const host = await bootHost();
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <div>
        <P5dSlotHost slot="wallet.header.button" slotKey="back" hostComponent="walletHeaderButton" fallback={() => <button class="wallet-back">back</button>} />
        <P5dSlotHost slot="foldersTabs.tab" slotKey="all" hostComponent="foldersTab" fallback={() => <span class="folder-all">All</span>} />
        <P5dSlotHost slot="rtmp.action" slotKey="revoke" hostComponent="rtmpAction" fallback={() => <div class="rtmp-revoke">revoke</div>} />
      </div>
    ), container);
    await wait();
    expect(container.querySelector('.wallet-back')).toBeTruthy();
    expect(container.querySelector('.folder-all')).toBeTruthy();
    expect(container.querySelector('.rtmp-revoke')).toBeTruthy();

    await host.setPluginConfig('ui.wallet.header.back', {show: false});
    await host.setPluginConfig('ui.foldersTabs.tab.all', {show: false});
    await host.setPluginConfig('ui.rtmp.action.revoke', {show: false});
    await wait();
    expect(container.querySelector('.wallet-back')).toBeNull();
    expect(container.querySelector('.folder-all')).toBeNull();
    expect(container.querySelector('.rtmp-revoke')).toBeNull();

    await host.disable('ui.wallet.header.back');
    await wait();
    expect(container.querySelector('.wallet-back')).toBeTruthy();
    await host.setPluginConfig('ui.wallet.header.back', {show: true});
    await host.enable('ui.wallet.header.back');
    await host.setPluginConfig('ui.foldersTabs.tab.all', {show: true});
    await host.setPluginConfig('ui.rtmp.action.revoke', {show: true});
    await wait();
    expect(container.querySelector('.wallet-back')).toBeTruthy();
    expect(container.querySelector('.folder-all')).toBeTruthy();
    expect(container.querySelector('.rtmp-revoke')).toBeTruthy();
    dispose();
  });
});
