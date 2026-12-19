import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  EXTERNAL_ALLOWED_EVENTS,
  EXTERNAL_CAPABILITY_CATALOG,
  KNOWN_EXTERNAL_PERMISSIONS,
  capabilityOf,
  checkCapabilityGrant,
  checkPermissionName,
  createGrantSet,
  formatCapability,
  isForbiddenPermission,
  isKnownPermission,
  parseCapability,
  requiredPermissionForUISlot,
  requiredPermissionsForHostMethod,
  validateGrantRequest
} from '@/plugin/sdk/external/permissions';
import {validateExternalPluginManifest} from '@/plugin/sdk/external/manifest';
import {validateDeclarativeSchema} from '@/plugin/sdk/external/schema';
import {ExternalRuntimeError} from '@/plugin/sdk/external/errors';
import {ExternalKVStore} from '@/plugin/runtime/external/kv';
import {CapabilityBroker} from '@/plugin/runtime/external/broker';
import {normalizeExternalPackage} from '@/plugin/runtime/external/localPackage';

function exampleManifest(name: string) {
  const file = resolve(process.cwd(), 'examples/external-plugins', name, 'manifest.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

function errorCode(fn: () => any): string | undefined {
  try {
    fn();
  } catch(error) {
    if(error instanceof ExternalRuntimeError) return error.code;
    throw error;
  }
  return undefined;
}

describe('external plugin permissions', () => {
  it('parses resource.operation:scope triples and exposes the closed catalog', () => {
    expect(KNOWN_EXTERNAL_PERMISSIONS).toContain('storage.private');
    expect(KNOWN_EXTERNAL_PERMISSIONS).toContain('message.read:selected');
    expect(EXTERNAL_CAPABILITY_CATALOG['ui.slot:toolbar']).toMatchObject({
      resource: 'ui', operation: 'slot', scope: 'toolbar', grantRequired: true
    });
    expect(parseCapability('ui.slot:toolbar')).toEqual({resource: 'ui', operation: 'slot', scope: 'toolbar'});
    expect(parseCapability('storage.private')).toEqual({resource: 'storage', operation: 'private', scope: '*'});
    expect(parseCapability('bad')).toBeNull();
    expect(formatCapability({resource: 'ui', operation: 'render', scope: 'message'})).toBe('ui.render:message');
    expect(capabilityOf('message.read:matched')).toEqual({resource: 'message', operation: 'read', scope: 'matched'});
    expect(isKnownPermission('commands.register')).toBe(true);
    expect(isKnownPermission('network.fetch')).toBe(false);
    expect(requiredPermissionForUISlot('composer.toolbar.extra')).toBe('ui.slot:toolbar');
    expect(requiredPermissionForUISlot('settings.page')).toBe('ui.slot:settings');
    expect(requiredPermissionForUISlot('bubble.parts')).toBe('ui.render:message');
    expect(requiredPermissionForUISlot('unknown.slot')).toBeNull();
    expect(requiredPermissionsForHostMethod('storage.get')).toEqual(['storage.private']);
    expect(requiredPermissionsForHostMethod('settings.get')).toEqual(['settings.read']);
    expect(requiredPermissionsForHostMethod('app.managers')).toBeNull();
    expect(EXTERNAL_ALLOWED_EVENTS).toEqual(['action', 'settings.changed', 'lifecycle']);
  });

  it('denies forbidden, unknown and undeclared capabilities fail-closed', () => {
    for(const forbidden of ['network.fetch', 'message.send', 'chat.history', 'contacts.read', 'account.session', 'dom.access', 'service.inject']) {
      const check = checkPermissionName(forbidden);
      expect(check.allowed).toBe(false);
      expect(check.code).toBe('E_PERMISSION_FORBIDDEN');
      expect(isForbiddenPermission(forbidden)).toBe(true);
    }
    expect(checkPermissionName('app.managers').code).toBe('E_PERMISSION_FORBIDDEN');
    expect(checkPermissionName('storage.telepathy').code).toBe('E_PERMISSION_UNKNOWN');
    expect(checkPermissionName('').code).toBe('E_PERMISSION_UNKNOWN');

    const grants = createGrantSet([], ['storage.private']);
    const denied = checkCapabilityGrant(grants, 'storage.private');
    expect(denied.allowed).toBe(false);
    expect(denied.code).toBe('E_PERMISSION_DENIED');
    expect(denied.capability).toEqual({resource: 'storage', operation: 'private', scope: 'plugin'});

    const granted = checkCapabilityGrant(createGrantSet(['storage.private'], ['storage.private']), 'storage.private');
    expect(granted.allowed).toBe(true);
    expect(granted.capability).toEqual({resource: 'storage', operation: 'private', scope: 'plugin'});

    expect(checkCapabilityGrant(createGrantSet(['ui.slot:toolbar'], []), 'ui.slot:toolbar').code).toBe('E_PERMISSION_DENIED');
    const undeclared = validateGrantRequest(new Set(['storage.private']), ['settings.read']);
    expect(undeclared?.code).toBe('E_PERMISSION_NOT_DECLARED');
    expect(validateGrantRequest(new Set(['storage.private']), ['storage.private'])).toBeNull();
  });
});

describe('external manifest validation', () => {
  it('accepts both shipped example manifests and normalizes contributions', () => {
    const wc = validateExternalPluginManifest(exampleManifest('word-count'));
    expect(wc.id).toBe('org.example.word-count');
    expect(wc.runtime).toBe('quickjs');
    expect(wc.contributes?.commands?.[0]).toMatchObject({id: 'wordCount', input: 'selection'});
    expect(wc.contributes?.ui?.[0].slot).toBe('composer.toolbar.extra');
    expect(wc.defaultConfig).toEqual({previewLength: 60});

    const card = validateExternalPluginManifest(exampleManifest('message-card'));
    expect(card.contributes?.renderers?.[0]).toMatchObject({id: 'todo', match: {textPrefix: '/todo '}});
    expect(card.permissions).toContain('message.read:matched');
  });

  it('rejects self-declared trust fields and unsupported runtimes', () => {
    const base = exampleManifest('word-count');
    expect(errorCode(() => validateExternalPluginManifest({...base, visibility: 'internal'}))).toBe('E_MANIFEST_TRUST_FIELD');
    expect(errorCode(() => validateExternalPluginManifest({...base, trust: 'trusted'}))).toBe('E_MANIFEST_TRUST_FIELD');
    expect(errorCode(() => validateExternalPluginManifest({...base, grant: ['message.send']}))).toBe('E_MANIFEST_TRUST_FIELD');
    expect(errorCode(() => validateExternalPluginManifest({...base, runtime: 'native'}))).toBe('E_RUNTIME_UNSUPPORTED');
    expect(errorCode(() => validateExternalPluginManifest({...base, apiVersion: '^2.0.0'}, {hostVersion: '1.0.0'}))).toBe('E_API_VERSION_UNSUPPORTED');
    expect(errorCode(() => validateExternalPluginManifest({...base, schemaVersion: 2}))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({...base, entry: '../evil.js'}))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({...base, unknownField: true}))).toBe('E_MANIFEST_INVALID');
  });

  it('rejects forbidden/unknown permissions and declarations missing contribution permissions', () => {
    const base = exampleManifest('word-count');
    expect(errorCode(() => validateExternalPluginManifest({...base, permissions: ['commands.register', 'message.send']}))).toBe('E_PERMISSION_FORBIDDEN');
    expect(errorCode(() => validateExternalPluginManifest({...base, permissions: ['commands.register', 'storage.telepathy']}))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({...base, permissions: ['commands.register', 'ui.render:message', 'message.read:selected']}))).toBe('E_MANIFEST_INVALID');
    const card = exampleManifest('message-card');
    expect(errorCode(() => validateExternalPluginManifest({...card, permissions: ['ui.render:message', 'storage.private']}))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({
      ...card,
      permissions: ['ui.render:message', 'message.read:matched', 'commands.register'],
      contributes: {...card.contributes, commands: [{id: 'x', title: 'X', input: 'selection'}]}
    }))).toBe('E_MANIFEST_INVALID');
  });

  it('rejects regex match rules, native callbacks and unsafe declarative UI schemas', () => {
    const card = exampleManifest('message-card');
    expect(errorCode(() => validateExternalPluginManifest({
      ...card,
      contributes: {
        ...card.contributes,
        renderers: [{id: 'todo', match: {regex: '.*'}}]
      }
    }))).toBe('E_MANIFEST_INVALID');

    const base = exampleManifest('word-count');
    expect(errorCode(() => validateExternalPluginManifest({
      ...base,
      contributes: {
        ...base.contributes,
        ui: [{...base.contributes.ui[0], render: '() => document.body'}] as any
      }
    }))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({
      ...base,
      contributes: {
        ...base.contributes,
        ui: [{...base.contributes.ui[0], schema: {type: 'element', tag: 'script', text: 'alert(1)'}}]
      }
    }))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({
      ...base,
      contributes: {
        ...base.contributes,
        ui: [{...base.contributes.ui[0], schema: {type: 'host', component: 'externalCommandButton', props: {onclick: 'x'}}}]
      }
    }))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => validateExternalPluginManifest({
      ...base,
      contributes: {
        ...base.contributes,
        ui: [{...base.contributes.ui[0], slot: 'bubble.parts', schema: {type: 'host', component: 'externalCommandButton'}}]
      }
    }))).toBe('E_MANIFEST_INVALID');
  });
});

