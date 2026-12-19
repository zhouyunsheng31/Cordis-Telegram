import {render} from 'solid-js/web';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {P5dSlotHost} from '@/plugin/tweb/P5dSlotHost';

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

async function bootHost() {
  resetPluginRuntime();
  const host = new TwebPluginHost({silent: true, getRootScope: () => createFakeScope()});
  for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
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

describe('P5d P5dSlotHost Solid binding', () => {
  test('renders the fallback by default, hides on show:false, falls back on disable, restores on enable', async() => {
    const host = await bootHost();
    const container = document.createElement('div');
    document.body.append(container);

    const dispose = render(() => (
      <P5dSlotHost
        slot="mediaEditor.topbar"
        slotKey="done"
        hostComponent="mediaEditorTopbarButton"
        fallback={() => <button class="done-fallback">Done</button>}
      />
    ), container);

    await wait();
    expect(container.querySelector('.done-fallback')?.textContent).toBe('Done');
    expect(host.getUISlots().listContributions('mediaEditor.topbar').some((c) => c.pluginId === 'ui.mediaEditor.topbar.done')).toBe(true);

    await host.setPluginConfig('ui.mediaEditor.topbar.done', {show: false});
    await wait();
    expect(container.querySelector('.done-fallback')).toBeNull();

    await host.disable('ui.mediaEditor.topbar.done');
    await wait();
    expect(container.querySelector('.done-fallback')?.textContent).toBe('Done');
    expect(host.getUISlots().listContributions('mediaEditor.topbar').some((c) => c.pluginId === 'ui.mediaEditor.topbar.done')).toBe(false);

    await host.enable('ui.mediaEditor.topbar.done');
    await host.setPluginConfig('ui.mediaEditor.topbar.done', {show: true});
    await wait();
    expect(container.querySelector('.done-fallback')?.textContent).toBe('Done');
    dispose();
  });

  test('host component errors fall back to the Solid fallback', async() => {
    const host = await bootHost();
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <P5dSlotHost
        slot="wallet.section"
        slotKey="unknownKey"
        hostComponent="walletSection"
        fallback={() => <div class="wallet-fallback">wallet</div>}
      />
    ), container);
    await wait();
    expect(container.querySelector('.wallet-fallback')?.textContent).toBe('wallet');
    dispose();
  });
});
