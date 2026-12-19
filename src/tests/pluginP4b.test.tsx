import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {IDBFactory} from 'fake-indexeddb';
import {TwebPluginHost} from '@/plugin/host';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import {
  IndexedDBExternalPersistence,
  LocalStorageExternalPersistence,
  AutoExternalPersistence,
  MemoryExternalPersistence
} from '@/plugin/runtime/external/persistence';
import type {ExternalPluginPersistence, PersistedExternalPlugin} from '@/plugin/runtime/external/persistence';
import {
  EXTERNAL_CAPABILITY_CATALOG,
  KNOWN_EXTERNAL_PERMISSIONS,
  requiredPermissionForUISlot
} from '@/plugin/sdk/external/permissions';
import {validateExternalPluginManifest} from '@/plugin/sdk/external/manifest';
import {ExternalRuntimeError} from '@/plugin/sdk/external/errors';
import {
  encodeBase64,
  sha256HexBytes,
  utf8Encode,
  verifyEd25519Signature
} from '@/plugin/ecosystem/signature';
import {
  isEntryRevoked,
  parseStaticIndex,
  resolveIndexEntryUrl
} from '@/plugin/ecosystem/staticIndex';
import {StaticPluginIndexManager} from '@/plugin/ecosystem/pluginIndexManager';
import type {StaticPluginIndex, StaticIndexEntry} from '@/plugin/ecosystem/staticIndex';
import type {TrustedPublisherKey} from '@/plugin/ecosystem/signature';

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
  const {externalRuntime, ...rest} = options;
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => createFakeScope(),
    externalRuntime: {
      engineMode: 'inline',
      limits: {
        initTimeoutMs: 4000,
        commandTimeoutMs: 600,
        invocationTimeoutMs: 600,
        rendererTimeoutMs: 300,
        eventTimeoutMs: 300,
        memoryLimitBytes: 2 * 1024 * 1024
      },
      ...(externalRuntime ?? {})
    },
    ...rest
  });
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

afterEach(async () => {
  for(const host of hosts.reverse()) {
    try {
      await host.dispose();
    } catch {}
  }
  hosts = [];
  resetPluginRuntime();
  document.body.innerHTML = '';
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
});

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) { this.map.set(key, String(value)); }
}

function errorCodeOf(fn: () => any): string | undefined {
  try {
    const result = fn();
    if(result && typeof result.then === 'function') return undefined;
  } catch(error) {
    if(error instanceof ExternalRuntimeError) return error.code;
    throw error;
  }
  return undefined;
}

async function expectCode(promise: Promise<any>, code: string): Promise<void> {
  try {
    await promise;
    throw new Error(`expected rejection with ${code}, resolved instead`);
  } catch(error: any) {
    if(error instanceof Error && error.message.startsWith('expected rejection')) throw error;
    expect(error).toMatchObject({code});
  }
}

function kvProbeSource(marker = 'ok') {
  return `
    tweb.commands.register('setValue', async function(input) {
      await tweb.storage.set('note', input.selectionText);
      return {type: 'text', text: 'stored:${marker}'};
    });
    tweb.commands.register('readValue', async function() {
      var value = await tweb.storage.get('note');
      return {type: 'text', text: JSON.stringify(value)};
    });
  `;
}

const KV_PROBE_PERMISSIONS = ['commands.register', 'ui.render:message', 'message.read:selected', 'storage.private', 'settings.read'];

function kvProbePackage(id: string, version = '1.0.0', marker = 'ok') {
  return {
    manifest: {
      schemaVersion: 1,
      id,
      name: `KV Probe ${id}`,
      version,
      apiVersion: '^1.0.0',
      runtime: 'quickjs',
      entry: 'dist/main.js',
      permissions: [...KV_PROBE_PERMISSIONS],
      contributes: {
        commands: [
          {id: 'setValue', title: 'Set Value', input: 'selection'},
          {id: 'readValue', title: 'Read Value', input: 'none'}
        ]
      }
    },
    source: kvProbeSource(marker)
  };
}

function makeFetch(routes: Map<string, string>) {
  return (async (input: any) => {
    const url = String(input);
    const body = routes.get(url);
    if(body === undefined) {
      return {ok: false, status: 404, url, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0)} as any;
    }
    const bytes = utf8Encode(body);
    return {
      ok: true,
      status: 200,
      url,
      text: async () => body,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    } as any;
  }) as typeof fetch;
}

async function generateEd25519() {
  const pair = await (globalThis as any).crypto.subtle.generateKey({name: 'Ed25519'}, true, ['sign', 'verify']);
  const rawPublic = new Uint8Array(await (globalThis as any).crypto.subtle.exportKey('raw', pair.publicKey));
  return {pair, publicKeyBase64: encodeBase64(rawPublic)};
}

async function signBytes(privateKey: CryptoKey, bytes: Uint8Array): Promise<string> {
  const signature = await (globalThis as any).crypto.subtle.sign({name: 'Ed25519'}, privateKey, bytes);
  return encodeBase64(new Uint8Array(signature));
}

const INDEX_URL = 'https://static.example/index.json';

async function addIndexEntry(
  index: StaticPluginIndex,
  routes: Map<string, string>,
  pkg: any,
  keyPair: {pair: CryptoKeyPair; publicKeyBase64?: string},
  options: {
    sign?: boolean;
    publisherKeyId?: string;
    url?: string;
    entryOverrides?: Partial<StaticIndexEntry>;
    rawBody?: string;
  } = {}
): Promise<{entry: StaticIndexEntry; body: string; decodedUrl: string; sha256: string}> {
  const body = options.rawBody ?? JSON.stringify(pkg);
  const bytes = utf8Encode(body);
  const sha256 = await sha256HexBytes(bytes);
  const url = options.url ?? `./packages/${pkg.manifest.id}-${pkg.manifest.version}.json`;
  const decodedUrl = new URL(url, INDEX_URL).toString();
  routes.set(decodedUrl, body);
  const entry: StaticIndexEntry = {
    id: pkg.manifest.id,
    version: pkg.manifest.version,
    apiVersion: pkg.manifest.apiVersion,
    url,
    sha256,
    ...(options.sign === false ? {} : {
      publisherKeyId: options.publisherKeyId ?? 'test-key',
      signature: await signBytes(keyPair.pair.privateKey, bytes)
    }),
    ...(pkg.manifest.permissions ? {permissions: [...pkg.manifest.permissions]} : {}),
    ...(options.entryOverrides ?? {})
  };
  index.plugins.push(entry);
  return {entry, body, decodedUrl, sha256};
}

