import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {render as renderSolid} from 'solid-js/web';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {PLUGIN_BUNDLES, resolvePluginPlan} from '@/plugin/plan';
import {UISlotRegistry} from '@/plugin/ui';
import {
  resetPluginRuntime,
  setActivePluginHost
} from '@/plugin/runtime';
import {
  resolveSlotFirstNode,
  resolveSlotFirstRaw
} from '@/plugin/tweb/uiSlotsBridge';
import {
  collectKeyedSlotNodes,
  pickKeyedSlotNode,
  pickKeyedSlotValue,
  resolveKeyedSlotNode
} from '@/plugin/tweb/uiPanelSlots';
import {
  collectPluginCenterState,
  grantExternalPermission,
  installExternalPackage,
  parseExternalPackageJson,
  reloadPluginState,
  revokeExternalPermission,
  setPluginEnabledState,
  uninstallExternalPackage
} from '@/plugin/tweb/pluginCenterModel';
import {PluginCenter} from '@/plugin/tweb/PluginCenter';
import {openPluginCenter, closePluginCenter} from '@/plugin/tweb/pluginCenterLauncher';
import type {BuiltinPlugin} from '@/plugin/types';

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

function examplePackage(name: string) {
  const dir = resolve(process.cwd(), 'examples/external-plugins', name);
  return {
    manifest: JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')),
    source: readFileSync(resolve(dir, 'dist/main.js'), 'utf8')
  };
}

let hosts: TwebPluginHost[] = [];

async function bootHost(options: Record<string, any> = {}) {
  resetPluginRuntime();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => createFakeScope(),
    externalRuntime: {
      engineMode: 'inline',
      limits: {
        initTimeoutMs: 4000,
        invocationTimeoutMs: 500,
        commandTimeoutMs: 500,
        rendererTimeoutMs: 300,
        eventTimeoutMs: 300,
        memoryLimitBytes: 2 * 1024 * 1024
      }
    },
    ...options
  });
  const plugins = options.plugins ?? BUILTIN_PLUGINS;
  for(const plugin of plugins) host.registerPlugin(plugin);
  await host.boot();
  hosts.push(host);
  setActivePluginHost(host);
  return host;
}

async function flush() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
}

async function waitFor(check: () => boolean, attempts = 80) {
  for(let i = 0; i < attempts; i++) {
    if(check()) return;
    await flush();
  }
  throw new Error('waitFor timeout');
}

afterEach(async() => {
  closePluginCenter();
  for(const host of hosts.reverse()) {
    try {
      await host.dispose();
    } catch {}
  }
  hosts = [];
  resetPluginRuntime();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  document.body.innerHTML = '';
});

