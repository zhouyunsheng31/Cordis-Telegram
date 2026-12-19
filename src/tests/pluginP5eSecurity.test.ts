import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {resetPluginRuntime} from '@/plugin/runtime';
import {BUILTIN_UI_SLOT_DEFINITIONS} from '@/plugin/ui/types';
import {
  EXTERNAL_CAPABILITY_CATALOG,
  KNOWN_EXTERNAL_PERMISSIONS,
  requiredPermissionForUISlot
} from '@/plugin/sdk/external/permissions';
import {validateExternalPluginManifest} from '@/plugin/sdk/external/manifest';
import {ExternalRuntimeError} from '@/plugin/sdk/external/errors';
import type {BuiltinPlugin} from '@/plugin/types';

const LEGACY_MAPPED_SLOTS = new Set([
  'composer.toolbar',
  'composer.toolbar.extra',
  'settings.page',
  'sidebar.section',
  'sidebar.section.extra',
  'settings.subtab',
  'settings.section',
  'emoticons.tabs',
  'chat.topbar.tools',
  'sidebar.menu',
  'profile.actions',
  'popup.closeButton',
  'theme.tokens'
]);

// P5.1–P5.5 newly introduced slots: deliberately NOT opened to external packages.
const P5_NEW_SLOTS = [
  'dialog.badges',
  'sidebar.header.actions',
  'sidebar.newChatButton',
  'settings.versionButton',
  'profile.closeButton',
  'popup.title',
  'composer.actionButtons',
  'bubble.reply',
  'bubble.forward',
  'bubble.media',
  'bubble.sticker',
  'bubble.roundVideo',
  'bubble.poll',
  'bubble.botKeyboard',
  'bubble.dice',
  'bubble.geo',
  'bubble.webpage',
  'bubble.service',
  'bubble.reactions',
  'bubble.gift',
  'bubble.richMessage',
  'bubble.avatar',
  'bubble.sender',
  'date.separator',
  'bubble.scheduledBadge',
  'bubble.comments',
  'bubble.pinnedBadge',
  'message.parts',
  'message.shell',
  'sidebar.tab',
  'popup.body',
  'composer.attachMenu',
  'mediaViewer.toolbar',
  'emoticons.tabContent',
  'chat.contextMenu.item',
  'mediaEditor.tabs',
  'mediaEditor.topbar',
  'pdfViewer.toolbar',
  'stories.viewer.action',
  'call.control',
  'groupCall.control',
  'wallet.menu',
  'wallet.section',
  'mediaPeek.kind',
  'passcodeLock.action',
  'memberTag.field',
  'folderTags.tag',
  'chatTips.card',
  'forumTab.menu',
  'news.action',
  'premium.section',
  'profile.field',
  'richMessageInput.topbar',
  'rtmp.action',
  'wallet.header.button',
  'foldersTabs.tab',
  'stories.album.menu',
  'chat.pinned.action'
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
  const host = new TwebPluginHost({silent: true, getRootScope: () => createFakeScope(), ...options});
  for(const plugin of options.plugins ?? BUILTIN_PLUGINS) host.registerPlugin(plugin, options.grant);
  await host.boot();
  hosts.push(host);
  return host;
}

function errorCodeOf(fn: () => any): string | undefined {
  try {
    fn();
  } catch(error) {
    if(error instanceof ExternalRuntimeError) return error.code;
    return (error as any)?.code;
  }
  return undefined;
}

function manifestWithSlot(slot: string, key?: string) {
  return {
    schemaVersion: 1,
    id: 'org.test.p5e.probe',
    name: 'P5e Security Probe',
    version: '1.0.0',
    apiVersion: '^1.0.0',
    runtime: 'quickjs',
    entry: 'dist/main.js',
    permissions: [...KNOWN_EXTERNAL_PERMISSIONS],
    contributes: {
      ui: [{
        id: 'probe',
        slot,
        ...(key ? {key} : {}),
        schema: {type: 'element', tag: 'button', text: 'probe', action: 'probe'}
      }]
    }
  };
}

afterEach(async() => {
  resetPluginRuntime();
  for(const host of hosts.reverse()) {
    try { await host.dispose(); } catch {}
  }
  hosts = [];
  resetPluginRuntime();
});

