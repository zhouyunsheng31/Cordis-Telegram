import {render} from 'solid-js/web';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, UI_PLUGINS, UI_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {UISlotRegistry} from '@/plugin/ui';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {
  resolveSlotFirstNode,
  resolveSlotKeyedNodes
} from '@/plugin/tweb/uiSlotsBridge';
import {
  pickKeyedSlotNode,
  resolveKeyedSlotNode
} from '@/plugin/tweb/uiPanelSlots';
import {UISlotFirst} from '@/plugin/tweb/UISlotSolid';

const P5A_UI_PLUGIN_IDS = [
  'ui.composer.button.emoji',
  'ui.composer.button.gift',
  'ui.composer.button.scheduled',
  'ui.composer.button.replyMarkup',
  'ui.dialog.badge.unread',
  'ui.dialog.badge.unreadAvatar',
  'ui.dialog.badge.mentions',
  'ui.dialog.badge.reactions',
  'ui.dialog.badge.pollVotes',
  'ui.dialog.badge.gram',
  'ui.dialog.badge.botApp',
  'ui.dialog.badge.muted',
  'ui.dialog.badge.pinnedTime',
  'ui.dialog.badge.pinnedSortable',
  'ui.popups.title',
  'ui.profile.closeButton',
  'ui.settings.devices',
  'ui.settings.versionButton',
  'ui.sidebar.action.tools',
  'ui.sidebar.action.update',
  'ui.sidebar.action.emojiStatus',
  'ui.sidebar.action.lock',
  'ui.sidebar.action.newsToggle',
  'ui.sidebar.newChatButton',
  'ui.chat.topbar.back',
  'ui.chat.topbar.call',
  'ui.chat.topbar.groupCall'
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
    try {
      await host.dispose();
    } catch {}
  }
  hosts = [];
  document.body.innerHTML = '';
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
});

describe('P5a UI slots catalog', () => {
  it('defines the new slots and boots all 27 new UI plugins as external declarative plugins', async() => {
    const registry = new UISlotRegistry();
    const byName = Object.fromEntries(registry.listSlots().map((slot) => [slot.name, slot]));
    for(const [name, keyed] of [
      ['dialog.badges', true],
      ['sidebar.header.actions', true],
      ['composer.actionButtons', true],
      ['sidebar.newChatButton', false],
      ['settings.versionButton', false],
      ['profile.closeButton', false],
      ['popup.title', false]
    ] as Array<[string, boolean]>) {
      expect(byName[name], name).toBeTruthy();
      expect(byName[name].kind, name).toBe('first');
      expect(byName[name].keyed, name).toBe(keyed);
      expect(byName[name].visibility, name).toBe('external');
    }

    expect(P5A_UI_PLUGIN_IDS).toHaveLength(27);
    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const id of P5A_UI_PLUGIN_IDS) {
      expect(rows.get(id)?.enabled, id).toBe(true);
      expect(UI_PLUGIN_IDS, id).toContain(id);
    }
    expect(UI_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...UI_PLUGIN_IDS]);

    const host = await bootHost();
    for(const id of P5A_UI_PLUGIN_IDS) {
      const info = host.getPluginInfo(id)!;
      expect(info.state, id).toBe('active');
      expect(info.visibility, id).toBe('external');
      expect(info.inject, id).toEqual(['uiContributions']);
    }
  });

  it('maps keys to the expected plugins across the new and extended slots', async() => {
    const host = await bootHost();
    const contribs = (slot: string) => host.getUISlots().listContributions(slot);
    const keyMap = (slot: string) => Object.fromEntries(contribs(slot).map((item) => [item.key, item.pluginId]));

    expect(keyMap('dialog.badges')).toEqual({
      unread: 'ui.dialog.badge.unread',
      unreadAvatar: 'ui.dialog.badge.unreadAvatar',
      mentions: 'ui.dialog.badge.mentions',
      reactions: 'ui.dialog.badge.reactions',
      pollVotes: 'ui.dialog.badge.pollVotes',
      gram: 'ui.dialog.badge.gram',
      botApp: 'ui.dialog.badge.botApp',
      muted: 'ui.dialog.badge.muted',
      pinnedTime: 'ui.dialog.badge.pinnedTime',
      pinnedSortable: 'ui.dialog.badge.pinnedSortable'
    });
    expect(keyMap('sidebar.header.actions')).toEqual({
      tools: 'ui.sidebar.action.tools',
      update: 'ui.sidebar.action.update',
      emojiStatus: 'ui.sidebar.action.emojiStatus',
      lock: 'ui.sidebar.action.lock',
      newsToggle: 'ui.sidebar.action.newsToggle'
    });
    expect(keyMap('composer.actionButtons')).toEqual({
      emoji: 'ui.composer.button.emoji',
      gift: 'ui.composer.button.gift',
      scheduled: 'ui.composer.button.scheduled',
      replyMarkup: 'ui.composer.button.replyMarkup'
    });
    expect(contribs('sidebar.newChatButton').map((item) => item.pluginId)).toEqual(['ui.sidebar.newChatButton']);
    expect(contribs('settings.versionButton').map((item) => item.pluginId)).toEqual(['ui.settings.versionButton']);
    expect(contribs('profile.closeButton').map((item) => item.pluginId)).toEqual(['ui.profile.closeButton']);
    expect(contribs('popup.title').map((item) => item.pluginId)).toEqual(['ui.popups.title']);
    expect(keyMap('settings.page')['devices']).toBe('ui.settings.devices');
    expect(keyMap('chat.topbar.tools')).toMatchObject({
      back: 'ui.chat.topbar.back',
      call: 'ui.chat.topbar.call',
      groupCall: 'ui.chat.topbar.groupCall',
      groupCallMenu: 'ui.chat.topbar.groupCall',
      search: 'ui.chat.topbar.search',
      logFilters: 'ui.chat.topbar.search',
      more: 'ui.chat.topbar.menu'
    });

    // every contribution carries a host schema whose component/props match its slot key
    const schemaOf = (slot: string, key?: string) => {
      for(const plugin of UI_PLUGINS) {
        const ui = plugin.manifest.contributes?.ui ?? [];
        const found = ui.find((item: any) => item.slot === slot && (key === undefined || item.key === key));
        if(found) return found.schema;
      }
      return undefined;
    };
    expect(schemaOf('dialog.badges', 'unread')).toEqual({type: 'host', component: 'dialogBadge', props: {key: 'unread', badge: 'unread'}});
    expect(schemaOf('sidebar.header.actions', 'update')).toEqual({type: 'host', component: 'sidebarHeaderAction', props: {key: 'update', action: 'update'}});
    expect(schemaOf('composer.actionButtons', 'gift')).toEqual({type: 'host', component: 'composerActionButton', props: {key: 'gift', button: 'gift'}});
    expect(schemaOf('sidebar.newChatButton')).toEqual({type: 'host', component: 'sidebarNewChatButton', props: {key: undefined}});
    expect(schemaOf('settings.versionButton')).toEqual({type: 'host', component: 'settingsVersionButton', props: {key: undefined}});
    expect(schemaOf('profile.closeButton')).toEqual({type: 'host', component: 'profileCloseButton', props: {key: undefined}});
    expect(schemaOf('popup.title')).toEqual({type: 'host', component: 'popupTitle', props: {key: undefined}});
    expect(schemaOf('chat.topbar.tools', 'call')).toEqual({type: 'host', component: 'chatTopbarButton', props: {key: 'call', button: 'call'}});
  });
});

