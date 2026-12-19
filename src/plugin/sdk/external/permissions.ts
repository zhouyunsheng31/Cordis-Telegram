/*
 * P2b external plugin capability model.
 *
 * Capabilities are `resource.operation:scope` triples. The catalog below is
 * closed: unknown capabilities are rejected and a fixed set of dangerous
 * capabilities is forbidden forever (never openable, even by a future grant).
 *
 * Default deny: a plugin starts with zero grants. The host grants only
 * capabilities that the manifest declared and the user approved; every RPC /
 * invocation re-checks the grant on the host side.
 */

import type {
  ExternalCapability,
  ExternalCapabilityDescriptor,
  ExternalKnownPermission,
  ExternalPermission,
  ExternalPermissionCheck
} from './types';

export const FORBIDDEN_CAPABILITIES: Readonly<Record<string, string>> = {
  'network.fetch': 'external plugins have no network access in v0',
  'network.*': 'external plugins have no network access in v0',
  'message.send': 'sending messages is never exposed to external plugins',
  'chat.history': 'reading chat history is never exposed to external plugins',
  'contacts.read': 'reading contacts is never exposed to external plugins',
  'account.session': 'Telegram session/account data is never exposed to external plugins',
  'session.read': 'Telegram session/account data is never exposed to external plugins',
  'account.read': 'Telegram session/account data is never exposed to external plugins',
  'dom.access': 'external plugins cannot touch the DOM',
  'service.inject': 'external plugins cannot inject or call Cordis services',
  'plugin.call': 'external plugins cannot call other plugins',
  'plugin.install': 'external plugins cannot install other plugins'
};

const FORBIDDEN_RESOURCES = new Set(['app', 'tg', 'account', 'session', 'network', 'dom', 'service', 'cordis', 'rootScope', 'managers']);

/**
 * Closed catalog: capability string -> description.
 * Keep in sync with ExternalKnownPermission in types.ts.
 */
export const EXTERNAL_CAPABILITY_CATALOG: Readonly<Record<ExternalKnownPermission, ExternalCapabilityDescriptor>> = {
  'commands.register': {
    resource: 'commands',
    operation: 'register',
    scope: 'plugin',
    label: 'Register commands',
    description: 'Register user-triggered commands handled in the sandbox.',
    risk: 'low',
    grantRequired: true
  },
  'ui.render:message': {
    resource: 'ui',
    operation: 'render',
    scope: 'message',
    label: 'Render declarative message cards',
    description: 'Return declarative UI schema for matched messages / command results.',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:toolbar': {
    resource: 'ui',
    operation: 'slot',
    scope: 'toolbar',
    label: 'Contribute composer toolbar buttons',
    description: 'Contribute declarative entries to the composer toolbar slots.',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:settings': {
    resource: 'ui',
    operation: 'slot',
    scope: 'settings',
    label: 'Contribute declarative settings entries',
    description: 'Contribute declarative entries to settings/sidebar slots (page, sidebar section, subtab rows, sections).',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:emoticons': {
    resource: 'ui',
    operation: 'slot',
    scope: 'emoticons',
    label: 'Contribute declarative emoticon picker tabs',
    description: 'Contribute declarative entries/tabs to the emoticons/stickers dropdown (emoticons.tabs).',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:topbar': {
    resource: 'ui',
    operation: 'slot',
    scope: 'topbar',
    label: 'Contribute declarative chat top bar tools',
    description: 'Contribute declarative action buttons to the chat top bar (chat.topbar.tools).',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:sidebar': {
    resource: 'ui',
    operation: 'slot',
    scope: 'sidebar',
    label: 'Contribute declarative sidebar menu entries',
    description: 'Contribute declarative entries to the left sidebar tools menu (sidebar.menu).',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:profile': {
    resource: 'ui',
    operation: 'slot',
    scope: 'profile',
    label: 'Contribute declarative profile actions',
    description: 'Contribute declarative actions to the right profile panel header (profile.actions).',
    risk: 'low',
    grantRequired: true
  },
  'ui.slot:popup': {
    resource: 'ui',
    operation: 'slot',
    scope: 'popup',
    label: 'Contribute declarative popup controls',
    description: 'Contribute a declarative control to the popup container close/back slot (popup.closeButton).',
    risk: 'low',
    grantRequired: true
  },
  'storage.private': {
    resource: 'storage',
    operation: 'private',
    scope: 'plugin',
    label: 'Private quota-limited storage',
    description: 'Read/write the plugin’s own KV namespace (bounded by host quota).',
    risk: 'low',
    grantRequired: true
  },
  'settings.read': {
    resource: 'settings',
    operation: 'read',
    scope: 'plugin',
    label: 'Read plugin settings',
    description: 'Read this plugin’s resolved configuration/settings as JSON.',
    risk: 'low',
    grantRequired: true
  },
  'events.subscribe:external': {
    resource: 'events',
    operation: 'subscribe',
    scope: 'external',
    label: 'Receive external events',
    description: 'Receive the small allowed external event set (declarative UI actions, settings changes, lifecycle).',
    risk: 'low',
    grantRequired: true,
    allowedEvents: ['action', 'settings.changed', 'lifecycle']
  },
  'message.read:matched': {
    resource: 'message',
    operation: 'read',
    scope: 'matched',
    label: 'Read matched message text',
    description: 'Receive the minimal text snapshot of a message matched by the host’s declarative renderer rule.',
    risk: 'medium',
    grantRequired: true
  },
  'message.read:selected': {
    resource: 'message',
    operation: 'read',
    scope: 'selected',
    label: 'Read selected text snapshot',
    description: 'Receive a clip of the text the user explicitly selected and passed to a plugin command.',
    risk: 'medium',
    grantRequired: true
  }
};