function deepSchema(depth: number): any {
  let node: any = {type: 'text', text: 'deep'};
  for(let i = 0; i < depth; i++) node = {type: 'element', tag: 'span', children: [node]};
  return node;
}

describe('declarative schema validation (external)', () => {
  it('accepts safe data schema including allowlisted host nodes', () => {
    expect(validateDeclarativeSchema(null)).toBeNull();
    const schema = {
      type: 'fragment',
      children: [
        {type: 'text', text: 'hi'},
        {type: 'element', tag: 'section', className: 'tweb-ext-card', attrs: {role: 'note', 'data-plugin': 'x'}, children: [
          {type: 'element', tag: 'button', text: 'Ok', action: 'ok', payload: {count: 2}}
        ]},
        {type: 'host', component: 'externalCommandButton', props: {command: 'wordCount', label: '字数'}}
      ]
    };
    expect(() => validateDeclarativeSchema(schema, {allowHostComponents: true, allowedHostComponents: ['externalCommandButton']})).not.toThrow();
    expect(errorCode(() => validateDeclarativeSchema(schema))).toBe('E_INVALID_SCHEMA');
  });

  it('rejects HTML/CSS/DOM/JS smuggling and resource-exhausting trees', () => {
    const invalid = [
      {type: 'html', html: '<b>x</b>'},
      {type: 'element', tag: 'script', text: 'alert(1)'},
      {type: 'element', tag: 'img', attrs: {src: 'https://evil'}},
      {type: 'element', tag: 'div', style: 'position:fixed'},
      {type: 'element', tag: 'div', innerHTML: '<b>x</b>'},
      {type: 'element', tag: 'div', attrs: {onclick: 'alert(1)'}},
      {type: 'element', tag: 'div', attrs: {style: 'color:red'}},
      {type: 'element', tag: 'div', className: 'a;background:url(x)'},
      {type: 'element', tag: 'div', action: 'bad action!'},
      {type: 'element', tag: 'div', payload: {fn: () => 1}},
      {type: 'element', tag: 'div', children: 'nope'},
      {type: 'element', tag: 'div', text: 'x'.repeat(5000)},
      {type: 'fragment', children: Array.from({length: 40}, () => ({type: 'text', text: 'x'}))},
      {type: 'element', tag: 'div', attrs: Object.fromEntries(Array.from({length: 20}, (_, i) => [`data-k${i}`, 'x']))},
      deepSchema(14),
    ];
    for(const schema of invalid) {
      expect(errorCode(() => validateDeclarativeSchema(schema))).toBe('E_INVALID_SCHEMA');
    }
    expect(errorCode(() => validateDeclarativeSchema({type: 'host', component: 'externalCommandButton', props: {}}, {allowHostComponents: true, allowedHostComponents: ['externalCommandButton']}))).toBeUndefined();
    expect(errorCode(() => validateDeclarativeSchema({type: 'host', component: 'other', props: {}}, {allowHostComponents: true, allowedHostComponents: ['externalCommandButton']}))).toBe('E_INVALID_SCHEMA');
    const manyNodes = {type: 'fragment', children: Array.from({length: 30}, () => ({type: 'element', tag: 'span', children: Array.from({length: 4}, () => ({type: 'text', text: 'x'}))}))};
    expect(errorCode(() => validateDeclarativeSchema(manyNodes))).toBe('E_INVALID_SCHEMA');
  });
});