describe('P3b UI panel slots and built-in plugins', () => {
  it('defines the new keyed panel slots and boots their built-in plugins as external declarative UI plugins', async() => {
    const registry = new UISlotRegistry();
    const byName = Object.fromEntries(registry.listSlots().map((slot) => [slot.name, slot]));
    for(const name of ['settings.subtab', 'settings.section', 'emoticons.tabs', 'chat.topbar.tools', 'sidebar.menu', 'profile.actions']) {
      expect(byName[name], name).toBeTruthy();
      expect(byName[name].kind, name).toBe('first');
      expect(byName[name].keyed, name).toBe(true);
      expect(byName[name].visibility, name).toBe('external');
    }
    expect(byName['popup.closeButton']).toBeTruthy();
    expect(byName['popup.closeButton'].keyed).toBe(false);
    expect(byName['popup.closeButton'].kind).toBe('first');

    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    const expectedNew = [
      'ui.settings.subtabs.account', 'ui.settings.subtabs.data',
      'ui.settings.section.wallet', 'ui.settings.section.premium',
      'ui.emoticons.tabs.core', 'ui.emoticons.tabs.media',
      'ui.chat.topbar.search', 'ui.chat.topbar.menu',
      'ui.sidebar.menu.main', 'ui.sidebar.menu.discovery',
      'ui.profile.actions.edit', 'ui.profile.actions.menu',
      'ui.popups.close', 'ui.settings.pluginCenter'
    ];
    for(const id of expectedNew) {
      expect(rows.get(id)?.enabled, id).toBe(true);
      expect(UI_PLUGIN_IDS).toContain(id);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);
    expect(PLUGIN_BUNDLES.ui.plugins?.map((row: any) => row.id)).toEqual([...UI_PLUGIN_IDS]);

    const host = await bootHost();
    for(const id of expectedNew) {
      const info = host.getPluginInfo(id)!;
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject).toEqual(['uiContributions']);
    }
    const pluginsByKey = (slot: string) => Object.fromEntries(host.getUISlots().listContributions(slot)
      .map((item) => [item.key ?? item.id, item.pluginId]));
    expect(pluginsByKey('settings.subtab')).toEqual({
      notifications: 'ui.settings.subtabs.account',
      privacy: 'ui.settings.subtabs.account',
      general: 'ui.settings.subtabs.account',
      data: 'ui.settings.subtabs.data',
      folders: 'ui.settings.subtabs.data',
      stickers: 'ui.settings.subtabs.data',
      speakers: 'ui.settings.subtabs.data'
    });
    expect(pluginsByKey('settings.section')).toEqual({
      wallet: 'ui.settings.section.wallet',
      premium: 'ui.settings.section.premium'
    });
    expect(pluginsByKey('emoticons.tabs')).toEqual({
      search: 'ui.emoticons.tabs.core',
      emoji: 'ui.emoticons.tabs.core',
      delete: 'ui.emoticons.tabs.core',
      stickers: 'ui.emoticons.tabs.media',
      gifs: 'ui.emoticons.tabs.media'
    });
    expect(pluginsByKey('chat.topbar.tools')).toEqual({
      back: 'ui.chat.topbar.back',
      call: 'ui.chat.topbar.call',
      groupCall: 'ui.chat.topbar.groupCall',
      groupCallMenu: 'ui.chat.topbar.groupCall',
      search: 'ui.chat.topbar.search',
      logFilters: 'ui.chat.topbar.search',
      more: 'ui.chat.topbar.menu'
    });
    expect(pluginsByKey('sidebar.menu')).toEqual({
      savedMessages: 'ui.sidebar.menu.main',
      archive: 'ui.sidebar.menu.main',
      contacts: 'ui.sidebar.menu.main',
      settings: 'ui.sidebar.menu.main',
      news: 'ui.sidebar.menu.discovery',
      stories: 'ui.sidebar.menu.discovery',
      wallet: 'ui.sidebar.menu.discovery',
      calls: 'ui.sidebar.menu.discovery'
    });
    expect(pluginsByKey('profile.actions')).toEqual({
      edit: 'ui.profile.actions.edit',
      menu: 'ui.profile.actions.menu'
    });
    expect(pluginsByKey('popup.closeButton')).toEqual({
      popupCloseButton: 'ui.popups.close'
    });
    expect(host.getUISlots().listContributions('settings.page')
      .find((item) => item.key === 'pluginCenter')?.pluginId).toBe('ui.settings.pluginCenter');

    const minimal = resolvePluginPlan({
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: '',
      profile: 'minimal'
    });
    for(const id of expectedNew) expect(minimal.disabled[id]).toBe('config:profile');
  });

  it('pluginizes each panel with host components, falls back when disabled, hides on show:false and isolates failures', async() => {
    const host = await bootHost();
    setActivePluginHost(host);

    const makeNode = (tag: string, className: string, text: string) => {
      const el = document.createElement(tag);
      el.className = className;
      el.textContent = text;
      return el;
    };

    // 1) settings.subtab: plugin host owns the row; fallback is original row; disable restores fallback
    const subtabCtx = () => ({
      hostComponents: {
        settingsSubtabRow: (props: any) => makeNode('div', `subtab-plugin-${props.subtab}`, `plugin:${props.subtab}`)
      }
    });
    expect((resolveSlotFirstNode('settings.subtab', {key: 'notifications', ...subtabCtx()})!.node as HTMLElement).className)
      .toBe('subtab-plugin-notifications');
    expect((pickKeyedSlotNode('settings.subtab', 'notifications', subtabCtx(), () => makeNode('div', 'subtab-fallback', 'fallback')) as HTMLElement).className)
      .toBe('subtab-plugin-notifications');
    await host.disable('ui.settings.subtabs.account');
    expect((pickKeyedSlotNode('settings.subtab', 'notifications', subtabCtx(), () => makeNode('div', 'subtab-fallback', 'fallback')) as HTMLElement).className)
      .toBe('subtab-fallback');
    await host.setPluginConfig('ui.settings.subtabs.data', {show: false});
    expect(resolveSlotFirstNode('settings.subtab', {key: 'data', ...subtabCtx()})?.node).toBeNull();
    // disable plugin -> even show:false config no longer claims the key: falls back
    await host.disable('ui.settings.subtabs.data');
    expect((pickKeyedSlotNode('settings.subtab', 'data', subtabCtx(), () => makeNode('div', 'subtab-fallback', 'fallback')) as HTMLElement).className)
      .toBe('subtab-fallback');

    // 2) settings.section
    const exchangeCtx = {hostComponents: {settingsSection: (props: any) => makeNode('section', `section-${props.section}`, 'section')}};
    expect((resolveSlotFirstNode('settings.section', {key: 'premium', ...exchangeCtx})!.node as HTMLElement).className).toBe('section-premium');
    await host.disable('ui.settings.section.premium');
    expect(pickKeyedSlotNode('settings.section', 'premium', exchangeCtx, () => makeNode('section', 'section-fallback', 'fallback'))!.textContent).toBe('fallback');

    // 3) emoticons.tabs: collect all keyed nodes, fallback per key, skip hidden keys
    const emoticonsCtx = {
      hostComponents: {
        emoticonsTabButton: (props: any) => makeNode('button', `tab-${props.tab}`, `tab:${props.tab}`)
      }
    };
    const keys = ['search', 'emoji', 'stickers', 'gifs', 'delete'];
    let nodes = collectKeyedSlotNodes('emoticons.tabs', keys, emoticonsCtx, (key) => makeNode('button', `fallback-${key}`, `fallback:${key}`));
    expect(nodes.map((node) => (node as HTMLElement).className)).toEqual(keys.map((key) => `tab-${key}`));
    await host.disable('ui.emoticons.tabs.media');
    nodes = collectKeyedSlotNodes('emoticons.tabs', keys, emoticonsCtx, (key) => makeNode('button', `fallback-${key}`, `fallback:${key}`));
    expect(nodes.map((node) => (node as HTMLElement).className)).toEqual([
      'tab-search', 'tab-emoji', 'fallback-stickers', 'fallback-gifs', 'tab-delete'
    ]);
    await host.setPluginConfig('ui.emoticons.tabs.core', {show: false});
    nodes = collectKeyedSlotNodes('emoticons.tabs', keys, emoticonsCtx, (key) => makeNode('button', `fallback-${key}`, `fallback:${key}`));
    expect(nodes.map((node) => (node as HTMLElement).className)).toEqual(['fallback-stickers', 'fallback-gifs']);

    // 4) chat.topbar.tools
    const topbarCtx = {hostComponents: {chatTopbarButton: (props: any) => makeNode('button', `topbar-${props.button}`, props.button)}};
    expect((resolveKeyedSlotNode('chat.topbar.tools', 'search', topbarCtx).node as HTMLElement).className).toBe('topbar-search');
    expect((resolveKeyedSlotNode('chat.topbar.tools', 'more', topbarCtx).node as HTMLElement).className).toBe('topbar-more');
    await host.disable('ui.chat.topbar.menu');
    expect(pickKeyedSlotNode('chat.topbar.tools', 'more', topbarCtx, () => makeNode('button', 'topbar-fallback', 'fallback'))!.textContent).toBe('fallback');

    // 5) sidebar.menu raw host object value
    const sidebarCtx = {
      hostComponents: {
        sidebarMenuItem: (props: any) => ({id: `menu-${props.item}`, text: `item:${props.item}`, onClick: () => {}})
      }
    };
    expect((pickKeyedSlotValue('sidebar.menu', 'savedMessages', sidebarCtx, () => ({id: 'fallback'})) as any).id).toBe('menu-savedMessages');
    await host.disable('ui.sidebar.menu.main');
    expect((pickKeyedSlotValue('sidebar.menu', 'savedMessages', sidebarCtx, () => ({id: 'fallback'})) as any).id).toBe('fallback');
    expect((pickKeyedSlotValue('sidebar.menu', 'stories', sidebarCtx, () => ({id: 'fallback'})) as any).id).toBe('menu-stories');

    // 6) profile.actions
    const profileCtx = {hostComponents: {profileActionButton: (props: any) => makeNode('button', `profile-${props.action}`, props.action)}};
    expect((resolveKeyedSlotNode('profile.actions', 'edit', profileCtx).node as HTMLElement).className).toBe('profile-edit');
    await host.disable('ui.profile.actions.edit');
    expect(pickKeyedSlotNode('profile.actions', 'edit', profileCtx, () => makeNode('button', 'profile-fallback', 'fallback'))!.textContent).toBe('fallback');
    expect((resolveKeyedSlotNode('profile.actions', 'menu', profileCtx).node as HTMLElement).className).toBe('profile-menu');

    // 7) popup.closeButton
    const popupCtx = {hostComponents: {popupCloseButton: () => makeNode('button', 'popup-close-plugin', 'x')}};
    expect((resolveSlotFirstNode('popup.closeButton', popupCtx)!.node as HTMLElement).className).toBe('popup-close-plugin');
    await host.setPluginConfig('ui.popups.close', {show: false});
    expect(resolveSlotFirstNode('popup.closeButton', popupCtx)?.node).toBeNull();
    await host.disable('ui.popups.close');
    expect(resolveSlotFirstNode('popup.closeButton', popupCtx)).toBeUndefined();
    expect((pickKeyedSlotNode('popup.closeButton', '', popupCtx, () => makeNode('button', 'popup-fallback', 'fallback')) as HTMLElement).textContent).toBe('fallback');

    // failure isolation: a broken host component reports error and falls back
    const broken: BuiltinPlugin = {
      manifest: {
        id: 'ext.broken-panel',
        name: 'Broken Panel',
        version: '1.0.0',
        order: 300,
        visibility: 'external',
        inject: ['uiContributions'],
        contributes: {ui: [{
          slot: 'emoticons.tabs',
          key: 'emoji',
          id: 'broken-emoji',
          priority: 500,
          schema: {type: 'host', component: 'emoticonsTabButton', props: {tab: 'emoji'}}
        }]}
      },
      component: {name: 'ext.broken-panel', inject: ['uiContributions'], apply() {}},
      defaultConfig: {show: true}
    };
    const brokenHost = await bootHost({plugins: [...BUILTIN_PLUGINS, broken]});
    setActivePluginHost(brokenHost);
    const brokenCtx = {
      hostComponents: {
        emoticonsTabButton: () => {
          throw new Error('boom panel');
        }
      }
    };
    const emitted = brokenHost.getUISlots().resolveFirst('emoticons.tabs', {key: 'emoji', ...brokenCtx});
    expect(emitted).toBeUndefined();
    expect(brokenHost.getLogs().some((entry) => entry.level === 'error' && /failed during render/.test(entry.message))).toBe(true);
    const fallbackNode = pickKeyedSlotNode('emoticons.tabs', 'emoji', brokenCtx, () => makeNode('button', 'emoji-fallback', 'fallback'));
    expect((fallbackNode as HTMLElement).className).toBe('emoji-fallback');
  });
});