export const KNOWN_EXTERNAL_PERMISSIONS = Object.keys(EXTERNAL_CAPABILITY_CATALOG) as ExternalKnownPermission[];

export const EXTERNAL_ALLOWED_EVENTS: readonly string[] = ['action', 'settings.changed', 'lifecycle'];

export function isForbiddenPermission(permission: string): boolean {
  if(FORBIDDEN_CAPABILITIES[permission]) return true;
  const parsed = parseCapability(permission);
  if(parsed && FORBIDDEN_RESOURCES.has(parsed.resource)) return true;
  if(permission.startsWith('network.') || permission === 'network') return true;
  return false;
}

/** Parse `resource.operation:scope`; returns null for malformed names. */
export function parseCapability(permission: string): ExternalCapability | null {
  if(typeof permission !== 'string') return null;
  const value = permission.trim();
  if(!value || value.length > 96) return null;
  const dot = value.indexOf('.');
  if(dot <= 0) return null;
  const resource = value.slice(0, dot);
  const rest = value.slice(dot + 1);
  const colon = rest.indexOf(':');
  const operation = colon >= 0 ? rest.slice(0, colon) : rest;
  const scope = colon >= 0 ? rest.slice(colon + 1) : '*';
  const tokenRe = /^[a-z][a-z0-9_-]*$/i;
  if(!tokenRe.test(resource) || !tokenRe.test(operation)) return null;
  if(scope !== '*' && !tokenRe.test(scope)) return null;
  return {resource, operation, scope};
}

export function formatCapability(capability: ExternalCapability): string {
  return `${capability.resource}.${capability.operation}:${capability.scope}`;
}

export function capabilityOf(permission: string): ExternalCapability | null {
  const descriptor = (EXTERNAL_CAPABILITY_CATALOG as Record<string, ExternalCapabilityDescriptor>)[permission];
  if(descriptor) return {resource: descriptor.resource, operation: descriptor.operation, scope: descriptor.scope};
  return parseCapability(permission);
}

export function isKnownPermission(permission: string): permission is ExternalKnownPermission {
  return Object.prototype.hasOwnProperty.call(EXTERNAL_CAPABILITY_CATALOG, permission);
}

export function isKnownExternalPermission(permission: string): boolean {
  return isKnownPermission(permission);
}

/**
 * Validate a capability request / grant / manifest entry.
 * Unknown and forbidden capabilities fail closed with distinct codes.
 */
export function checkPermissionName(permission: ExternalPermission): ExternalPermissionCheck {
  if(typeof permission !== 'string' || !permission.trim()) {
    return {allowed: false, permission: String(permission), code: 'E_PERMISSION_UNKNOWN', reason: 'empty permission'};
  }
  if(isForbiddenPermission(permission)) {
    return {
      allowed: false,
      permission,
      code: 'E_PERMISSION_FORBIDDEN',
      reason: FORBIDDEN_CAPABILITIES[permission] ?? `capability "${permission}" is reserved and never exposed to external plugins`
    };
  }
  if(!isKnownPermission(permission)) {
    return {
      allowed: false,
      permission,
      code: 'E_PERMISSION_UNKNOWN',
      reason: `unknown external capability "${permission}" (known: ${KNOWN_EXTERNAL_PERMISSIONS.join(', ')})`
    };
  }
  return {allowed: true, permission, capability: capabilityOf(permission)};
}

export type CapabilityGrantSet = {
  readonly granted: ReadonlySet<string>;
  readonly declared: ReadonlySet<string>;
};