function makeIndex(plugins: StaticIndexEntry[] = [], extra: Partial<StaticPluginIndex> = {}): StaticPluginIndex {
  return {schemaVersion: 1, indexId: 'p4b-test', plugins, ...extra} as StaticPluginIndex;
}

/* -------------------------------------------------------------------------- */
/* 1. Persistence                                                              */
/* -------------------------------------------------------------------------- */

describe('P4b persistence: external packages and private KV', () => {
  it('persists local package + granted permissions + KV in IndexedDB across restart and clears on uninstall', async () => {
    const persistence = new IndexedDBExternalPersistence({
      factory: new IDBFactory(),
      dbName: `tweb-p4b-${Date.now()}-${Math.random().toString(36).slice(2)}`
    });
    const pkg = kvProbePackage('org.test.p4b.idb', '1.0.0', 'idb');
    const host1 = await bootHost({externalRuntime: {persistence}});
    const runtime1 = host1.getExternalRuntime();
    await runtime1.installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    const setResult = await runtime1.runCommand('org.test.p4b.idb', 'setValue', {selectionText: 'hello-persist'});
    expect(setResult.ok).toBe(true);
    await runtime1.flushPersistence();
    expect(runtime1.getKV('org.test.p4b.idb')).toEqual({note: 'hello-persist'});

    const stored = await persistence.getPackage('org.test.p4b.idb');
    expect(stored).toMatchObject({
      schemaVersion: 1,
      pluginId: 'org.test.p4b.idb',
      source: expect.any(String),
      grantedPermissions: pkg.manifest.permissions
    });
    expect(stored?.manifest.version).toBe('1.0.0');
    const kvEntries = await persistence.listKVEntries();
    expect(kvEntries.find((entry) => entry.pluginId === 'org.test.p4b.idb' && entry.key === 'note')?.value).toBe('hello-persist');

    await host1.dispose();
    hosts = hosts.filter((host) => host !== host1);

    const host2 = await bootHost({externalRuntime: {persistence}});
    const runtime2 = host2.getExternalRuntime();
    expect(runtime2.inspect('org.test.p4b.idb')?.active).toBe(true);
    expect(runtime2.getPermissions('org.test.p4b.idb')?.granted.sort()).toEqual([...pkg.manifest.permissions].sort());
    const readResult = await runtime2.runCommand('org.test.p4b.idb', 'readValue', {});
    expect((readResult.node as HTMLElement).textContent).toBe('"hello-persist"');
    const overwrite = await runtime2.runCommand('org.test.p4b.idb', 'setValue', {selectionText: 'after-restart'});
    expect(overwrite.ok).toBe(true);
    await runtime2.flushPersistence();
    expect(runtime2.getKV('org.test.p4b.idb')).toEqual({note: 'after-restart'});

    expect(await runtime2.uninstall('org.test.p4b.idb')).toBe(true);
    await runtime2.flushPersistence();
    expect(await persistence.getPackage('org.test.p4b.idb')).toBeUndefined();
    expect((await persistence.listKVEntries()).filter((entry) => entry.pluginId === 'org.test.p4b.idb')).toEqual([]);

    await host2.dispose();
    hosts = hosts.filter((host) => host !== host2);
    const host3 = await bootHost({externalRuntime: {persistence}});
    expect(host3.getExternalRuntime().inspect('org.test.p4b.idb')).toBeUndefined();
  });

  it('persists through localStorage and AutoExternalPersistence falls back when IndexedDB fails', async () => {
    const storage = new MemoryStorage();
    const persistence = new LocalStorageExternalPersistence({storage, key: 'tweb.p4b.localstorage-test'});
    const pkg = kvProbePackage('org.test.p4b.ls', '1.0.0', 'ls');
    const host1 = await bootHost({externalRuntime: {persistence}});
    await host1.getExternalRuntime().installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    expect((await host1.getExternalRuntime().runCommand('org.test.p4b.ls', 'setValue', {selectionText: 'ls-value'})).ok).toBe(true);
    await host1.getExternalRuntime().flushPersistence();
    expect(storage.getItem('tweb.p4b.localstorage-test')).toContain('org.test.p4b.ls');
    await host1.dispose();
    hosts = hosts.filter((host) => host !== host1);

    const host2 = await bootHost({externalRuntime: {persistence}});
    expect(host2.getExternalRuntime().inspect('org.test.p4b.ls')?.active).toBe(true);
    const read = await host2.getExternalRuntime().runCommand('org.test.p4b.ls', 'readValue', {});
    expect((read.node as HTMLElement).textContent).toBe('"ls-value"');

    // Auto backend: failing IndexedDB degrades to localStorage.
    const fallbackStorage = new MemoryStorage();
    const failingIdb: any = {
      listPackages: async () => { throw new Error('IndexedDB blocked'); },
      getPackage: async () => { throw new Error('IndexedDB blocked'); },
      putPackage: async () => { throw new Error('IndexedDB blocked'); },
      deletePackage: async () => { throw new Error('IndexedDB blocked'); },
      listKVEntries: async () => { throw new Error('IndexedDB blocked'); },
      setKVEntry: async () => { throw new Error('IndexedDB blocked'); },
      deleteKVEntry: async () => { throw new Error('IndexedDB blocked'); },
      clearPluginKV: async () => { throw new Error('IndexedDB blocked'); },
      getMeta: async () => { throw new Error('IndexedDB blocked'); },
      setMeta: async () => { throw new Error('IndexedDB blocked'); },
      deleteMeta: async () => { throw new Error('IndexedDB blocked'); }
    };
    const auto = new AutoExternalPersistence({
      idb: failingIdb,
      localStorage: new LocalStorageExternalPersistence({storage: fallbackStorage, key: 'tweb.p4b.auto-test'})
    });
    await auto.listPackages();
    await auto.setKVEntry('org.test.auto', 'k', {v: 1});
    expect(await auto.getMeta('m')).toBeUndefined();
    await auto.setMeta('m', {ok: true});
    expect(await auto.getMeta('m')).toEqual({ok: true});
    expect(fallbackStorage.getItem('tweb.p4b.auto-test')).toContain('org.test.auto');
  });

  it('skips corrupted package records and oversized KV entries self-healingly on restore', async () => {
    const persistence = new MemoryExternalPersistence();
    const pkg = kvProbePackage('org.test.p4b.restore', '1.0.0', 'restore');
    const host1 = await bootHost({externalRuntime: {persistence}});
    const runtime1 = host1.getExternalRuntime();
    await runtime1.installPackage(pkg, {grantedPermissions: pkg.manifest.permissions});
    expect((await runtime1.runCommand('org.test.p4b.restore', 'setValue', {selectionText: 'small'})).ok).toBe(true);
    await runtime1.flushPersistence();
    await host1.dispose();
    hosts = hosts.filter((host) => host !== host1);

    // Add a corrupt package record + an oversized persisted KV value.
    await persistence.putPackage({
      schemaVersion: 1,
      pluginId: 'org.test.p4b.corrupt',
      manifest: {id: 'org.test.p4b.corrupt'},
      source: ''
    } as any);
    await persistence.setKVEntry('org.test.p4b.restore', 'oversized', 'x'.repeat(200));

    const host2 = await bootHost({
      externalRuntime: {
        persistence,
        kvQuota: {maxValueBytes: 64, maxKeyBytes: 64, maxEntries: 4, maxTotalBytes: 512}
      }
    });
    const runtime2 = host2.getExternalRuntime();
    expect(runtime2.inspect('org.test.p4b.restore')?.active).toBe(true);
    expect(runtime2.inspect('org.test.p4b.corrupt')).toBeUndefined();
    expect(await persistence.getPackage('org.test.p4b.corrupt')).toBeUndefined();
    expect(runtime2.getKV('org.test.p4b.restore')).toEqual({note: 'small'});
    const read = await runtime2.runCommand('org.test.p4b.restore', 'readValue', {});
    expect((read.node as HTMLElement).textContent).toBe('"small"');
  });
});