describe('P5a UI slots resolution, disable/fallback and hide', () => {
  it('keyed slots resolve host nodes, fall back when disabled and hide on show:false', async() => {
    const host = await bootHost();
    const makeHost = (count: {n: number}) => ({
      hostComponents: {
        dialogBadge: (props: Record<string, any>) => {
          count.n++;
          const element = document.createElement('div');
          element.className = `badge-${props.badge}`;
          return element;
        }
      }
    });
    const count = {n: 0};
    const enabled = resolveKeyedSlotNode('dialog.badges', 'unread', makeHost(count));
    expect(enabled.found).toBe(true);
    expect((enabled.node as HTMLElement).className).toBe('badge-unread');
    expect(count.n).toBe(1);
    expect((pickKeyedSlotNode('dialog.badges', 'mentions', makeHost(count), () => {
      const el = document.createElement('span');
      el.className = 'fallback-mention';
      return el;
    }) as HTMLElement).className).toBe('badge-mentions');

    await host.disable('ui.dialog.badge.unread');
    const disabled = resolveKeyedSlotNode('dialog.badges', 'unread', makeHost(count));
    expect(disabled.found).toBe(false);
    expect((pickKeyedSlotNode('dialog.badges', 'unread', makeHost(count), () => {
      const el = document.createElement('span');
      el.className = 'fallback-unread';
      return el;
    }) as HTMLElement).className).toBe('fallback-unread');

    await host.setPluginConfig('ui.dialog.badge.mentions', {show: false});
    const hidden = resolveKeyedSlotNode('dialog.badges', 'mentions', makeHost(count));
    expect(hidden.found).toBe(true);
    expect(hidden.hidden).toBe(true);
    expect(hidden.node).toBeNull();

    await host.setPluginConfig('ui.sidebar.action.update', {show: false});
    const sidebarHidden = resolveKeyedSlotNode('sidebar.header.actions', 'update', {hostComponents: {
      sidebarHeaderAction: () => document.createElement('button')
    }});
    expect(sidebarHidden.hidden).toBe(true);
    await host.disable('ui.sidebar.action.tools');
    expect(resolveKeyedSlotNode('sidebar.header.actions', 'tools', {hostComponents: {
      sidebarHeaderAction: () => document.createElement('button')
    }}).found).toBe(false);
    await host.disable('ui.composer.button.scheduled');
    expect(resolveKeyedSlotNode('composer.actionButtons', 'scheduled', {hostComponents: {
      composerActionButton: () => document.createElement('button')
    }}).found).toBe(false);
  });

  it('isolates a throwing host component and falls through to the fallback', async() => {
    const host = await bootHost();
    const logs = host.getLogs();
    const before = logs.length;
    const resolved = resolveKeyedSlotNode('dialog.badges', 'reactions', {
      hostComponents: {
        dialogBadge: () => {
          throw new Error('badge boom');
        }
      }
    });
    expect(resolved.found).toBe(false);
    expect(host.getLogs().length).toBeGreaterThan(before);
    expect(host.getLogs().some((entry) => /badge boom/.test(entry.message))).toBe(true);
    expect((pickKeyedSlotNode('dialog.badges', 'reactions', {hostComponents: {
      dialogBadge: () => {
        throw new Error('badge boom');
      }
    }}, () => {
      const el = document.createElement('span');
      el.className = 'fallback-reactions';
      return el;
    }) as HTMLElement).className).toBe('fallback-reactions');
  });

  it('non-keyed slots resolve, fall back, hide and hot-swap in Solid', async() => {
    const host = await bootHost();
    const count = {n: 0};
    const ctx = (className: string) => ({
      hostComponents: {
        settingsVersionButton: () => {
          count.n++;
          const button = document.createElement('button');
          button.className = className;
          return button;
        },
        sidebarNewChatButton: () => {
          const el = document.createElement('div');
          el.className = 'slotted-new-chat';
          return el;
        },
        profileCloseButton: () => {
          const el = document.createElement('button');
          el.className = 'slotted-close';
          return el;
        },
        popupTitle: () => {
          const el = document.createElement('div');
          el.className = 'slotted-popup-title';
          return el;
        }
      }
    });

    expect((resolveSlotFirstNode('settings.versionButton', ctx('version-slotted'))?.node as HTMLElement)?.className).toBe('version-slotted');
    expect((resolveSlotFirstNode('sidebar.newChatButton', ctx(''))?.node as HTMLElement)?.className).toBe('slotted-new-chat');
    expect((resolveSlotFirstNode('profile.closeButton', ctx(''))?.node as HTMLElement)?.className).toBe('slotted-close');
    expect((resolveSlotFirstNode('popup.title', ctx(''))?.node as HTMLElement)?.className).toBe('slotted-popup-title');

    await host.disable('ui.profile.closeButton');
    expect(resolveSlotFirstNode('profile.closeButton', ctx(''))).toBeUndefined();
    await host.disable('ui.settings.versionButton');
    expect(resolveSlotFirstNode('settings.versionButton', ctx('version-slotted'))).toBeUndefined();
    await host.setPluginConfig('ui.popups.title', {show: false});
    const hiddenTitle = resolveSlotFirstNode('popup.title', ctx(''));
    expect(hiddenTitle?.node).toBeNull();

    // Solid UISlotFirst renders the host node and reacts to enable/disable
    await host.enable('ui.settings.versionButton');
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <UISlotFirst
        slot="settings.versionButton"
        context={() => ({
          hostComponents: {
            settingsVersionButton: () => {
              const button = document.createElement('button');
              button.className = 'solid-version';
              return button;
            }
          }
        })}
        fallback={() => <button class="fallback-version">fallback</button>}
      />
    ), container);
    expect(container.querySelector('.solid-version')).toBeTruthy();
    await host.disable('ui.settings.versionButton');
    await Promise.resolve();
    expect(container.querySelector('.fallback-version')).toBeTruthy();
    dispose();
  });

  it('keyed slot resolution returns all wins in keyed order with contributions from one plugin', async() => {
    const host = await bootHost();
    const resolved = resolveSlotKeyedNodes('chat.topbar.tools', {
      hostComponents: {
        chatTopbarButton: (props: Record<string, any>) => {
          const el = document.createElement('button');
          el.dataset.button = props.button;
          return el;
        }
      }
    });
    expect(resolved.order).toEqual(expect.arrayContaining(['back', 'call', 'groupCall', 'groupCallMenu', 'search', 'logFilters', 'more']));
    expect((resolved.byKey.groupCall.node as HTMLElement).dataset.button).toBe('groupCall');
    expect((resolved.byKey.groupCallMenu.node as HTMLElement).dataset.button).toBe('groupCallMenu');
  });
});