export function createGrantSet(granted: Iterable<string> = [], declared: Iterable<string> = []): CapabilityGrantSet {
  return {granted: new Set(granted), declared: new Set(declared)};
}

/**
 * Check whether a granted capability set satisfies a required capability.
 * Exact triple match (resource + operation + scope); no implicit hierarchy.
 */
export function checkCapabilityGrant(
  grantSet: CapabilityGrantSet,
  required: ExternalPermission
): ExternalPermissionCheck {
  const nameCheck = checkPermissionName(required);
  if(!nameCheck.allowed) return nameCheck;
  if(!grantSet.declared.has(required)) {
    return {
      allowed: false,
      permission: required,
      capability: nameCheck.capability,
      code: 'E_PERMISSION_DENIED',
      reason: `capability "${required}" was not declared by the plugin manifest`
    };
  }
  if(!grantSet.granted.has(required)) {
    return {
      allowed: false,
      permission: required,
      capability: nameCheck.capability,
      code: 'E_PERMISSION_DENIED',
      reason: `capability "${required}" is not granted (resource=${nameCheck.capability?.resource}, operation=${nameCheck.capability?.operation}, scope=${nameCheck.capability?.scope})`
    };
  }
  return {allowed: true, permission: required, capability: nameCheck.capability};
}

/** Validate a grant request against declared capabilities. Throws style: returns check result. */
export function validateGrantRequest(
  declared: ReadonlySet<string>,
  requested: readonly ExternalPermission[]
): ExternalPermissionCheck | null {
  for(const permission of requested ?? []) {
    const nameCheck = checkPermissionName(permission);
    if(!nameCheck.allowed) return nameCheck;
    if(!declared.has(permission)) {
      return {
        allowed: false,
        permission: String(permission),
        capability: nameCheck.capability,
        code: 'E_PERMISSION_NOT_DECLARED',
        reason: `capability "${permission}" is not declared in manifest permissions/optionalPermissions`
      };
    }
  }
  return null;
}

/** Slots that resolve one winning contribution per key (manifest must provide `key`). */
export const KEYED_EXTERNAL_UI_SLOTS: readonly string[] = [
  'composer.toolbar',
  'settings.page',
  'sidebar.section',
  'settings.subtab',
  'settings.section',
  'emoticons.tabs',
  'chat.topbar.tools',
  'sidebar.menu',
  'profile.actions'
];

export function isKeyedExternalUISlot(slot: string): boolean {
  return KEYED_EXTERNAL_UI_SLOTS.includes(slot);
}

/**
 * Slot -> required declarative UI capability. Unknown/unmapped slots are rejected.
 * P3b's panel slots are opened per surface with narrow low-risk capabilities;
 * external plugins can only contribute declarative schema/data (never host
 * components / native callbacks) to these slots.
 */
const LEGACY_EXTERNAL_BUBBLE_SLOTS = new Set([
  'bubble.time',
  'bubble.edited',
  'bubble.views',
  'bubble.status',
  'bubble.replies',
  'bubble.parts',
  'bubble.after'
]);

export function requiredPermissionForUISlot(slot: string): ExternalKnownPermission | null {
  if(slot === 'composer.toolbar' || slot === 'composer.toolbar.extra') return 'ui.slot:toolbar';
  if(slot === 'settings.page' || slot === 'sidebar.section' || slot === 'sidebar.section.extra' ||
    slot === 'settings.subtab' || slot === 'settings.section') return 'ui.slot:settings';
  if(slot === 'emoticons.tabs') return 'ui.slot:emoticons';
  if(slot === 'chat.topbar.tools') return 'ui.slot:topbar';
  if(slot === 'sidebar.menu') return 'ui.slot:sidebar';
  if(slot === 'profile.actions') return 'ui.slot:profile';
  if(slot === 'popup.closeButton') return 'ui.slot:popup';
  // Legacy P2a bubble metadata slots keep the original render capability. New
  // P5.1+ slots (including the P5.2 bubble.* parts) are NOT opened to external
  // packages and stay default-deny (null).
  if(LEGACY_EXTERNAL_BUBBLE_SLOTS.has(slot) || slot === 'theme.tokens') return 'ui.render:message';
  return null;
}

/** Required capabilities for a host broker method; null = unknown/forbidden method. */
export function requiredPermissionsForHostMethod(method: string): ExternalKnownPermission[] | null {
  switch(method) {
    case 'storage.get':
    case 'storage.set':
    case 'storage.delete':
      return ['storage.private'];
    case 'settings.get':
      return ['settings.read'];
    default:
      return null;
  }
}