describe('external KV store and capability broker', () => {
  it('enforces key/value/entry/total quotas and per-plugin isolation', () => {
    const store = new ExternalKVStore({maxEntries: 2, maxKeyBytes: 8, maxValueBytes: 16, maxTotalBytes: 24});
    store.set('a', 'k', {v: 1});
    expect(store.get('a', 'k')).toEqual({v: 1});
    expect(store.get('a', 'missing')).toBeNull();
    expect(store.get('b', 'k')).toBeNull();
    store.set('b', 'k', 'other');
    expect(store.get('b', 'k')).toBe('other');

    expect(errorCode(() => store.set('a', 'long-key-name', 1))).toBe('E_QUOTA_EXCEEDED');
    expect(errorCode(() => store.set('a', 'k2', 'x'.repeat(20)))).toBe('E_QUOTA_EXCEEDED');
    store.set('a', 'k2', '1234567890123');
    expect(errorCode(() => store.set('a', 'k3', 1))).toBe('E_QUOTA_EXCEEDED');
    expect(errorCode(() => store.set('a', 'k2', 'x'.repeat(20)))).toBe('E_QUOTA_EXCEEDED');
    expect(store.stats('a').entries).toBe(2);
    expect(store.keys('a').sort()).toEqual(['k', 'k2']);
    expect(store.delete('a', 'k2')).toBe(true);
    expect(store.delete('a', 'k2')).toBe(false);
    store.clearPlugin('a');
    expect(store.keys('a')).toEqual([]);
    expect(store.get('b', 'k')).toBe('other');
  });

  it('broker denies by default, re-checks each host call and forbids privileged methods', () => {
    const broker = new CapabilityBroker({
      pluginId: 'org.test.broker',
      declaredPermissions: ['storage.private', 'settings.read', 'events.subscribe:external'],
      grantedPermissions: [],
      kvQuota: {maxEntries: 2, maxKeyBytes: 16, maxValueBytes: 32, maxTotalBytes: 64},
      settings: {theme: 'dark'},
      maxMessageBytes: 512
    });
    expect(broker.check('storage.private').allowed).toBe(false);
    expect(JSON.parse(broker.handleHostCall('storage.set', JSON.stringify({key: 'a', value: 1})))).toMatchObject({
      ok: false, error: {code: 'E_PERMISSION_DENIED'}
    });
    expect(() => broker.grant(['message.send'])).toThrow();
    expect(errorCode(() => broker.grant(['message.send']))).toBe('E_PERMISSION_FORBIDDEN');
    expect(errorCode(() => broker.grant(['settings.read', 'commands.register']))).toBe('E_PERMISSION_NOT_DECLARED');

    expect(broker.listGranted()).toEqual([]);
    broker.grant(['storage.private']);
    expect(JSON.parse(broker.handleHostCall('storage.set', JSON.stringify({key: 'a', value: {n: 1}}))).ok).toBe(true);
    expect(JSON.parse(broker.handleHostCall('storage.get', JSON.stringify({key: 'a'})))).toEqual({ok: true, value: {n: 1}});
    expect(JSON.parse(broker.handleHostCall('settings.get', '{}'))).toMatchObject({ok: false, error: {code: 'E_PERMISSION_DENIED'}});

    broker.grant(['settings.read']);
    expect(JSON.parse(broker.handleHostCall('settings.get', '{}'))).toEqual({ok: true, value: {theme: 'dark'}});
    const epochBefore = broker.getEpoch();
    broker.revoke(['settings.read']);
    expect(broker.getEpoch()).toBeGreaterThan(epochBefore);
    expect(JSON.parse(broker.handleHostCall('settings.get', '{}'))).toMatchObject({ok: false, error: {code: 'E_PERMISSION_DENIED'}});

    for(const forbidden of ['app.managers', 'tg.rootScope', 'account.session', 'message.send', 'chat.history', 'network.fetch', 'dom.access', 'service.call']) {
      const response = JSON.parse(broker.handleHostCall(forbidden, '{}'));
      expect(response.ok).toBe(false);
      expect(response.error.code).toBe('E_PERMISSION_FORBIDDEN');
    }
    expect(JSON.parse(broker.handleHostCall('storage.unknown', '{}')).error.code).toBe('E_UNKNOWN_METHOD');
    expect(JSON.parse(broker.handleHostCall('noSuchMethod', '{}')).error.code).toBe('E_UNKNOWN_METHOD');
    expect(JSON.parse(broker.handleHostCall('storage.get', 'x'.repeat(600))).error.code).toBe('E_MESSAGE_TOO_LARGE');
    expect(JSON.parse(broker.handleHostCall('storage.get', 'not-json')).error.code).toBe('E_INVALID_PARAM');
    expect(JSON.parse(broker.handleHostCall('storage.get', '{"key":""}')).error.code).toBe('E_INVALID_PARAM');
    expect(JSON.parse(broker.handleHostCall('storage.set', JSON.stringify({key: 'big', value: 'x'.repeat(80)}))).error.code).toBe('E_QUOTA_EXCEEDED');
    expect(broker.authorizeEvent('action')?.code).toBe('E_PERMISSION_DENIED');
    broker.grant(['events.subscribe:external']);
    expect(broker.authorizeEvent('action')).toBeNull();
    expect(broker.authorizeEvent('chat.history')?.code).toBe('E_PERMISSION_DENIED');
    expect(JSON.parse(broker.handleHostCall('settings.get', '{}')).error.code).toBe('E_PERMISSION_DENIED');
  });

  it('normalizes local packages and future static-index metadata without trusting it', () => {
    const manifest = validateExternalPluginManifest(exampleManifest('word-count'));
    const source = '/* source */';
    const pkg = normalizeExternalPackage({manifest, source, origin: {kind: 'static-index', url: 'https://example.invalid/pkg.zip'}, integrity: {sha256: 'a'.repeat(64)}, signature: {algorithm: 'ed25519', value: 'sig', publisherKeyId: 'k1'}});
    expect(pkg.origin).toEqual({kind: 'static-index', url: 'https://example.invalid/pkg.zip'});
    expect(pkg.integrity?.sha256).toBe('a'.repeat(64));
    expect(pkg.signature?.algorithm).toBe('ed25519');
    expect(errorCode(() => normalizeExternalPackage({manifest, source, integrity: {sha256: 'short'}}))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => normalizeExternalPackage({manifest, source, signature: {algorithm: 'rsa', value: 'x'}}))).toBe('E_MANIFEST_INVALID');
    expect(errorCode(() => normalizeExternalPackage({manifest, source, extra: 1}))).toBe('E_MANIFEST_INVALID');
  });
});