describe('P5.5 external permission audit: new slots stay default-deny', () => {
  it('opens only the legacy/P3b slots and returns null for every P5.1–P5.5 new slot', () => {
    const allSlots = BUILTIN_UI_SLOT_DEFINITIONS.map((slot) => slot.name);
    expect(allSlots).toHaveLength(78);
    expect(new Set(allSlots).size).toBe(78);
    const mapped = allSlots.filter((slot) => requiredPermissionForUISlot(slot) !== null);
    const unmapped = allSlots.filter((slot) => requiredPermissionForUISlot(slot) === null);
    // Mapped: legacy/P3b slots + legacy bubble.*/theme.tokens (ui.render:message).
    for(const slot of mapped) {
      const capability = requiredPermissionForUISlot(slot)!;
      expect(KNOWN_EXTERNAL_PERMISSIONS, slot).toContain(capability);
      expect(EXTERNAL_CAPABILITY_CATALOG[capability as keyof typeof EXTERNAL_CAPABILITY_CATALOG], slot).toBeTruthy();
    }
    for(const slot of P5_NEW_SLOTS) {
      expect(allSlots, slot).toContain(slot);
      expect(requiredPermissionForUISlot(slot), slot).toBeNull();
    }
    expect(P5_NEW_SLOTS).toHaveLength(58);
    expect(unmapped).toEqual(P5_NEW_SLOTS.slice().sort((a, b) => allSlots.indexOf(a) - allSlots.indexOf(b)));
    // No wildcard/P5 slot permission was added to the closed capability catalog.
    expect(KNOWN_EXTERNAL_PERMISSIONS.filter((permission) => permission.startsWith('ui.slot:')).sort())
    .toEqual(['ui.slot:emoticons', 'ui.slot:popup', 'ui.slot:profile', 'ui.slot:settings', 'ui.slot:sidebar', 'ui.slot:toolbar', 'ui.slot:topbar']);
    expect(mapped.length + unmapped.length).toBe(78);
  });

  it('rejects external manifests that try to claim a P5 slot (even with all permissions declared)', () => {
    for(const slot of ['rtmp.action', 'wallet.header.button', 'foldersTabs.tab', 'stories.album.menu', 'chat.pinned.action', 'bubble.reply', 'sidebar.tab', 'popup.body', 'mediaViewer.toolbar', 'composer.attachMenu', 'chat.contextMenu.item']) {
      const definition = BUILTIN_UI_SLOT_DEFINITIONS.find((item) => item.name === slot);
      const manifest = manifestWithSlot(slot, definition?.keyed ? 'probeKey' : undefined);
      expect(errorCodeOf(() => validateExternalPluginManifest(manifest as any)), slot).toBe('E_MANIFEST_INVALID');
    }
  });

  it('rejects trust-field injection, native runtime and external injection of new trusted services', async() => {
    const base = manifestWithSlot('composer.toolbar.extra');
    for(const field of ['visibility', 'trust', 'trusted', 'grantedVisibility', 'grant', 'internal', 'trustedLevel', 'runtimeLevel']) {
      expect(errorCodeOf(() => validateExternalPluginManifest({...base, [field]: 'internal'} as any)), field).toMatch(/^E_MANIFEST_/);
    }
    expect(errorCodeOf(() => validateExternalPluginManifest({...base, runtime: 'native'} as any))).toBe('E_RUNTIME_UNSUPPORTED');
    expect(validateExternalPluginManifest(base as any).id).toBe('org.test.p5e.probe');

    const external = (id: string, inject: string[], provides: string[] = []): BuiltinPlugin => ({
      manifest: {id, name: id, version: '0.1.0', visibility: 'external', inject, provides, defaultConfig: {}},
      component: {name: id, inject, apply() {}},
      defaultConfig: {}
    });
    const host = await bootHost({
      plugins: [
        ...BUILTIN_PLUGINS,
        external('ext.p5e.langpack', ['lang.pack']),
        external('ext.p5e.storage', ['storage.indexeddb']),
        external('ext.p5e.worker', ['worker.port']),
        external('ext.p5e.provide', [], ['lang.pack'])
      ]
    });
    for(const id of ['ext.p5e.langpack', 'ext.p5e.storage', 'ext.p5e.worker', 'ext.p5e.provide']) {
      const info = host.getPluginInfo(id)!;
      expect(info.enabled, id).toBe(false);
      expect(info.state, id).toBe('disabled');
      expect(info.disabledReason, id).toMatch(/^visibility-denied:/);
    }
  });

  it('public API surface keeps internal/trusted service visibility intact', async() => {
    const host = await bootHost();
    const info = (id: string) => host.getPluginInfo(id)!;
    expect(info('svc.langpack').visibility).toBe('trusted');
    expect(info('svc.worker-port').visibility).toBe('trusted');
    expect(info('app-bridge').visibility).toBe('internal');
    expect(info('ui.rtmp.action.copyUrl').visibility).toBe('external');
    expect(info('ui.rtmp.action.copyUrl').inject).toEqual(['uiContributions']);
    // External runtime is present but new slots are unpermissioned: registry has no external contributions there.
    for(const slot of ['rtmp.action', 'wallet.header.button', 'foldersTabs.tab', 'stories.album.menu', 'chat.pinned.action']) {
      const raw = host.getUISlots().listRawContributions(slot);
      expect(raw.every((contribution: any) => contribution.pluginId && !contribution.pluginId.startsWith('ext.')), slot).toBe(true);
    }
  });
});
