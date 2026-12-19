import {Show} from 'solid-js';
import {render as renderSolid} from 'solid-js/web';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {PLUGIN_BUNDLES, resolvePluginPlan} from '@/plugin/plan';
import {UISlotRegistry} from '@/plugin/ui';
import {
  getServiceVisibility,
  PluginVisibilityError
} from '@/plugin/visibility';
import type {ServiceVisibility} from '@/plugin/types';
import {
  getActivePluginHost,
  resetPluginRuntime,
  setActivePluginHost
} from '@/plugin/runtime';
import {
  appendSlotList,
  getUISlotRegistry,
  resolveSlotFirstNode,
  resolveSlotKeyedNodes
} from '@/plugin/tweb/uiSlotsBridge';
import {
  applyThemeSlotTokens,
  resetThemeSlotTokensForTests
} from '@/plugin/tweb/themeSlotTokens';
import {UISlotFirst, createKeyedSlotAccessor, renderSolidSlotNode} from '@/plugin/tweb/UISlotSolid';
import type {BuiltinPlugin} from '@/plugin/types';
import type {UISlotDefinition} from '@/plugin/ui';

function createFakeScope() {
  const scope: any = {
    managers: {
      appMessagesManager: {sendText: vi.fn(async () => ({ok: true}))},
      appChatsManager: {getChat: vi.fn(async (id: any) => ({id}))},
      appUsersManager: {getUser: vi.fn(async (id: any) => ({id}))},
      appStateManager: {getState: vi.fn(() => ({settings: {}})), setByKey: vi.fn()},
      appAccountManager: {},
      apiManager: {invokeApi: vi.fn(async () => ({}))},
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

async function bootHost(plugins: any[] = BUILTIN_PLUGINS, options: Record<string, any> = {}) {
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => options.scope ?? createFakeScope(),
    ...options
  });
  for(const plugin of plugins) {
    if(Array.isArray(plugin)) host.registerPlugin(plugin[0], plugin[1]);
    else host.registerPlugin(plugin);
  }
  activeHosts.push(host);
  await host.boot();
  return host;
}

function externalManifestPlugin(id: string, contributes: any[], options: {
  visibility?: ServiceVisibility;
  defaultConfig?: Record<string, any>;
  inject?: string[];
} = {}): BuiltinPlugin {
  const manifest = {
    id,
    name: `Test ${id}`,
    version: '1.0.0',
    order: 200,
    visibility: options.visibility ?? 'external',
    inject: options.inject ?? [],
    defaultConfig: options.defaultConfig ?? {},
    contributes: {ui: contributes}
  };
  return {
    manifest,
    component: {name: id, inject: manifest.inject, apply() {}},
    defaultConfig: manifest.defaultConfig
  };
}

let activeHost: TwebPluginHost | undefined;

beforeEach(() => {
  resetPluginRuntime();
});

afterEach(async () => {
  if(activeHost) {
    try {
      await activeHost.dispose();
    } catch {}
    activeHost = undefined;
  }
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
  document.head.querySelectorAll('[data-test-slot-style]').forEach((el) => el.remove());
});

describe('UISlotRegistry core', () => {
  it('defines the built-in slot catalog with kinds and keyed flags', () => {
    const registry = new UISlotRegistry();
    const slots = registry.listSlots();
    const byName = Object.fromEntries(slots.map((slot) => [slot.name, slot]));
    for(const name of [
      'bubble.time', 'bubble.edited', 'bubble.views', 'bubble.status', 'bubble.replies',
      'bubble.parts', 'bubble.after', 'composer.toolbar', 'composer.toolbar.extra',
      'sidebar.section', 'sidebar.section.extra', 'settings.page', 'theme.tokens'
    ]) {
      expect(byName[name], name).toBeTruthy();
    }
    expect(byName['bubble.time'].kind).toBe('first');
    expect(byName['bubble.parts'].kind).toBe('list');
    expect(byName['composer.toolbar'].kind).toBe('first');
    expect(byName['composer.toolbar'].keyed).toBe(true);
    expect(byName['sidebar.section'].keyed).toBe(true);
    expect(byName['settings.page'].keyed).toBe(true);
    expect(byName['theme.tokens'].kind).toBe('tokens');
    expect(byName['bubble.time'].visibility).toBe('external');
  });

  it('orders contributions by priority, order and registration sequence; supports disposal', () => {
    const registry = new UISlotRegistry();
    registry.setErrorHandler(() => {});
    const definition: UISlotDefinition = {name: 'test.list', description: 'test', kind: 'list'};
    registry.defineSlot(definition);

    const seen: string[] = [];
    const subscribe = registry.subscribe(() => seen.push('changed'));
    const disposeA = registry.registerContribution({slot: 'test.list', id: 'a', priority: 1, order: 5, render: () => 'a'});
    const disposeB = registry.registerContribution({slot: 'test.list', id: 'b', priority: 10, order: 2, render: () => 'b'});
    const disposeC = registry.registerContribution({slot: 'test.list', id: 'c', priority: 10, order: 1, render: () => 'c'});
    registry.registerContribution({slot: 'test.list', id: 'd', priority: 10, order: 1, render: () => 'd'});

    expect(registry.listContributions('test.list').map((item) => item.id)).toEqual(['c', 'd', 'b', 'a']);
    expect(registry.resolveAll('test.list').map((item) => item.output)).toEqual(['c', 'd', 'b', 'a']);
    expect(seen.length).toBeGreaterThan(0);

    disposeC();
    disposeC();
    expect(registry.listContributions('test.list').map((item) => item.id)).toEqual(['d', 'b', 'a']);
    expect(registry.resolveFirst('test.list')?.output).toBe('d');

    expect(() => registry.registerContribution({slot: 'test.list', id: 'd', render: () => 'dup'})).toThrow(/duplicate/);
    expect(() => registry.registerContribution({slot: 'missing.slot', id: 'x', render: () => 'x'})).toThrow(/unknown slot/);
    expect(() => registry.registerContribution({slot: 'test.list', id: 'nosource'} as any)).toThrow(/needs a schema/);
    expect(() => registry.registerContribution({slot: 'test.list', id: 'decl', schema: undefined} as any)).toThrow(/needs a schema/);
    disposeA();
    disposeB();
    expect(registry.listContributions('test.list').map((item) => item.id)).toEqual(['d']);
    subscribe();
  });

  it('resolveFirst handles null claim, decline, match, when and failure fallthrough', () => {
    const registry = new UISlotRegistry();
    registry.defineSlot({name: 'test.first', description: 'test', kind: 'first'});
    const errors: any[] = [];
    registry.setErrorHandler((info) => errors.push(info));

    let matchedContext: any;
    registry.registerContribution({
      slot: 'test.first',
      id: 'decline',
      priority: 50,
      render: () => undefined
    });
    registry.registerContribution({
      slot: 'test.first',
      id: 'thrower',
      priority: 40,
      render: () => {
        throw new Error('render exploded');
      }
    });
    registry.registerContribution({
      slot: 'test.first',
      id: 'matcher',
      priority: 30,
      match: (ctx) => {
        matchedContext = ctx;
        return ctx.flag === true;
      },
      render: () => 'matched'
    });
    registry.registerContribution({
      slot: 'test.first',
      id: 'when',
      priority: 20,
      when: {equals: {kind: 'special'}, exists: ['value']},
      render: () => 'when-result'
    });
    registry.registerContribution({
      slot: 'test.first',
      id: 'fallback',
      priority: 1,
      render: () => 'fallback'
    });

    expect(registry.resolveFirst('test.first', {flag: true, kind: 'other'})?.output).toBe('matched');
    expect(matchedContext).toEqual({flag: true, kind: 'other'});
    expect(errors.map((item) => item.contributionId)).toContain('thrower');
    expect(registry.resolveFirst('test.first', {flag: false, kind: 'special', value: 1})?.output).toBe('when-result');
    expect(registry.resolveFirst('test.first', {flag: false, kind: 'special'})?.output).toBe('fallback');

    registry.registerContribution({
      slot: 'test.first',
      id: 'claimer',
      priority: 100,
      render: () => null
    });
    const hidden = registry.resolveFirst('test.first', {flag: true});
    expect(hidden?.contribution.id).toBe('claimer');
    expect(hidden?.output).toBeNull();

    // a throwing contribution is reported and skipped; nothing escapes
    const failingRegistry = new UISlotRegistry();
    failingRegistry.defineSlot({name: 'test.fail', description: 'test', kind: 'first'});
    const failures: any[] = [];
    failingRegistry.setErrorHandler((info) => failures.push(info));
    failingRegistry.registerContribution({slot: 'test.fail', id: 'bad-match', match: () => { throw new Error('match'); }, render: () => 'never'});
    failingRegistry.registerContribution({slot: 'test.fail', id: 'bad-render', render: () => { throw new Error('render'); }});
    failingRegistry.registerContribution({slot: 'test.fail', id: 'ok', priority: -1, render: () => 'ok'});
    expect(failingRegistry.resolveFirst('test.fail', {})?.output).toBe('ok');
    expect(failures.map((item) => item.phase)).toEqual(['match', 'render']);
  });

  it('resolves keyed slots per key and keeps a null winner as claimed hide', () => {
    const registry = new UISlotRegistry();
    registry.setErrorHandler(() => {});
    registry.defineSlot({name: 'test.keyed', description: 'test', kind: 'first', keyed: true});
    expect(() => registry.registerContribution({slot: 'test.keyed', id: 'no-key', render: () => 'x'})).toThrow(/keyed/);

    registry.registerContribution({slot: 'test.keyed', id: 'low-x', key: 'x', priority: 1, render: () => 'low-x'});
    registry.registerContribution({slot: 'test.keyed', id: 'high-x', key: 'x', priority: 5, render: () => 'high-x'});
    registry.registerContribution({slot: 'test.keyed', id: 'hide-y', key: 'y', priority: 1, render: () => null});
    registry.registerContribution({slot: 'test.keyed', id: 'low-y', key: 'y', priority: 0, render: () => 'low-y'});
    registry.registerContribution({slot: 'test.keyed', id: 'z', key: 'z', priority: 1, render: () => 'z'});

    expect(registry.resolveFirst('test.keyed', {key: 'x'})?.output).toBe('high-x');
    expect(registry.resolveFirst('test.keyed', {key: 'nope'})).toBeUndefined();
    expect(registry.resolveFirst('test.keyed', {})).toBeUndefined();

    const keyed = registry.resolveKeyed('test.keyed', {});
    expect(keyed.order).toEqual(['x', 'y', 'z']);
    expect(keyed.byKey['x'].output).toBe('high-x');
    expect(keyed.byKey['y'].contribution.id).toBe('hide-y');
    expect(keyed.byKey['y'].output).toBeNull();
    expect(keyed.byKey['z'].output).toBe('z');
    expect(registry.listKeys('test.keyed')).toEqual(['x', 'y', 'z']);
  });

  it('merges tokens with higher priority winning and respects show:false', () => {
    const registry = new UISlotRegistry();
    registry.defineSlot({name: 'test.tokens', description: 'test', kind: 'tokens'});
    registry.registerContribution({
      slot: 'test.tokens',
      id: 'low',
      priority: 1,
      render: () => ({'--a': 'low-a', '--b': 'low-b', bad: {object: true}})
    });
    registry.registerContribution({
      slot: 'test.tokens',
      id: 'high',
      priority: 10,
      render: () => ({'--a': 'high-a', '--c': 42})
    });
    registry.registerContribution({
      slot: 'test.tokens',
      id: 'hidden',
      priority: 100,
      pluginConfig: {show: false},
      render: () => ({'--d': 'hidden'})
    });

    expect(registry.resolveTokens('test.tokens', {})).toEqual({
      '--a': 'high-a',
      '--b': 'low-b',
      '--c': '42'
    });
  });

  it('renders declarative schema safely and dispatches actions', () => {
    const registry = new UISlotRegistry();
    registry.defineSlot({name: 'test.ui', description: 'test', kind: 'list'});
    const actions: any[] = [];
    registry.setActionDispatcher((payload) => actions.push(payload));
    const errors: any[] = [];
    registry.setErrorHandler((info) => errors.push(info));

    registry.registerContribution({
      slot: 'test.ui',
      id: 'tree',
      schema: {
        type: 'fragment',
        children: [
          {type: 'text', text: 'hello'},
          {
            type: 'element',
            tag: 'button',
            className: 'tree-btn',
            text: 'Press',
            attrs: {
              'title': 'tip',
              'data-kind': 'demo',
              'aria-label': 'Press me',
              'onclick': 'alert(1)',
              'style': 'color:red'
            },
            action: 'pressed',
            payload: {n: 1}
          },
          {type: 'host', component: 'stamp', props: {label: 'host'}}
        ]
      },
      pluginConfig: {},
      pluginId: 'test.declarative'
    });
    registry.registerContribution({
      slot: 'test.ui',
      id: 'bad-tag',
      schema: {type: 'element', tag: 'script', text: 'alert(1)'}
    });
    registry.registerContribution({
      slot: 'test.ui',
      id: 'unknown-host',
      schema: {type: 'host', component: 'not-there'}
    });

    const ctx = {
      hostComponents: {
        stamp: (props: any) => {
          const span = document.createElement('span');
          span.className = 'host-stamp';
          span.textContent = props.label;
          return span;
        }
      }
    };
    const resolved = registry.resolveAll('test.ui', ctx);
    expect(resolved.map((item) => item.contribution.id)).toEqual(['tree']);
    const fragment = resolved[0].output as DocumentFragment;
    const button = fragment.querySelector('button.tree-btn') as HTMLButtonElement;
    expect(fragment.textContent).toContain('hello');
    expect(button).toBeTruthy();
    expect(button.textContent).toBe('Press');
    expect(button.getAttribute('title')).toBe('tip');
    expect(button.getAttribute('data-kind')).toBe('demo');
    expect(button.getAttribute('aria-label')).toBe('Press me');
    expect(button.hasAttribute('onclick')).toBe(false);
    expect(button.hasAttribute('style')).toBe(false);
    expect(button.getAttribute('role')).toBeNull();
    expect(fragment.querySelector('.host-stamp')?.textContent).toBe('host');

    button.click();
    expect(actions).toEqual([{
      slot: 'test.ui',
      contributionId: 'tree',
      pluginId: 'test.declarative',
      action: 'pressed',
      payload: {n: 1}
    }]);
    expect(errors.map((item) => item.contributionId)).toEqual(expect.arrayContaining(['bad-tag', 'unknown-host']));
  });
});

describe('UI slot visibility and permissions', () => {
  it('classifies uiContributions external and uiSlots trusted; external plugins cannot use native render', async () => {
    expect(getServiceVisibility('uiContributions')).toBe('external');
    expect(getServiceVisibility('uiSlots')).toBe('trusted');

    const externalNative = externalManifestPlugin('ext.native', [], {inject: ['uiContributions']});

    const registry = new UISlotRegistry();
    expect(() => registry.registerContribution(
      {slot: 'bubble.time', id: 'native', render: () => 'x'},
      {pluginId: 'ext.native', visibility: 'external'}
    )).toThrow(PluginVisibilityError);
    try {
      registry.registerContribution(
        {slot: 'bubble.time', id: 'native2', render: () => 'x'},
        {pluginId: 'ext.native', visibility: 'external'}
      );
    } catch(error: any) {
      expect(error.code).toBe('VISIBILITY_UI_DENIED');
      expect(error.message).toMatch(/native render callback/);
    }
    // declarative external contribution passes
    const dispose = registry.registerContribution(
      {slot: 'bubble.time', id: 'decl', schema: {type: 'text', text: 'ok'}},
      {pluginId: 'ext.native', visibility: 'external', declarative: true}
    );
    expect(registry.listContributions('bubble.time').map((item) => item.id)).toEqual(['decl']);
    dispose();
    expect(registry.listContributions('bubble.time')).toEqual([]);

    // external plugin injecting the trusted raw registry is rejected by the plan
    const reader = externalManifestPlugin('ext.slots-reader', [], {inject: ['uiSlots']});
    const allowed = externalManifestPlugin('ext.ui-ok', [], {inject: ['uiContributions']});
    activeHost = new TwebPluginHost({silent: true, getRootScope: () => createFakeScope()});
    activeHost.registerPlugin(reader);
    activeHost.registerPlugin(allowed);
    activeHost.registerPlugin(externalNative);
    activeHosts.push(activeHost);
    await activeHost.boot();

    const readerInfo = activeHost.getPluginInfo('ext.slots-reader')!;
    expect(readerInfo.enabled).toBe(false);
    expect(readerInfo.disabledReason).toMatch(/^visibility-denied:/);
    expect(readerInfo.disabledReason).toContain('uiSlots');
    expect(activeHost.getPluginInfo('ext.ui-ok')?.state).toBe('active');
    expect(activeHost.getPluginInfo('ext.native')?.state).toBe('active');
    expect(activeHost.checkServiceAccessFor('ext.native', 'uiSlots').allowed).toBe(false);
    expect(activeHost.checkServiceAccessFor('ext.native', 'uiContributions').allowed).toBe(true);
    expect(() => activeHost!.getPluginApi('ext.native').getService('uiSlots')).toThrow(PluginVisibilityError);
    expect(() => activeHost!.getPluginApi('ext.native').ui.register({slot: 'bubble.time', id: 'x', render: () => 'x'})).toThrow(PluginVisibilityError);
  });

  it('scopes ctx.get("uiContributions") per plugin and auto-cleans programmatic contributions', async () => {
    const captured: any = {};
    const ext: BuiltinPlugin = {
      manifest: {
        id: 'ext.prog',
        name: 'Ext Programmatic',
        version: '1.0.0',
        visibility: 'external',
        inject: ['uiContributions'],
        order: 200
      },
      component: {
        name: 'ext.prog',
        inject: ['uiContributions'],
        apply(ctx: any) {
          const api = ctx.get('uiContributions');
          captured.pluginId = api.pluginId;
          captured.visibility = api.visibility;
          try {
            api.register({slot: 'bubble.time', id: 'native', render: () => 'native'});
          } catch(error) {
            captured.error = error;
          }
          api.registerDeclarative({
            slot: 'bubble.time',
            id: 'decl',
            priority: 200,
            schema: {type: 'text', text: 'from-ext'}
          });
        }
      }
    };
    const trustedNative: BuiltinPlugin = {
      manifest: {
        id: 'trusted.native',
        name: 'Trusted Native',
        version: '1.0.0',
        visibility: 'trusted',
        inject: ['uiContributions'],
        order: 201
      },
      component: {
        name: 'trusted.native',
        inject: ['uiContributions'],
        apply(ctx: any) {
          ctx.get('uiContributions').register({
            slot: 'bubble.after',
            id: 'native-after',
            render: () => {
              const span = document.createElement('span');
              span.className = 'trusted-after';
              return span;
            }
          });
        }
      }
    };

    activeHost = await bootHost([...BUILTIN_PLUGINS, trustedNative, ext]);
    setActivePluginHost(activeHost);

    expect(captured.pluginId).toBe('ext.prog');
    expect(captured.visibility).toBe('external');
    expect(captured.error).toBeInstanceOf(PluginVisibilityError);
    expect(captured.error.code).toBe('VISIBILITY_UI_DENIED');

    const list = activeHost.getUISlots().listContributions('bubble.time');
    expect(list.find((item) => item.id === 'decl')?.pluginId).toBe('ext.prog');
    expect(list.find((item) => item.id === 'native')).toBeUndefined();
    expect(resolveSlotFirstNode('bubble.time', {})?.node?.textContent).toBe('from-ext');

    // trusted native contribution registers with its plugin id and renders
    const after = activeHost.getUISlots().listContributions('bubble.after')
      .find((item) => item.id === 'native-after');
    expect(after?.pluginId).toBe('trusted.native');
    expect(after?.declarative).toBe(false);
    const afterContainer = document.createElement('div');
    appendSlotList(afterContainer, 'bubble.after', {});
    expect(afterContainer.querySelector('.trusted-after')).toBeTruthy();

    // disabling removes both manifest and programmatic contributions; enabling re-applies
    await activeHost.disable('ext.prog');
    await activeHost.disable('trusted.native');
    expect(activeHost.getUISlots().listContributions('bubble.time').find((item) => item.id === 'decl')).toBeUndefined();
    expect(activeHost.getUISlots().listContributions('bubble.after').find((item) => item.id === 'native-after')).toBeUndefined();
    expect(activeHost.getUISlots().listContributions('bubble.after').find((item) => item.id === 'native-after')).toBeUndefined();
    expect(resolveSlotFirstNode('bubble.time', {})).toBeUndefined();

    expect(await activeHost.enable('ext.prog')).toBe(true);
    expect(await activeHost.enable('trusted.native')).toBe(true);
    expect(activeHost.getUISlots().listContributions('bubble.time').find((item) => item.id === 'decl')?.pluginId).toBe('ext.prog');
    expect(activeHost.getUISlots().listContributions('bubble.after').find((item) => item.id === 'native-after')?.pluginId).toBe('trusted.native');
  });

  it('rejects manifest contributions carrying a render callback and logs the failure', async () => {
    const bad = externalManifestPlugin('ext.bad', [{
      slot: 'bubble.time',
      id: 'bad',
      schema: null,
      render: () => 'not allowed'
    } as any]);
    activeHost = await bootHost([...BUILTIN_PLUGINS, bad]);
    expect(activeHost.getPluginInfo('ext.bad')?.state).toBe('active');
    expect(activeHost.getUISlots().listContributions('bubble.time').find((item) => item.pluginId === 'ext.bad')).toBeUndefined();
    expect(activeHost.getLogs().some((entry) => entry.level === 'error' && /render callbacks are not allowed/.test(entry.message))).toBe(true);
    expect(activeHost.getUISlots().listContributions('bubble.time').find((item) => item.pluginId === 'ui.bubble.time')).toBeTruthy();
  });
});

describe('built-in UI slot plugins', () => {
  it('boots all built-in UI plugins as external declarative plugins with default config rows', async () => {
    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of UI_PLUGIN_IDS) {
      expect(rows.get(id)?.enabled).toBe(true);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);

    activeHost = await bootHost();
    for(const id of UI_PLUGIN_IDS) {
      const info = activeHost.getPluginInfo(id)!;
      expect(info, id).toBeTruthy();
      expect(info.enabled).toBe(true);
      expect(info.state).toBe('active');
      expect(info.visibility).toBe('external');
      expect(info.inject).toEqual(['uiContributions']);
    }
    expect(getUISlotRegistry()).toBeUndefined(); // no active runtime host yet
    setActivePluginHost(activeHost);
    expect(getUISlotRegistry()).toBe(activeHost.getUISlots());
    expect(getActivePluginHost()).toBe(activeHost);
    const debugApi = activeHost.createDebugApi();
    expect(debugApi.slots().some((slot: any) => slot.name === 'bubble.time' && slot.contributionCount >= 1)).toBe(true);
    expect(debugApi.contributions('bubble.time').map((item: any) => item.pluginId)).toEqual(['ui.bubble.time']);
    expect(debugApi.slot('settings.page').map((item: any) => item.key).sort()).toEqual(['devices', 'domains', 'language', 'pluginCenter', 'shortcuts']);

    const slotPlugins = (slot: string) => activeHost!.getUISlots().listContributions(slot)
      .map((item) => `${item.key ?? ''}:${item.id}:${item.pluginId}`);
    expect(slotPlugins('bubble.time')).toEqual([':time:ui.bubble.time']);
    expect(slotPlugins('bubble.edited')).toEqual([':badge:ui.bubble.edited']);
    expect(slotPlugins('bubble.views')).toEqual([':views:ui.bubble.views']);
    expect(slotPlugins('bubble.status')).toEqual([':status:ui.bubble.status']);
    expect(slotPlugins('bubble.replies')).toEqual([':replies:ui.bubble.replies']);
    expect(slotPlugins('sidebar.section')).toEqual(['help:section.help:ui.sidebar.section.help']);
    expect(slotPlugins('settings.page').sort()).toEqual([
      'devices:page.devices:ui.settings.devices',
      'domains:page.domains:ui.settings.domains',
      'language:page.language:ui.settings.language',
      'pluginCenter:page.pluginCenter:ui.settings.pluginCenter',
      'shortcuts:page.shortcuts:ui.settings.shortcuts'
    ]);
    expect(slotPlugins('theme.tokens')).toEqual([':tokens:ui.theme.tokens']);
    const toolbarMap = Object.fromEntries(activeHost.getUISlots().listContributions('composer.toolbar')
      .map((item) => [item.key, item.pluginId]));
    expect(toolbarMap).toEqual({
      ai: 'ui.composer.toolbar.ai',
      plus: 'ui.composer.toolbar.formatting',
      list: 'ui.composer.toolbar.formatting',
      table: 'ui.composer.toolbar.formatting',
      link: 'ui.composer.toolbar.insert',
      code: 'ui.composer.toolbar.insert',
      math: 'ui.composer.toolbar.insert'
    });
  });

  it('hot-swaps contributions on disable/enable, supports show:false and hiddenKeys config', async () => {
    activeHost = await bootHost();
    setActivePluginHost(activeHost);

    let renders = 0;
    const timeContext = () => ({
      hostComponents: {
        time: () => {
          renders++;
          const span = document.createElement('span');
          span.className = 'time-from-plugin';
          span.textContent = '12:34';
          return span;
        }
      }
    });
    const first = resolveSlotFirstNode('bubble.time', timeContext());
    expect(first?.node?.textContent).toBe('12:34');
    expect(renders).toBe(1);

    await activeHost.disable('ui.bubble.time');
    expect(resolveSlotFirstNode('bubble.time', timeContext())).toBeUndefined();
    expect(renders).toBe(1);

    await activeHost.enable('ui.bubble.time');
    expect(resolveSlotFirstNode('bubble.time', timeContext())?.node?.textContent).toBe('12:34');
    expect(renders).toBe(2);

    // show:false = plugin enabled but claims hide (null output), distinct from disabled fallback
    await activeHost.setPluginConfig('ui.bubble.edited', {show: false});
    const hidden = resolveSlotFirstNode('bubble.edited', {
      kind: 'edited',
      hostComponents: {timeBadge: () => document.createElement('i')}
    });
    expect(hidden).toBeTruthy();
    expect(hidden!.node).toBeNull();
    await activeHost.setPluginConfig('ui.bubble.edited', {show: true});
    expect(resolveSlotFirstNode('bubble.edited', {
      kind: 'edited',
      hostComponents: {timeBadge: () => document.createElement('i')}
    })?.node).toBeTruthy();
    await activeHost.disable('ui.bubble.edited');
    expect(resolveSlotFirstNode('bubble.edited', {kind: 'edited'})).toBeUndefined();
    await activeHost.enable('ui.bubble.edited');

    // toolbar hiddenKeys + per-key resolution
    await activeHost.setPluginConfig('ui.composer.toolbar.insert', {hiddenKeys: ['link']});
    const buttons: Record<string, HTMLElement> = {};
    for(const key of ['ai', 'plus', 'list', 'table', 'link', 'code', 'math']) {
      buttons[key] = document.createElement('button');
      buttons[key].dataset.key = key;
    }
    const toolbarContext = () => ({
      buttons,
      hostComponents: {
        toolbarButton: (props: any, _ctx: any, contribution: any) => {
          const hidden = contribution?.pluginConfig?.hiddenKeys;
          if(Array.isArray(hidden) && hidden.includes(props.button)) return null;
          return buttons[props.button] ?? null;
        }
      }
    });
    expect(resolveSlotFirstNode('composer.toolbar', {...toolbarContext(), key: 'link'})?.node).toBeNull();
    expect((resolveSlotFirstNode('composer.toolbar', {...toolbarContext(), key: 'code'})?.node as HTMLElement)?.dataset.key).toBe('code');
    const keyed = resolveSlotKeyedNodes('composer.toolbar', toolbarContext());
    expect(keyed.order).toEqual(['ai', 'plus', 'list', 'table', 'link', 'code', 'math']);
    expect(keyed.byKey['link'].node).toBeNull();

    await activeHost.disable('ui.composer.toolbar.insert');
    expect(resolveSlotFirstNode('composer.toolbar', {...toolbarContext(), key: 'code'})).toBeUndefined();
    expect(resolveSlotFirstNode('composer.toolbar', {...toolbarContext(), key: 'link'})).toBeUndefined();
  });

  it('falls back when a declarative contribution fails at render time', async () => {
    const broken = externalManifestPlugin('ext.broken', [{
      slot: 'bubble.time',
      id: 'broken',
      priority: 999,
      schema: {type: 'host', component: 'missingComponent'}
    }], {inject: []});
    activeHost = await bootHost([...BUILTIN_PLUGINS, broken]);
    setActivePluginHost(activeHost);
    const rendered = resolveSlotFirstNode('bubble.time', {
      hostComponents: {
        time: () => {
          const span = document.createElement('span');
          span.textContent = 'fallback-time';
          return span;
        }
      }
    });
    expect(rendered?.node?.textContent).toBe('fallback-time');
    expect(rendered?.contribution.id).toBe('time');
    expect(activeHost.getLogs().some((entry) => entry.level === 'error' && entry.message.includes('missingComponent'))).toBe(true);
  });

  it('renders manifest list contributions, dispatches session/ui-action and respects ordering', async () => {
    const low = externalManifestPlugin('ext.low', [{
      slot: 'bubble.after',
      id: 'low',
      priority: 1,
      schema: {type: 'element', tag: 'span', className: 'slot-part low', text: 'low'}
    }]);
    const high = externalManifestPlugin('ext.high', [{
      slot: 'bubble.after',
      id: 'high',
      priority: 10,
      schema: {
        type: 'element',
        tag: 'button',
        className: 'slot-part high',
        text: 'high',
        action: 'tap',
        payload: {value: 7}
      }
    }]);
    activeHost = await bootHost([...BUILTIN_PLUGINS, low, high]);
    setActivePluginHost(activeHost);

    const events: any[] = [];
    (activeHost.root as any).on('session/ui-action', (payload: any) => events.push(payload));

    const container = document.createElement('div');
    document.body.append(container);
    const results = appendSlotList(container, 'bubble.after', {});
    expect(results.map((item) => item.contribution.id)).toEqual(['high', 'low']);
    expect([...container.children].map((el) => (el as HTMLElement).className)).toEqual(['slot-part high', 'slot-part low']);
    (container.querySelector('.high') as HTMLElement).click();
    expect(events).toEqual([{
      slot: 'bubble.after',
      contributionId: 'high',
      pluginId: 'ext.high',
      action: 'tap',
      payload: {value: 7}
    }]);

    await activeHost.disable('ext.low');
    const container2 = document.createElement('div');
    appendSlotList(container2, 'bubble.after', {});
    expect([...container2.children].map((el) => (el as HTMLElement).className)).toEqual(['slot-part high']);

    await activeHost.disable('ext.high');
    const container3 = document.createElement('div');
    appendSlotList(container3, 'bubble.after', {});
    expect(container3.children.length).toBe(0);
  });
});