/* -------------------------------------------------------------------------- */
/* 2. External UI slot permissions                                             */
/* -------------------------------------------------------------------------- */

const P3B_SLOT_CAPABILITIES: Array<[string, string, string | null]> = [
  ['settings.subtab', 'ui.slot:settings', 'customSubtab'],
  ['settings.section', 'ui.slot:settings', 'customSection'],
  ['emoticons.tabs', 'ui.slot:emoticons', 'customTab'],
  ['chat.topbar.tools', 'ui.slot:topbar', 'customTool'],
  ['sidebar.menu', 'ui.slot:sidebar', 'customMenu'],
  ['profile.actions', 'ui.slot:profile', 'customAction'],
  ['popup.closeButton', 'ui.slot:popup', null]
];

function p3bSlotManifest(id: string, overrides: {permissions?: string[]; contributions?: any[]; slotOverrides?: Record<string, any>} = {}) {
  const permissions = overrides.permissions ?? [...new Set(P3B_SLOT_CAPABILITIES.map(([, cap]) => cap))];
  const contributions = overrides.contributions ?? P3B_SLOT_CAPABILITIES.map(([slot,, key], index) => ({
    id: `p4b-${index}-${slot.replace(/\./g, '-')}`,
    slot,
    ...(key ? {key} : {}),
    priority: 500,
    schema: {
      type: 'element',
      tag: 'button',
      text: `external ${slot}`,
      action: `p4b-action-${index}`
    },
    ...(overrides.slotOverrides?.[slot] ?? {})
  }));
  return {
    schemaVersion: 1,
    id,
    name: `P4b UI ${id}`,
    version: '1.0.0',
    apiVersion: '^1.0.0',
    runtime: 'quickjs',
    entry: 'dist/main.js',
    permissions,
    contributes: {ui: contributions}
  };
}

const P3B_UI_SOURCE = `tweb.commands.register('ping', function() { return {type: 'text', text: 'pong'}; });`;

function p3bUiPackage(id: string) {
  const manifest = p3bSlotManifest(id);
  return {
    manifest: {
      ...manifest,
      permissions: [...manifest.permissions, 'commands.register', 'ui.render:message'],
      contributes: {
        ...manifest.contributes,
        commands: [{id: 'ping', title: 'Ping', input: 'none'}]
      }
    },
    source: P3B_UI_SOURCE
  };
}

