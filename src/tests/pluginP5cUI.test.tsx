import type {Component} from 'solid-js';
import {render} from 'solid-js/web';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {renderSolidSlotNode} from '@/plugin/tweb/UISlotSolid';

let PopupElement: typeof import('@components/popups/indexTsx')['default'];
let PopupContext: typeof import('@components/popups/indexTsx')['PopupContext'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let registerHotReloadGuard: typeof import('@lib/solidjs/hotReloadGuardProvider')['registerHotReloadGuard'];

beforeAll(async() => {
  stubBrowserGlobals();
  [
    {default: PopupElement, PopupContext},
    {renderSolidJSTab},
    {registerHotReloadGuard}
  ] = await Promise.all([
    import('@components/popups/indexTsx'),
    import('@components/solidJsTabs/scaffoldSolidJSTab'),
    import('@lib/solidjs/hotReloadGuardProvider')
  ]);
  registerHotReloadGuard({});
}, 120_000);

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

describe('P5c popup.body slot in PopupElement.Body', () => {
  function mountBody(popupKey?: string) {
    const container = document.createElement('div');
    document.body.append(container);
    const context: any = {
      popupKey,
      register: (_kind: string, element: any) => element
    };
    const dispose = render(() => (
      <PopupContext.Provider value={context}>
        <PopupElement.Body>
          <div class="popup-body-content">popup body content</div>
        </PopupElement.Body>
      </PopupContext.Provider>
    ), container);
    return {container, dispose};
  }

  test('renders the original body for the default plugin, hides and falls back', async() => {
    const host = await bootHost();

    const stars = mountBody('stars');
    expect(stars.container.querySelector('.popup-body-content')?.textContent).toBe('popup body content');
    expect(host.getUISlots().listContributions('popup.body').some((entry) => entry.pluginId === 'ui.popup.body.stars')).toBe(true);

    const unknown = mountBody('notARealPopup');
    expect(unknown.container.querySelector('.popup-body-content')?.textContent).toBe('popup body content');

    const noKey = mountBody(undefined);
    expect(noKey.container.querySelector('.popup-body-content')?.textContent).toBe('popup body content');

    await host.setPluginConfig('ui.popup.body.stars', {show: false});
    await wait();
    expect(stars.container.querySelector('.popup-body-content')).toBeNull();

    await host.disable('ui.popup.body.stars');
    await wait();
    expect(stars.container.querySelector('.popup-body-content')?.textContent).toBe('popup body content');
    expect(host.getUISlots().listContributions('popup.body').some((entry) => entry.pluginId === 'ui.popup.body.stars')).toBe(false);

    await host.enable('ui.popup.body.stars');
    await host.setPluginConfig('ui.popup.body.stars', {show: true});
    await wait();
    expect(stars.container.querySelector('.popup-body-content')?.textContent).toBe('popup body content');

    stars.dispose();
    unknown.dispose();
    noKey.dispose();
  });
});

describe('P5c sidebar.tab slot in renderSolidJSTab', () => {
  const ExampleTab: Component = () => <div class="example-tab">example tab content</div>;

  test('renders the original tab for the default plugin, hides and falls back', async() => {
    const host = await bootHost();
    const tab: any = {payload: {demo: true}};
    const container = document.createElement('div');
    document.body.append(container);

    const mounted = renderSolidJSTab(ExampleTab, tab, container, 'Telegram.GeneralSettingsViewController');
    await mounted.ready;
    expect(container.querySelector('.example-tab')?.textContent).toBe('example tab content');
    expect(host.getUISlots().listContributions('sidebar.tab').some((entry) => entry.pluginId === 'ui.settings.tab.general')).toBe(true);

    await host.setPluginConfig('ui.settings.tab.general', {show: false});
    await wait();
    expect(container.querySelector('.example-tab')).toBeNull();

    await host.disable('ui.settings.tab.general');
    await wait();
    expect(container.querySelector('.example-tab')?.textContent).toBe('example tab content');

    await host.enable('ui.settings.tab.general');
    await host.setPluginConfig('ui.settings.tab.general', {show: true});
    await wait();
    expect(container.querySelector('.example-tab')?.textContent).toBe('example tab content');
    mounted.dispose();

    const plainContainer = document.createElement('div');
    document.body.append(plainContainer);
    const plain = renderSolidJSTab(ExampleTab, tab, plainContainer);
    await plain.ready;
    expect(plainContainer.querySelector('.example-tab')?.textContent).toBe('example tab content');
    plain.dispose();
  });

  test('renderSolidSlotNode keeps all root nodes of a fragment', () => {
    const result = renderSolidSlotNode(() => (
      <>
        <span class="frag-a">a</span>
        <span class="frag-b">b</span>
      </>
    ));
    const node = result.node as HTMLElement;
    expect(node.querySelector('.frag-a')?.textContent).toBe('a');
    expect(node.querySelector('.frag-b')?.textContent).toBe('b');
    result.dispose();
  });
});