describe('UI slot plugin dependencies and plans', () => {
  it('injects plugin services: pending consumers do not contribute until their provider is active', async() => {
    const provider: BuiltinPlugin = {
      manifest: {
        id: 'ui.provider',
        name: 'UI Provider',
        version: '1.0.0',
        visibility: 'external',
        order: 210,
        inject: [],
        provides: ['ui.ext.token']
      },
      component: {
        name: 'ui.provider',
        inject: [],
        apply(ctx: any) {
          ctx.provide('ui.ext.token', {value: 1});
        }
      }
    };
    const consumer = externalManifestPlugin('ui.consumer', [{
      slot: 'bubble.after',
      id: 'consumer-part',
      priority: 5,
      schema: {type: 'element', tag: 'span', className: 'consumer-part', text: 'consumer'}
    }], {inject: ['ui.ext.token'], visibility: 'external'});

    activeHost = await bootHost([...BUILTIN_PLUGINS, provider, consumer], {
      serviceVisibility: {'ui.ext.token': 'external'}
    });
    setActivePluginHost(activeHost);

    expect(activeHost.getPluginInfo('ui.provider')?.state).toBe('active');
    expect(activeHost.getPluginInfo('ui.consumer')?.state).toBe('active');
    expect(activeHost.getUISlots().listContributions('bubble.after').find((item) => item.pluginId === 'ui.consumer')).toBeTruthy();

    await activeHost.disable('ui.provider');
    expect(activeHost.getPluginInfo('ui.consumer')?.state).toBe('pending');
    expect(activeHost.getPluginInfo('ui.consumer')?.missing).toContain('ui.ext.token');
    expect(activeHost.getUISlots().listContributions('bubble.after').find((item) => item.pluginId === 'ui.consumer')).toBeUndefined();
    const container = document.createElement('div');
    appendSlotList(container, 'bubble.after', {});
    expect(container.querySelector('.consumer-part')).toBeNull();

    expect(await activeHost.enable('ui.provider')).toBe(true);
    expect(activeHost.getPluginInfo('ui.consumer')?.state).toBe('active');
    expect(activeHost.getUISlots().listContributions('bubble.after').find((item) => item.pluginId === 'ui.consumer')).toBeTruthy();
  });

  it('plans disable UI plugins in minimal and enable them via the ui bundle', () => {
    const base = {
      plugins: BUILTIN_PLUGINS,
      buildDefaults: DEFAULT_PLUGIN_CONFIG,
      includeStorage: false,
      includeWindow: false,
      search: ''
    };
    const minimal = resolvePluginPlan({...base, profile: 'minimal'});
    expect(minimal.enabled).toEqual(['app-bridge', 'svc.storage', 'svc.network', 'svc.state', 'svc.settings', 'svc.account', 'svc.users', 'svc.chats', 'svc.messages', 'svc.files']);
    for(const id of UI_PLUGIN_IDS) {
      expect(minimal.disabled[id]).toBe('config:profile');
    }
    expect(PLUGIN_BUNDLES.ui.plugins?.map((row: any) => row.id)).toEqual([...UI_PLUGIN_IDS]);

    const withUIBundle = resolvePluginPlan({...base, profile: 'vanilla', bundles: ['ui']});
    expect(withUIBundle.enabled).toEqual(expect.arrayContaining([...UI_PLUGIN_IDS]));
    expect(withUIBundle.disabled['markdown']).toBe('config:profile');
  });
});