describe('P4b external UI slot permission mapping (P3b slots)', () => {
  it('maps each P3b slot to a narrow low-risk capability and validates declarative manifests', () => {
    for(const [slot, capability] of P3B_SLOT_CAPABILITIES) {
      expect(requiredPermissionForUISlot(slot)).toBe(capability);
      expect(KNOWN_EXTERNAL_PERMISSIONS).toContain(capability);
      expect(EXTERNAL_CAPABILITY_CATALOG[capability as keyof typeof EXTERNAL_CAPABILITY_CATALOG]).toMatchObject({
        resource: 'ui',
        operation: 'slot',
        risk: 'low',
        grantRequired: true
      });
    }
    // Existing mapping is unchanged.
    expect(requiredPermissionForUISlot('settings.page')).toBe('ui.slot:settings');
    expect(requiredPermissionForUISlot('composer.toolbar.extra')).toBe('ui.slot:toolbar');
    expect(requiredPermissionForUISlot('unknown.slot')).toBeNull();

    const valid = validateExternalPluginManifest(p3bSlotManifest('org.test.p4b.ui-manifest'));
    expect(valid.contributes?.ui).toHaveLength(P3B_SLOT_CAPABILITIES.length);

    // Missing key on a keyed P3b slot.
    expect(errorCodeOf(() => validateExternalPluginManifest(p3bSlotManifest('org.test.p4b.ui-nokey', {
      contributions: [{
        id: 'subtab-no-key',
        slot: 'settings.subtab',
        schema: {type: 'element', tag: 'button', text: 'No key', action: 'x'}
      }]
    })))).toBe('E_MANIFEST_INVALID');

    // Host components remain restricted to composer.toolbar.extra.
    expect(errorCodeOf(() => validateExternalPluginManifest(p3bSlotManifest('org.test.p4b.ui-host', {
      contributions: [{
        id: 'host-popup',
        slot: 'popup.closeButton',
        schema: {type: 'host', component: 'popupCloseButton', props: {}}
      }]
    })))).toBe('E_MANIFEST_INVALID');
    expect(errorCodeOf(() => validateExternalPluginManifest(p3bSlotManifest('org.test.p4b.ui-host2', {
      contributions: [{
        id: 'host-subtab',
        slot: 'settings.subtab',
        key: 'notifications',
        schema: {type: 'host', component: 'settingsSubtabRow', props: {subtab: 'notifications'}}
      }]
    })))).toBe('E_MANIFEST_INVALID');

    // Declared contribution requires declaring its capability.
    expect(errorCodeOf(() => validateExternalPluginManifest(p3bSlotManifest('org.test.p4b.ui-noperm', {
      permissions: ['ui.slot:settings'],
      contributions: [{
        id: 'emoticons-without-perm',
        slot: 'emoticons.tabs',
        key: 'customTab',
        schema: {type: 'element', tag: 'button', text: 'Tab', action: 'tab'}
      }]
    })))).toBe('E_MANIFEST_INVALID');

    // Invalid declarative schema is rejected.
    expect(errorCodeOf(() => validateExternalPluginManifest(p3bSlotManifest('org.test.p4b.ui-badschema', {
      contributions: [{
        id: 'bad-script',
        slot: 'settings.subtab',
        key: 'customSubtab',
        schema: {type: 'element', tag: 'script', text: 'alert(1)'}
      }]
    })))).toBe('E_MANIFEST_INVALID');
  });

  it('default-denies contributions, gates each slot by capability and revokes immediately', async () => {
    const host = await bootHost();
    const runtime = host.getExternalRuntime();
    const pkg = p3bUiPackage('org.test.p4b.ui-active');
    const adapter = await runtime.installPackage(pkg, {grantedPermissions: []});
    expect(adapter.isActive).toBe(true);

    const slots = host.getUISlots();
    const allSlots = P3B_SLOT_CAPABILITIES.map(([slot]) => slot);
    const contributedIn = (slot: string) => slots.listContributions(slot).filter((c: any) => c.pluginId === 'org.test.p4b.ui-active');

    // Default deny: nothing registered in any P3b slot.
    for(const slot of allSlots) expect(contributedIn(slot)).toEqual([]);

    // Grant only ui.slot:settings -> settings.subtab / settings.section appear.
    await runtime.grant('org.test.p4b.ui-active', ['ui.slot:settings']);
    expect(contributedIn('settings.subtab')).toHaveLength(1);
    expect(contributedIn('settings.section')).toHaveLength(1);
    expect(contributedIn('emoticons.tabs')).toEqual([]);
    expect(contributedIn('chat.topbar.tools')).toEqual([]);
    expect(contributedIn('sidebar.menu')).toEqual([]);
    expect(contributedIn('profile.actions')).toEqual([]);
    expect(contributedIn('popup.closeButton')).toEqual([]);

    const resolvedSubtab = slots.resolveFirst('settings.subtab', {key: 'customSubtab'});
    expect(resolvedSubtab?.contribution.pluginId).toBe('org.test.p4b.ui-active');
    expect((resolvedSubtab?.output as HTMLElement).textContent).toBe('external settings.subtab');
    const resolvedSection = slots.resolveFirst('settings.section', {key: 'customSection'});
    expect((resolvedSection?.output as HTMLElement).textContent).toBe('external settings.section');

    // Grant the remaining slot capabilities -> each narrow slot has its own contribution.
    await runtime.grant('org.test.p4b.ui-active', [
      'ui.slot:emoticons', 'ui.slot:topbar', 'ui.slot:sidebar', 'ui.slot:profile', 'ui.slot:popup'
    ]);
    expect(contributedIn('emoticons.tabs')).toHaveLength(1);
    expect(contributedIn('chat.topbar.tools')).toHaveLength(1);
    expect(contributedIn('sidebar.menu')).toHaveLength(1);
    expect(contributedIn('profile.actions')).toHaveLength(1);
    expect(contributedIn('popup.closeButton')).toHaveLength(1);
    const resolvedPopup = slots.resolveFirst('popup.closeButton', {});
    expect(resolvedPopup?.contribution.pluginId).toBe('org.test.p4b.ui-active');
    expect((resolvedPopup?.output as HTMLElement).textContent).toBe('external popup.closeButton');

    // Revoking one narrow capability removes only that slot (reload re-checks grants).
    await runtime.revoke('org.test.p4b.ui-active', ['ui.slot:popup']);
    expect(contributedIn('popup.closeButton')).toEqual([]);
    expect(slots.resolveFirst('popup.closeButton', {})).toBeUndefined();
    expect(contributedIn('settings.subtab')).toHaveLength(1);

    await runtime.revoke('org.test.p4b.ui-active', [
      'ui.slot:settings', 'ui.slot:emoticons', 'ui.slot:topbar', 'ui.slot:sidebar', 'ui.slot:profile'
    ]);
    for(const slot of allSlots) expect(contributedIn(slot)).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. Integrity, Ed25519, static index, update/rollback/revocation             */
/* -------------------------------------------------------------------------- */

describe('P4b package integrity, Ed25519 signatures and static index format', () => {
  it('verifies Ed25519 signatures and rejects tampering / unknown keys', async () => {
    const {pair, publicKeyBase64} = await generateEd25519();
    const other = await generateEd25519();
    const bytes = utf8Encode('{"manifest":{"id":"x"},"source":"y"}');
    const signature = await signBytes(pair.privateKey, bytes);
    const publicKey: TrustedPublisherKey = {keyId: 'k1', publicKey: publicKeyBase64};
    expect(await verifyEd25519Signature(publicKey.publicKey, signature, bytes)).toEqual({ok: true});
    expect((await verifyEd25519Signature(publicKey.publicKey, signature, utf8Encode('tampered'))).ok).toBe(false);
    expect((await verifyEd25519Signature(other.publicKeyBase64, signature, bytes)).ok).toBe(false);
    expect((await verifyEd25519Signature(publicKey.publicKey, 'not-a-signature', bytes)).ok).toBe(false);
    // Hex signature + JWK public key also work.
    const hexSignature = [...decodeHexBytes(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const jwk = await (globalThis as any).crypto.subtle.exportKey('jwk', pair.publicKey);
    expect(await verifyEd25519Signature(jwk, hexSignature, bytes)).toEqual({ok: true});
  });

  it('parses and validates static index JSON, rejects unsafe fields/URLs and enforces sequence monotonicity', async () => {
    const {pair} = await generateEd25519();
    const routes = new Map<string, string>();
    const pkg = {manifest: {id: 'org.test.p4b.idx', version: '1.0.0'}, source: 'x'};
    const index = makeIndex();
    await addIndexEntry(index, routes, {
      manifest: {schemaVersion: 1, id: 'org.test.p4b.idx', name: 'Idx', version: '1.0.0', apiVersion: '^1.0.0', runtime: 'quickjs', entry: 'dist/main.js'}
    } as any, {pair} as any);
    const parsed = parseStaticIndex(JSON.stringify(index));
    expect(parsed.plugins[0]).toMatchObject({id: 'org.test.p4b.idx', version: '1.0.0', publisherKeyId: 'test-key'});
    expect(resolveIndexEntryUrl(parsed.plugins[0], INDEX_URL)).toBe('https://static.example/packages/org.test.p4b.idx-1.0.0.json');
    expect(() => resolveIndexEntryUrl(parsed.plugins[0])).toThrow();
    expect(resolveIndexEntryUrl({url: 'https://cdn.example/p.json'}, INDEX_URL)).toBe('https://cdn.example/p.json');

    const badInputs: any[] = [
      {},
      {schemaVersion: 2, plugins: []},
      {schemaVersion: 1, plugins: 'nope'},
      {schemaVersion: 1, plugins: [], extra: true},
      {schemaVersion: 1, plugins: [{id: 'org.test.x', version: '1.0.0', url: './x.json', sha256: 'abc'}]},
      {schemaVersion: 1, plugins: [{id: 'org.test.x', version: 'not-semver', url: './x.json', sha256: 'a'.repeat(64)}]},
      {schemaVersion: 1, plugins: [{id: 'org.test.x', version: '1.0.0', url: 'javascript:alert(1)', sha256: 'a'.repeat(64)}]},
      {schemaVersion: 1, plugins: [{id: 'org.test.x', version: '1.0.0', url: './x.json', sha256: 'a'.repeat(64), signature: 123}]},
      {schemaVersion: 1, plugins: [
        {id: 'org.test.x', version: '1.0.0', url: './x.json', sha256: 'a'.repeat(64)},
        {id: 'org.test.x', version: '1.0.0', url: './y.json', sha256: 'b'.repeat(64)}
      ]},
      {schemaVersion: 1, plugins: [], revoked: [{id: 'org.test.x', version: '1.0.0', unknown: 1}]}
    ];
    for(const input of badInputs) {
      expect(errorCodeOf(() => parseStaticIndex(input))).toBe('E_INDEX_INVALID');
    }
    expect(errorCodeOf(() => parseStaticIndex({
      schemaVersion: 1,
      plugins: [{
        id: 'org.test.x', version: '1.0.0', url: './x.json', sha256: 'a'.repeat(64),
        permissions: ['message.send']
      }]
    }))).toBe('E_PERMISSION_FORBIDDEN');

    const indexObj = parseStaticIndex({
      schemaVersion: 1,
      sequence: 5,
      plugins: [{
        id: 'org.test.x', version: '1.0.0', url: './x.json', sha256: 'a'.repeat(64),
        revoked: true, revokedReason: 'bad build'
      }],
      revoked: [{id: 'org.test.y', version: '1.0.0', reason: 'security'}]
    });
    expect(isEntryRevoked(indexObj, 'org.test.x', '1.0.0')).toEqual({revoked: true, reason: 'bad build'});
    expect(isEntryRevoked(indexObj, 'org.test.y', '1.0.0').revoked).toBe(true);
    expect(isEntryRevoked(indexObj, 'org.test.y', '2.0.0').revoked).toBe(false);

    // Sequence monotonicity persists across loads (via host persistence).
    const persistence = new MemoryExternalPersistence();
    const host = await bootHost({externalRuntime: {persistence}});
    const manager = host.getExternalRuntime().getIndexManager();
    await manager.loadIndexJson(makeIndex([], {sequence: 5}));
    await expectCode(manager.loadIndexJson(makeIndex([], {sequence: 4})), 'E_INDEX_ROLLBACK');
    await manager.loadIndexJson(makeIndex([], {sequence: 5}));
    expect(manager.getStatus()).toMatchObject({loaded: true, sequence: 5, entryCount: 0});
  });
});

describe('P4b static index URL configuration', () => {
  it('loads a static index from a URL through host config and auto-installs with zero grants', async () => {
    const key = await generateEd25519();
    const routes = new Map<string, string>();
    const fetchMock = makeFetch(routes);
    const pkg = {
      manifest: {
        schemaVersion: 1,
        id: 'org.test.p4b.auto',
        name: 'Auto Index Plugin',
        version: '1.0.0',
        apiVersion: '^1.0.0',
        runtime: 'quickjs',
        entry: 'dist/main.js',
        permissions: ['commands.register', 'ui.render:message'],
        contributes: {commands: [{id: 'info', title: 'Info', input: 'none'}]}
      },
      source: `tweb.commands.register('info', function() { return {type: 'text', text: 'auto-ok'}; });`
    };
    const index = makeIndex([], {sequence: 7});
    await addIndexEntry(index, routes, pkg, {pair: key.pair} as any);
    routes.set(INDEX_URL, JSON.stringify(index));
    const persistence = new MemoryExternalPersistence();
    const host = await bootHost({
      externalRuntime: {
        persistence,
        staticIndex: {
          indexUrl: INDEX_URL,
          trustedPublisherKeys: [{keyId: 'test-key', publicKey: key.publicKeyBase64, format: 'raw'}],
          fetch: fetchMock,
          requireSignature: true,
          autoInstall: ['org.test.p4b.auto']
        }
      }
    });
    const runtime = host.getExternalRuntime();
    const info = runtime.inspect('org.test.p4b.auto');
    expect(info?.active).toBe(true);
    expect(info?.installRecord.verification.status).toBe('verified');
    expect(info?.installRecord.origin).toMatchObject({kind: 'static-index', indexEntryId: 'org.test.p4b.auto@1.0.0'});
    expect(runtime.getPermissions('org.test.p4b.auto')?.granted).toEqual([]);
    const denied = await runtime.runCommand('org.test.p4b.auto', 'info', {});
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('E_PERMISSION_DENIED');
    await runtime.grant('org.test.p4b.auto', ['commands.register', 'ui.render:message']);
    const ok = await runtime.runCommand('org.test.p4b.auto', 'info', {});
    expect(ok.ok).toBe(true);
    expect((ok.node as HTMLElement).textContent).toBe('auto-ok');
    expect(runtime.getIndexManager().getStatus()).toMatchObject({
      loaded: true,
      indexUrl: INDEX_URL,
      sequence: 7,
      entryCount: 1,
      requireSignature: true
    });
    const list = runtime.getIndexManager().listEntries();
    expect(list[0]).toMatchObject({id: 'org.test.p4b.auto', version: '1.0.0', installed: true, revokedEffective: false});
  });
});

describe('P4b static index install, update, rollback and revocation', () => {
  async function setupIndexHost(options: {persistence?: ExternalPluginPersistence; kvQuota?: any} = {}) {
    const key = await generateEd25519();
    const routes = new Map<string, string>();
    const fetchMock = makeFetch(routes);
    const persistence = options.persistence ?? new MemoryExternalPersistence();
    const host = await bootHost({
      externalRuntime: {
        persistence,
        ...(options.kvQuota ? {kvQuota: options.kvQuota} : {}),
        staticIndex: {
          trustedPublisherKeys: [{keyId: 'test-key', publicKey: key.publicKeyBase64, format: 'raw'}],
          fetch: fetchMock,
          requireSignature: true
        }
      }
    });
    const runtime = host.getExternalRuntime();
    const manager = runtime.getIndexManager();
    return {key, routes, fetchMock, persistence, host, runtime, manager};
  }

  function indexedPackage(id: string, version: string, permissions: string[], source: string, extraManifest: Record<string, any> = {}) {
    const commands: any[] = [{id: 'info', title: 'Info', input: 'none'}];
    if(permissions.includes('message.read:selected')) {
      commands.push({id: 'setKV', title: 'Set KV', input: 'selection'}, {id: 'getKV', title: 'Get KV', input: 'none'});
    }
    return {
      manifest: {
        schemaVersion: 1,
        id,
        name: `Indexed ${id}`,
        version,
        apiVersion: '^1.0.0',
        runtime: 'quickjs',
        entry: 'dist/main.js',
        permissions,
        contributes: {commands},
        ...extraManifest
      },
      source
    };
  }

  function updateSource(marker: string) {
    return `
      tweb.commands.register('info', function() { return {type: 'text', text: '${marker}'}; });
      tweb.commands.register('setKV', async function(input) {
        await tweb.storage.set('k', input.selectionText);
        return {type: 'text', text: 'stored-${marker}'};
      });
      tweb.commands.register('getKV', async function() {
        var value = await tweb.storage.get('k');
        return {type: 'text', text: JSON.stringify(value)};
      });
    `;
  }

  const UPDATE_ID = 'org.test.p4b.update';
  const UPDATE_PERMS_V1 = ['commands.register', 'ui.render:message', 'message.read:selected', 'storage.private'];

  it('installs a verified signed package, records origin/hash, and rejects integrity/signature/trust/revocation failures', async () => {
    const {key, routes, host, runtime, manager} = await setupIndexHost();
    const pkg = indexedPackage('org.test.p4b.verified', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('verified'));
    const index = makeIndex();
    const {entry, decodedUrl, sha256} = await addIndexEntry(index, routes, pkg, {pair: key.pair} as any);
    await manager.loadIndexJson(index, {indexUrl: INDEX_URL});

    const result = await manager.installFromIndex('org.test.p4b.verified');
    expect(result).toMatchObject({ok: true, pluginId: 'org.test.p4b.verified', version: '1.0.0', updated: false, upToDate: false});
    expect(result.grantedPermissions).toEqual([]);
    expect(result.requiresReauthorization).toBe(true);
    expect(result.addedPermissions.sort()).toEqual([...pkg.manifest.permissions].sort());

    const info = runtime.inspect('org.test.p4b.verified')!;
    expect(info.installRecord.origin).toEqual({
      kind: 'static-index',
      url: decodedUrl,
      indexEntryId: 'org.test.p4b.verified@1.0.0'
    });
    expect(info.installRecord.verification).toMatchObject({status: 'verified', verifier: 'static-index:ed25519:test-key'});
    expect(info.installRecord.packageSha256).toBe(sha256);
    expect(info.installRecord.packageHash).toMatch(/^[0-9a-f]{64}$/);

    // Default deny until an explicit grant.
    const denied = await runtime.runCommand('org.test.p4b.verified', 'info', {});
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('E_PERMISSION_DENIED');
    await runtime.grant('org.test.p4b.verified', pkg.manifest.permissions);
    const allowed = await runtime.runCommand('org.test.p4b.verified', 'info', {});
    expect(allowed.ok).toBe(true);
    expect((allowed.node as HTMLElement).textContent).toBe('verified');

    // Same version same hash is a no-op.
    const upToDate = await manager.installFromIndex('org.test.p4b.verified', {version: '1.0.0'});
    expect(upToDate).toMatchObject({upToDate: true, updated: false, version: '1.0.0'});

    // Tampered package bytes -> SHA-256 mismatch.
    routes.set(decodedUrl, JSON.stringify({...pkg, source: 'tampered'}));
    await expectCode(manager.installFromIndex('org.test.p4b.verified', {version: '1.0.0'}), 'E_VERIFICATION_FAILED');

    // Bad signature over correct digest.
    const badSigPkg = indexedPackage('org.test.p4b.badsig', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('badsig'));
    const badSigIndex = makeIndex();
    await addIndexEntry(badSigIndex, routes, badSigPkg, {pair: key.pair} as any, {
      entryOverrides: {signature: encodeBase64(new Uint8Array(64).fill(7))}
    });
    routes.set(new URL(badSigIndex.plugins[0].url, INDEX_URL).toString(), JSON.stringify(badSigPkg));
    await manager.loadIndexJson(badSigIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex('org.test.p4b.badsig'), 'E_VERIFICATION_FAILED');

    // Unknown publisher key -> fail closed.
    const unknownKeyPkg = indexedPackage('org.test.p4b.unknownkey', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('unknown'));
    const unknownIndex = makeIndex();
    await addIndexEntry(unknownIndex, routes, unknownKeyPkg, {pair: key.pair} as any, {publisherKeyId: 'other-key'});
    await manager.loadIndexJson(unknownIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex('org.test.p4b.unknownkey'), 'E_VERIFICATION_FAILED');

    // Unsigned entry rejected when requireSignature=true.
    const unsignedPkg = indexedPackage('org.test.p4b.unsigned', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('unsigned'));
    const unsignedIndex = makeIndex();
    await addIndexEntry(unsignedIndex, routes, unsignedPkg, {pair: key.pair} as any, {sign: false});
    await manager.loadIndexJson(unsignedIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex('org.test.p4b.unsigned'), 'E_VERIFICATION_FAILED');

    // Revoked entry cannot be installed.
    const revokedPkg = indexedPackage('org.test.p4b.revoked', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('revoked'));
    const revokedIndex = makeIndex();
    await addIndexEntry(revokedIndex, routes, revokedPkg, {pair: key.pair} as any, {entryOverrides: {revoked: true, revokedReason: 'CVE-test'}});
    await manager.loadIndexJson(revokedIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex('org.test.p4b.revoked'), 'E_PLUGIN_REVOKED');

    // Manifest id/version mismatch with index entry.
    const mismatchPkg = indexedPackage('org.test.p4b.mismatch', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('mismatch'));
    const mismatchIndex = makeIndex();
    const mismatchBody = JSON.stringify(mismatchPkg);
    const mismatchBytes = utf8Encode(mismatchBody);
    const mismatchSha = await sha256HexBytes(mismatchBytes);
    routes.set('https://static.example/packages/mismatch.json', mismatchBody);
    mismatchIndex.plugins.push({
      id: 'org.test.p4b.other', version: '1.0.0', apiVersion: '^1.0.0', url: './packages/mismatch.json',
      sha256: mismatchSha, publisherKeyId: 'test-key', signature: await signBytes(key.pair.privateKey, mismatchBytes)
    });
    await manager.loadIndexJson(mismatchIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex('org.test.p4b.other'), 'E_MANIFEST_INVALID');

    // Index permissions metadata must match package manifest.permissions.
    const permPkg = indexedPackage('org.test.p4b.permmismatch', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('perm'));
    const permIndex = makeIndex();
    await addIndexEntry(permIndex, routes, permPkg, {pair: key.pair} as any);
    // Add an explicit mismatching permissions field by replacing the entry before normalization.
    permIndex.plugins[0].permissions = ['commands.register'];
    await manager.loadIndexJson(permIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex('org.test.p4b.permmismatch'), 'E_INDEX_INVALID');

    // Missing package URL -> E_PACKAGE_NOT_FOUND.
    await manager.loadIndexJson(index, {indexUrl: INDEX_URL});
    routes.delete(decodedUrl);
    await expectCode(manager.installFromIndex('org.test.p4b.verified'), 'E_PACKAGE_NOT_FOUND');
    expect(host.getPluginInfo('org.test.p4b.verified')?.enabled).toBe(true);
  });

  it('updates with downgrade protection, new-permission re-auth, KV preservation, atomic failure and rollback across restart', async () => {
    const {key, routes, persistence, host, runtime, manager} = await setupIndexHost();
    const pkgV1 = indexedPackage(UPDATE_ID, '1.0.0', UPDATE_PERMS_V1, updateSource('v1'));
    const indexV1 = makeIndex([], {sequence: 1});
    const entryV1 = await addIndexEntry(indexV1, routes, pkgV1, {pair: key.pair} as any);
    await manager.loadIndexJson(indexV1, {indexUrl: INDEX_URL});
    const installV1 = await manager.installFromIndex(UPDATE_ID, {permissions: UPDATE_PERMS_V1});
    expect(installV1).toMatchObject({version: '1.0.0', updated: false, grantedPermissions: expect.arrayContaining(UPDATE_PERMS_V1)});
    expect((await runtime.runCommand(UPDATE_ID, 'info', {}) as any).node.textContent).toBe('v1');
    expect((await runtime.runCommand(UPDATE_ID, 'setKV', {selectionText: 'keep-me'})).ok).toBe(true);
    expect((await runtime.runCommand(UPDATE_ID, 'getKV', {}) as any).node.textContent).toBe('"keep-me"');

    // v1.1 adds ui.slot:toolbar (a new required permission) and a declarative toolbar contribution.
    const pkgV11 = indexedPackage(
      UPDATE_ID,
      '1.1.0',
      [...UPDATE_PERMS_V1, 'ui.slot:toolbar'],
      updateSource('v1.1'),
      {
        contributes: {
          commands: [
            {id: 'info', title: 'Info', input: 'none'},
            {id: 'setKV', title: 'Set KV', input: 'selection'},
            {id: 'getKV', title: 'Get KV', input: 'none'}
          ],
          ui: [{
            slot: 'composer.toolbar.extra',
            id: 'update-toolbar-button',
            priority: 10,
            schema: {type: 'element', tag: 'button', text: 'Update Tool', action: 'update-tool'}
          }]
        }
      }
    );
    const indexV11 = makeIndex([], {sequence: 2});
    await addIndexEntry(indexV11, routes, pkgV1, {pair: key.pair} as any);
    await addIndexEntry(indexV11, routes, pkgV11, {pair: key.pair} as any);
    await manager.loadIndexJson(indexV11, {indexUrl: INDEX_URL});

    const updated = await manager.installFromIndex(UPDATE_ID);
    expect(updated).toMatchObject({
      ok: true,
      version: '1.1.0',
      previousVersion: '1.0.0',
      updated: true,
      upToDate: false,
      addedPermissions: ['ui.slot:toolbar'],
      requiresReauthorization: true
    });
    expect(updated.grantedPermissions.sort()).toEqual([...UPDATE_PERMS_V1].sort());
    expect(updated.grantedPermissions).not.toContain('ui.slot:toolbar');
    expect(runtime.getPermissions(UPDATE_ID)?.granted.sort()).toEqual([...UPDATE_PERMS_V1].sort());
    expect((await runtime.runCommand(UPDATE_ID, 'info', {}) as any).node.textContent).toBe('v1.1');
    // KV preserved across the update.
    expect((await runtime.runCommand(UPDATE_ID, 'getKV', {}) as any).node.textContent).toBe('"keep-me"');
    // New permission contribution is gated until explicitly granted.
    const toolbarContribs = () => host.getUISlots().listContributions('composer.toolbar.extra').filter((c: any) => c.pluginId === UPDATE_ID);
    expect(toolbarContribs()).toEqual([]);

    // Explicit grant activates the new contribution; revoking removes it.
    await runtime.grant(UPDATE_ID, ['ui.slot:toolbar']);
    expect(toolbarContribs()).toHaveLength(1);
    await runtime.revoke(UPDATE_ID, ['ui.slot:toolbar']);
    expect(toolbarContribs()).toEqual([]);
    await runtime.grant(UPDATE_ID, ['ui.slot:toolbar']);

    // Downgrade is refused even when the older entry exists.
    await expectCode(manager.installFromIndex(UPDATE_ID, {version: '1.0.0'}), 'E_VERSION_DOWNGRADE');
    expect(runtime.inspect(UPDATE_ID)?.installRecord.version).toBe('1.1.0');

    // Failed update (valid signature/hash, broken source) is atomic: previous version stays active, KV intact, rollback snapshot untouched.
    const pkgBroken = indexedPackage(
      UPDATE_ID,
      '2.0.0',
      [...UPDATE_PERMS_V1, 'ui.slot:toolbar'],
      `throw new Error('v2-broken');`,
      {
        contributes: {
          commands: [{id: 'info', title: 'Info', input: 'none'}],
          ui: [{
            slot: 'composer.toolbar.extra',
            id: 'update-toolbar-button',
            priority: 10,
            schema: {type: 'element', tag: 'button', text: 'Broken Tool', action: 'broken-tool'}
          }]
        }
      }
    );
    const indexV2 = makeIndex([], {sequence: 3});
    await addIndexEntry(indexV2, routes, pkgV1, {pair: key.pair} as any);
    await addIndexEntry(indexV2, routes, pkgV11, {pair: key.pair} as any);
    await addIndexEntry(indexV2, routes, pkgBroken, {pair: key.pair} as any);
    await manager.loadIndexJson(indexV2, {indexUrl: INDEX_URL});
    await expect(manager.installFromIndex(UPDATE_ID)).rejects.toBeTruthy();
    expect(runtime.inspect(UPDATE_ID)?.active).toBe(true);
    expect(runtime.inspect(UPDATE_ID)?.installRecord.version).toBe('1.1.0');
    expect((await runtime.runCommand(UPDATE_ID, 'info', {}) as any).node.textContent).toBe('v1.1');
    expect((await runtime.runCommand(UPDATE_ID, 'getKV', {}) as any).node.textContent).toBe('"keep-me"');
    expect((await manager.getRollbackSnapshot(UPDATE_ID))?.manifest.version).toBe('1.0.0');

    // Restart: persisted v1.1 + grants + KV + rollback snapshot restore, then rollback to v1.
    await runtime.flushPersistence();
    await host.dispose();
    hosts = hosts.filter((h) => h !== host);
    const boot2 = await setupIndexHost({persistence, kvQuota: undefined});
    const runtime2 = boot2.runtime;
    const manager2 = boot2.manager;
    expect(runtime2.inspect(UPDATE_ID)?.active).toBe(true);
    expect(runtime2.inspect(UPDATE_ID)?.installRecord.version).toBe('1.1.0');
    expect(runtime2.getPermissions(UPDATE_ID)?.granted).toContain('ui.slot:toolbar');
    expect((await runtime2.runCommand(UPDATE_ID, 'getKV', {}) as any).node.textContent).toBe('"keep-me"');
    expect((await manager2.getRollbackSnapshot(UPDATE_ID))?.manifest.version).toBe('1.0.0');
    await manager2.loadIndexJson(indexV2, {indexUrl: INDEX_URL});
    const rolled = await manager2.rollback(UPDATE_ID);
    expect(rolled).toMatchObject({ok: true, pluginId: UPDATE_ID, version: '1.0.0', previousVersion: '1.1.0'});
    expect(rolled.grantedPermissions.sort()).toEqual([...UPDATE_PERMS_V1].sort());
    expect(runtime2.inspect(UPDATE_ID)?.active).toBe(true);
    expect(runtime2.inspect(UPDATE_ID)?.installRecord.version).toBe('1.0.0');
    expect((await runtime2.runCommand(UPDATE_ID, 'info', {}) as any).node.textContent).toBe('v1');
    expect((await runtime2.runCommand(UPDATE_ID, 'getKV', {}) as any).node.textContent).toBe('"keep-me"');
    expect(runtime2.getPermissions(UPDATE_ID)?.granted).not.toContain('ui.slot:toolbar');
    expect(boot2.host.getUISlots().listContributions('composer.toolbar.extra').filter((c: any) => c.pluginId === UPDATE_ID)).toEqual([]);
    await expectCode(manager2.rollback(UPDATE_ID), 'E_NO_ROLLBACK');
  });

  it('refuses same-version content conflicts and handles index revocations via sync', async () => {
    const {key, routes, persistence, host, runtime, manager} = await setupIndexHost();
    const id = 'org.test.p4b.conflict';
    const base = indexedPackage('org.test.p4b.sync-a', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('a'));
    const keep = indexedPackage('org.test.p4b.sync-b', '1.0.0', ['commands.register', 'ui.render:message'], updateSource('b'));
    const index = makeIndex([], {sequence: 1});
    await addIndexEntry(index, routes, base, {pair: key.pair} as any);
    await addIndexEntry(index, routes, keep, {pair: key.pair} as any);
    await manager.loadIndexJson(index, {indexUrl: INDEX_URL});
    await manager.installFromIndex('org.test.p4b.sync-a');
    await manager.installFromIndex('org.test.p4b.sync-b');
    expect(runtime.inspect('org.test.p4b.sync-a')?.active).toBe(true);
    expect(runtime.inspect('org.test.p4b.sync-b')?.active).toBe(true);

    // Same version, different content -> E_VERSION_CONFLICT (tested on a fresh plugin id).
    const pkgA = indexedPackage(id, '1.0.0', ['commands.register', 'ui.render:message'], updateSource('one'));
    const pkgB = indexedPackage(id, '1.0.0', ['commands.register', 'ui.render:message'], updateSource('two'));
    const firstIndex = makeIndex([], {sequence: 2});
    await addIndexEntry(firstIndex, routes, pkgA, {pair: key.pair} as any);
    await manager.loadIndexJson(firstIndex, {indexUrl: INDEX_URL});
    await manager.installFromIndex(id);
    const secondIndex = makeIndex([], {sequence: 3});
    await addIndexEntry(secondIndex, routes, pkgB, {pair: key.pair} as any);
    await manager.loadIndexJson(secondIndex, {indexUrl: INDEX_URL});
    await expectCode(manager.installFromIndex(id, {version: '1.0.0'}), 'E_VERSION_CONFLICT');

    // Index revocation (top-level revoked list) uninstalls the matching installed version only.
    const revokedIndex = makeIndex([], {sequence: 4});
    await addIndexEntry(revokedIndex, routes, base, {pair: key.pair} as any);
    await addIndexEntry(revokedIndex, routes, keep, {pair: key.pair} as any);
    revokedIndex.revoked = [{id: 'org.test.p4b.sync-a', version: '1.0.0', reason: 'security advisory'}];
    await manager.loadIndexJson(revokedIndex, {indexUrl: INDEX_URL});
    const synced = await manager.syncFromIndex();
    expect(synced.revoked).toHaveLength(1);
    expect(synced.revoked[0]).toMatchObject({
      pluginId: 'org.test.p4b.sync-a',
      version: '1.0.0',
      action: 'uninstalled',
      reason: 'security advisory'
    });
    expect(runtime.inspect('org.test.p4b.sync-a')).toBeUndefined();
    expect(host.getPluginInfo('org.test.p4b.sync-a')).toBeUndefined();
    expect(runtime.inspect('org.test.p4b.sync-b')?.active).toBe(true);
    await expectCode(manager.installFromIndex('org.test.p4b.sync-a'), 'E_PLUGIN_REVOKED');

    // Entry-level revoked flag also blocks installation and is removed by sync when matching.
    const entryRevokedIndex = makeIndex([], {sequence: 5});
    await addIndexEntry(entryRevokedIndex, routes, keep, {pair: key.pair} as any, {entryOverrides: {revoked: true, revokedReason: 'withdrawn'}});
    await manager.loadIndexJson(entryRevokedIndex, {indexUrl: INDEX_URL});
    const synced2 = await manager.syncFromIndex();
    expect(synced2.revoked[0]).toMatchObject({pluginId: 'org.test.p4b.sync-b', reason: 'withdrawn'});
    expect(runtime.inspect('org.test.p4b.sync-b')).toBeUndefined();
    await expectCode(manager.installFromIndex('org.test.p4b.sync-b'), 'E_PLUGIN_REVOKED');
    void persistence;
  });
});

function decodeHexBytes(base64: string): Uint8Array {
  const bytes = typeof atob === 'function' ? atob(base64) : '';
  const result = new Uint8Array(bytes.length);
  for(let i = 0; i < bytes.length; i++) result[i] = bytes.charCodeAt(i);
  return result;
}