describe('P3b Plugin Center model', () => {
  it('collects built-in + external status, plan diagnostics/sources and never auto-grants external permissions', async() => {
    const host = await bootHost({
      config: [{id: 'no-such-plugin', enabled: true}]
    });
    setActivePluginHost(host);

    let state = collectPluginCenterState(host);
    expect(state.kernelActive).toBe(true);
    expect(state.kernelEnabled).toBe(true);
    expect(state.profile).toBe('standard');
    expect(state.layers).toContain('buildDefaults');
    expect(state.diagnostics.some((item) => item.code === 'unknown-plugin')).toBe(true);
    expect(state.counts.builtin).toBe(BUILTIN_PLUGINS.length);
    expect(state.plugins.find((item) => item.id === 'ui.settings.pluginCenter')).toMatchObject({
      group: 'ui',
      enabled: true,
      state: 'active',
      visibility: 'external',
      planEnabled: true
    });
    const uiPlugin = state.plugins.find((item) => item.id === 'svc.media')!;
    expect(uiPlugin.group).toBe('domain');
    expect(uiPlugin.visibility).toBe('trusted');
    expect(state.plugins.find((item) => item.id === 'markdown')?.group).toBe('renderer');

    const pkg = examplePackage('word-count');
    const installed = await installExternalPackage(host, pkg);
    expect(installed.ok).toBe(true);
    expect(installed.pluginId).toBe('org.example.word-count');

    state = collectPluginCenterState(host);
    expect(state.external).toHaveLength(1);
    const external = state.external[0];
    expect(external.id).toBe('org.example.word-count');
    expect(external.grantedPermissions).toEqual([]);
    expect(external.requiredPermissions.sort()).toEqual([...pkg.manifest.permissions].sort());
    expect(external.permissions.every((permission) => !permission.granted && permission.required)).toBe(true);
    expect(external.permissions.find((permission) => permission.permission === 'message.read:selected')?.risk).toBe('medium');
    expect(external.origin).toBe('local');
    expect(external.verification).toBe('unverified');

    // grant is explicit and reflected in state + broker
    const granted = await grantExternalPermission(host, external.id, 'commands.register');
    expect(granted.ok).toBe(true);
    state = collectPluginCenterState(host);
    expect(state.external[0].grantedPermissions).toContain('commands.register');
    expect(state.external[0].permissions.find((p) => p.permission === 'commands.register')?.granted).toBe(true);
    expect(host.getExternalRuntime().getPermissions(external.id)?.granted).toContain('commands.register');

    // revoke
    const revoked = await revokeExternalPermission(host, external.id, 'commands.register');
    expect(revoked.ok).toBe(true);
    expect(host.getExternalRuntime().getPermissions(external.id)?.granted).not.toContain('commands.register');

    // invalid package JSON parsing / install errors
    expect(parseExternalPackageJson('not json').ok).toBe(false);
    expect(parseExternalPackageJson('{"manifest": {}}').ok).toBe(false);
    expect((await installExternalPackage(host, {manifest: {id: 'bad'}, source: 'x'})).ok).toBe(false);

    // uninstall removes adapter and host plugin registration
    const uninstalled = await uninstallExternalPackage(host, external.id);
    expect(uninstalled.ok).toBe(true);
    state = collectPluginCenterState(host);
    expect(state.external).toHaveLength(0);
    expect(state.plugins.some((item) => item.id === external.id)).toBe(false);
  });

  it('revoking an external permission immediately invalidates behavior', async() => {
    const host = await bootHost();
    setActivePluginHost(host);
    const pkg = examplePackage('word-count');
    await installExternalPackage(host, pkg);
    for(const permission of pkg.manifest.permissions) {
      const result = await grantExternalPermission(host, pkg.manifest.id, permission);
      expect(result.ok).toBe(true);
    }
    await waitFor(() => host.getPluginInfo(pkg.manifest.id)?.state === 'active' && !!host.getExternalRuntime().list()[0]?.active);
    await flush();
    const run = () => host.getExternalRuntime().runCommand(pkg.manifest.id, 'wordCount', {selectionText: 'hello world'});
    const result: any = await run();
    expect(result.ok).toBe(true);

    const revoke = await revokeExternalPermission(host, pkg.manifest.id, 'message.read:selected');
    expect(revoke.ok).toBe(true);
    const afterRevoke: any = await run();
    expect(afterRevoke.ok).toBe(false);
    expect(afterRevoke.error?.code).toBe('E_PERMISSION_DENIED');
  });

  it('persists enable/disable through the config patch / plan and reloads cleanly', async() => {
    const host = await bootHost();
    setActivePluginHost(host);

    const disable = await setPluginEnabledState(host, 'ui.popups.close', false);
    expect(disable.ok).toBe(true);
    expect(host.getPluginInfo('ui.popups.close')?.enabled).toBe(false);
    expect(host.getPluginInfo('ui.popups.close')?.state).toBe('disabled');
    const stored = JSON.parse(localStorage.getItem('tweb.plugins.config') || '[]');
    expect(stored.find((row: any) => row.id === 'ui.popups.close')?.enabled).toBe(false);
    let state = collectPluginCenterState(host);
    expect(state.plugins.find((item) => item.id === 'ui.popups.close')).toMatchObject({
      enabled: false,
      planEnabled: false,
      enabledSource: 'localPatch'
    });

    // a fresh host on the same storage boots with the persisted config
    const secondHost = await bootHost();
    expect(secondHost.getPluginInfo('ui.popups.close')?.enabled).toBe(false);

    const enable = await setPluginEnabledState(secondHost, 'ui.popups.close', true);
    expect(enable.ok).toBe(true);
    expect(secondHost.getPluginInfo('ui.popups.close')?.enabled).toBe(true);
    expect(secondHost.getPluginInfo('ui.popups.close')?.state).toBe('active');

    // required plugin cannot be disabled from the center
    const required = await setPluginEnabledState(secondHost, 'app-bridge', false);
    expect(required.ok).toBe(false);
    expect(required.error).toContain('Required plugin');

    // reload works for an enabled plugin, refuses disabled ones
    const reloaded = await reloadPluginState(secondHost, 'ui.theme.tokens');
    expect(reloaded.ok).toBe(true);
    await secondHost.disable('ui.theme.tokens');
    const reloadDisabled = await reloadPluginState(secondHost, 'ui.theme.tokens');
    expect(reloadDisabled.ok).toBe(false);

    // URL layer still wins over persisted local patch (plan layer order)
    const urlHost = await bootHost({search: '?plugins=-ui.bubble.time'});
    expect(urlHost.getPluginInfo('ui.bubble.time')?.enabled).toBe(false);
    await setPluginEnabledState(urlHost, 'ui.bubble.time', true);
    expect(urlHost.getPluginInfo('ui.bubble.time')?.enabled).toBe(false);
    state = collectPluginCenterState(urlHost);
    expect(state.plugins.find((item) => item.id === 'ui.bubble.time')?.disabledReason).toContain('url');
  });

  it('renders the Plugin Center panel with toggle/reload, explicit grant confirmation, install and uninstall', async() => {
    const host = await bootHost();
    setActivePluginHost(host);
    const pkg = examplePackage('word-count');
    await installExternalPackage(host, pkg);

    const container = document.createElement('div');
    document.body.append(container);
    const dispose = renderSolid(() => <PluginCenter host={host} />, container);
    await flush();

    expect(container.querySelector('[data-plugin-center="root"]')).toBeTruthy();
    expect(container.querySelector('[data-plugin-center="plan-summary"]')?.textContent).toContain('kernel enabled');
    expect(container.querySelector('[data-plugin-center="diagnostics"]')).toBeTruthy();
    expect(container.querySelector('[data-plugin-id="ui.chat.topbar.search"]')).toBeTruthy();
    const externalRow = () => container.querySelector('[data-external-plugin-id="org.example.word-count"]') as HTMLElement;
    expect(externalRow()).toBeTruthy();
    const perm = () => externalRow().querySelector('[data-permission="commands.register"]') as HTMLElement;
    expect(perm().dataset.granted).toBe('0');

    // Grant requires explicit click on "授予…" then "确认授予"
    (perm().querySelector('.plugin-center-grant') as HTMLElement).click();
    await flush();
    expect(host.getExternalRuntime().getPermissions('org.example.word-count')?.granted).toEqual([]);
    expect(perm().querySelector('.plugin-center-confirm-grant')).toBeTruthy();
    (perm().querySelector('.plugin-center-confirm-grant') as HTMLElement).click();
    await waitFor(() => perm().dataset.granted === '1');
    expect(host.getExternalRuntime().getPermissions('org.example.word-count')?.granted).toContain('commands.register');

    // Revoke is one explicit click and updates state
    (perm().querySelector('.plugin-center-revoke') as HTMLElement).click();
    await waitFor(() => perm().dataset.granted === '0');
    expect(host.getExternalRuntime().getPermissions('org.example.word-count')?.granted).not.toContain('commands.register');

    // Toggle a built-in plugin from the panel (persisted)
    const builtinRow = () => container.querySelector('[data-plugin-id="ui.bubble.time"]') as HTMLElement;
    expect(builtinRow().querySelector('[data-plugin-state]')?.getAttribute('data-plugin-state')).toBe('active');
    (builtinRow().querySelector('.plugin-center-toggle') as HTMLElement).click();
    await waitFor(() => host.getPluginInfo('ui.bubble.time')?.enabled === false);
    await flush();
    expect(builtinRow().querySelector('[data-plugin-state]')?.getAttribute('data-plugin-state')).toBe('disabled');
    expect(JSON.parse(localStorage.getItem('tweb.plugins.config') || '[]')
      .find((row: any) => row.id === 'ui.bubble.time')?.enabled).toBe(false);

    // Uninstall external package from the panel
    (externalRow().querySelector('.plugin-center-uninstall') as HTMLElement).click();
    await waitFor(() => collectPluginCenterState(host).external.length === 0);
    await flush();
    expect(container.querySelector('[data-external-plugin-id="org.example.word-count"]')).toBeNull();

    // Install local package through the panel textarea: no permissions auto-granted
    const textarea = container.querySelector('.plugin-center-package-input') as HTMLTextAreaElement;
    const messageCard = examplePackage('message-card');
    textarea.value = JSON.stringify(messageCard);
    textarea.dispatchEvent(new Event('input', {bubbles: true}));
    await flush();
    (container.querySelector('.plugin-center-install') as HTMLElement).click();
    await waitFor(() => collectPluginCenterState(host).external.length === 1);
    await flush();
    const installed = collectPluginCenterState(host).external[0];
    expect(installed.id).toBe('org.example.message-card');
    expect(installed.grantedPermissions).toEqual([]);
    expect(container.querySelector('[data-external-plugin-id="org.example.message-card"]')).toBeTruthy();

    // invalid package JSON reports an inline error
    textarea.value = '{"manifest": {}}';
    textarea.dispatchEvent(new Event('input', {bubbles: true}));
    await flush();
    (container.querySelector('.plugin-center-install') as HTMLElement).click();
    await flush();
    expect(container.querySelector('[data-plugin-center="message"]')?.textContent).toContain('source');
    dispose();
  });

  it('opens the Plugin Center overlay from the launcher and closes it', async() => {
    const host = await bootHost();
    setActivePluginHost(host);
    const opened = openPluginCenter();
    expect(opened).toBeTruthy();
    await flush();
    expect(document.querySelector('[data-plugin-center="root"]')).toBeTruthy();
    const closeBtn = document.querySelector('.plugin-center-close') as HTMLElement;
    expect(closeBtn).toBeTruthy();
    closeBtn.click();
    await flush();
    expect(document.querySelector('[data-plugin-center="root"]')).toBeNull();
  });
});