describe('Solid UI slot integration', () => {
  it('renders UISlotFirst with fallback, hot-swaps, and handles null claim / fallback restore', async () => {
    const demo = externalManifestPlugin('ext.solid', [{
      slot: 'settings.page',
      key: 'demo',
      id: 'demo',
      schema: {type: 'element', tag: 'span', className: 'solid-demo', text: 'Demo'}
    }]);
    const hider = externalManifestPlugin('ext.hide', [{
      slot: 'settings.page',
      key: 'hidden',
      id: 'hidden',
      schema: null
    }]);
    activeHost = await bootHost([...BUILTIN_PLUGINS, demo, hider]);
    setActivePluginHost(activeHost);

    const container = document.createElement('div');
    document.body.append(container);
    const dispose = renderSolid(() => (
      <div>
        <UISlotFirst
          slot="settings.page"
          key="demo"
          context={() => ({hostComponents: {}})}
          fallback={() => <span class="fallback-demo">fallback</span>}
        />
        <UISlotFirst
          slot="settings.page"
          key="hidden"
          context={() => ({hostComponents: {}})}
          fallback={() => <span class="fallback-hidden">fallback</span>}
        />
      </div>
    ), container);

    expect(container.querySelector('.solid-demo')?.textContent).toBe('Demo');
    expect(container.querySelector('.fallback-demo')).toBeNull();
    expect(container.querySelector('.fallback-hidden')).toBeNull();
    expect(container.textContent).not.toContain('fallback');

    await activeHost.disable('ext.solid');
    await Promise.resolve();
    await Promise.resolve();
    expect(container.querySelector('.solid-demo')).toBeNull();
    expect(container.querySelector('.fallback-demo')?.textContent).toBe('fallback');

    await activeHost.enable('ext.solid');
    await Promise.resolve();
    expect(container.querySelector('.solid-demo')?.textContent).toBe('Demo');
    expect(container.querySelector('.fallback-demo')).toBeNull();

    await activeHost.disable('ext.hide');
    await Promise.resolve();
    expect(container.querySelector('.fallback-hidden')?.textContent).toBe('fallback');

    dispose();
  });

  it('keyed Solid accessor hot-swaps settings pages and hides null winners', async() => {
    const keyed = externalManifestPlugin('ext.keyed', [{
      slot: 'settings.page',
      key: 'demo-key',
      id: 'demo-key',
      schema: {type: 'element', tag: 'span', className: 'kf-demo-node', text: 'keyed-demo'}
    }]);
    const hide = externalManifestPlugin('ext.keyed-hide', [{
      slot: 'settings.page',
      key: 'hide-key',
      id: 'hide-key',
      schema: null
    }]);
    activeHost = await bootHost([...BUILTIN_PLUGINS, keyed, hide]);
    setActivePluginHost(activeHost);

    function KeyedFixture() {
      const pages = createKeyedSlotAccessor('settings.page', () => ({hostComponents: {}}));
      return (
        <>
          <Show when={pages().byKey['demo-key']} keyed fallback={<span class="kf-demo-fallback">fallback-demo</span>}>
            {(entry: any) => entry.node}
          </Show>
          <Show when={pages().byKey['hide-key']} keyed fallback={<span class="kf-hide-fallback">fallback-hide</span>}>
            {(entry: any) => entry.node}
          </Show>
        </>
      );
    }
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = renderSolid(() => <KeyedFixture />, container);

    expect(container.querySelector('.kf-demo-node')?.textContent).toBe('keyed-demo');
    expect(container.querySelector('.kf-demo-fallback')).toBeNull();
    expect(container.querySelector('.kf-hide-fallback')).toBeNull();

    await activeHost.disable('ext.keyed');
    await Promise.resolve();
    await Promise.resolve();
    expect(container.querySelector('.kf-demo-node')).toBeNull();
    expect(container.querySelector('.kf-demo-fallback')?.textContent).toBe('fallback-demo');

    await activeHost.disable('ext.keyed-hide');
    await Promise.resolve();
    expect(container.querySelector('.kf-hide-fallback')?.textContent).toBe('fallback-hide');
    dispose();
  });

  it('renders Solid host components through host nodes and cleans up disposers', async() => {
    const hostPlugin = externalManifestPlugin('ext.host', [{
      slot: 'settings.page',
      key: 'language',
      id: 'language',
      priority: 200,
      schema: {type: 'host', component: 'settingsRow', props: {row: 'language'}}
    }]);
    activeHost = await bootHost([...BUILTIN_PLUGINS, hostPlugin]);
    setActivePluginHost(activeHost);

    let disposed = 0;
    const context = () => ({
      hostComponents: {
        settingsRow: (props: any) => {
          const built = renderSolidSlotNode(() => <span class="solid-row">{`row:${props.row}`}</span>);
          return {node: built.node, dispose: () => { disposed++; built.dispose(); }};
        }
      }
    });
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = renderSolid(() => (
      <UISlotFirst
        slot="settings.page"
        key="language"
        context={context}
        fallback={() => <span class="fallback-row">fallback</span>}
      />
    ), container);
    expect(container.querySelector('.solid-row')?.textContent).toBe('row:language');
    expect(container.querySelector('.fallback-row')).toBeNull();
    await activeHost.disable('ext.host');
    await activeHost.disable('ui.settings.language');
    await Promise.resolve();
    await Promise.resolve();
    expect(disposed).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('.fallback-row')?.textContent).toBe('fallback');
    dispose();
  });

  it('applies and removes theme token overrides from the built-in plugin', async () => {
    activeHost = await bootHost();
    setActivePluginHost(activeHost);
    const element = document.createElement('div');
    document.body.append(element);
    resetThemeSlotTokensForTests(element);

    const initial = applyThemeSlotTokens(element, 'day', false, {});
    expect(initial.applied).toEqual({});
    expect(element.style.getPropertyValue('--tweb-test-token')).toBe('');

    await activeHost.setPluginConfig('ui.theme.tokens', {
      tokens: {'--tweb-test-token': '#123456', 'primary-color': '#abcdef'}
    });
    const applied = applyThemeSlotTokens(element, 'day', false, {});
    expect(applied.applied).toEqual({'--tweb-test-token': '#123456', '--primary-color': '#abcdef'});
    expect(element.style.getPropertyValue('--tweb-test-token')).toBe('#123456');
    expect(element.style.getPropertyValue('--primary-color')).toBe('#abcdef');

    await activeHost.disable('ui.theme.tokens');
    const removed = applyThemeSlotTokens(element, 'day', false, {});
    expect(removed.removed.sort()).toEqual(['--primary-color', '--tweb-test-token']);
    expect(element.style.getPropertyValue('--tweb-test-token')).toBe('');
    expect(element.style.getPropertyValue('--primary-color')).toBe('');

    // higher priority token contribution overrides the built-in one
    const override = externalManifestPlugin('ext.theme', [{
      slot: 'theme.tokens',
      id: 'override',
      priority: 200,
      schema: {type: 'host', component: 'themeTokens'}
    }], {defaultConfig: {tokens: {'--tweb-test-token': '#000000'}}});
    const secondHost = await bootHost([...BUILTIN_PLUGINS, override]);
    setActivePluginHost(secondHost);
    activeHost = secondHost;
    applyThemeSlotTokens(element, 'day', false, {});
    expect(element.style.getPropertyValue('--tweb-test-token')).toBe('#000000');
  });
});
