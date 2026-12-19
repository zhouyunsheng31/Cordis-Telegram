/*
 * P2b external plugin SDK (v0 / experimental) — shared types.
 *
 * External plugins are untrusted third-party plugins that run inside a
 * QuickJS-in-Worker sandbox. They never run in the host JS realm: the host
 * owns DOM, Telegram session/account state, network and all privileged
 * services. An external plugin only communicates through:
 *   - the declarative UI schema reused from P2a (no components/HTML/CSS/DOM/JS
 *     callbacks travel across the boundary),
 *   - a small JSON-only RPC handled by the Capability Broker, checked on every
 *     call against an explicit grant (resource + operation + scope),
 *   - a JSON manifest with declarative contributions.
 *
 * This v0 surface is intentionally small and marked experimental. Anything
 * not declared here (Cordis services, app/tg, session/account data,
 * network, message sending, chat history, plugin-to-plugin calls) is not
 * exposed to external plugins and cannot be granted.
 */

import type {UISlotManifestContribution} from '../../ui/types';
import type {ExternalPluginPersistence} from '../../runtime/external/persistence';
import type {ExternalStaticIndexOptions} from '../../ecosystem/pluginIndexManager';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = {[key: string]: JsonValue};

export const EXTERNAL_PLUGIN_SCHEMA_VERSION = 1;
export const EXTERNAL_PLUGIN_RUNTIME = 'quickjs';
export const EXTERNAL_SDK_VERSION = '0.1.0';

/* ----------------------------------------------------------------------------
 * Permissions / capabilities
 * ------------------------------------------------------------------------- */

/**
 * Known capability strings, formatted as `resource.operation:scope`.
 *
 * - `commands.register`             — register user-triggered commands
 * - `ui.render:message`             — return declarative renderer schemas
 * - `ui.slot:toolbar`               — declarative composer toolbar contributions
 * - `ui.slot:settings`              — declarative settings/sidebar contributions
 * - `ui.slot:emoticons`             — declarative emoticons/stickers dropdown tabs
 * - `ui.slot:topbar`                — declarative chat top bar action buttons
 * - `ui.slot:sidebar`               — declarative left sidebar tools menu entries
 * - `ui.slot:profile`               — declarative profile panel header actions
 * - `ui.slot:popup`                 — declarative popup close/back button
 * - `storage.private`               — the plugin's own quota-limited KV store
 * - `settings.read`                 — read the plugin's resolved config/settings
 * - `events.subscribe:external`     — receive the small allowed external event set
 * - `message.read:matched`          — receive the minimal matched-message DTO
 * - `message.read:selected`         — receive the minimal selected-text snapshot
 *
 * `network.fetch`, `message.send`, `chat.history`, `contacts.read`,
 * `account.session`, `dom.access`, `service.inject` and plugin-to-plugin calls
 * are explicitly forbidden and rejected at manifest validation.
 */
export type ExternalKnownPermission =
  | 'commands.register'
  | 'ui.render:message'
  | 'ui.slot:toolbar'
  | 'ui.slot:settings'
  | 'ui.slot:emoticons'
  | 'ui.slot:topbar'
  | 'ui.slot:sidebar'
  | 'ui.slot:profile'
  | 'ui.slot:popup'
  | 'storage.private'
  | 'settings.read'
  | 'events.subscribe:external'
  | 'message.read:matched'
  | 'message.read:selected';

/** Kept as a string alias so future permission scopes can be added without breaking v0 types. */
export type ExternalPermission = ExternalKnownPermission | (string & {});

export type ExternalCapability = {
  resource: string;
  operation: string;
  scope: string;
};

export type ExternalCapabilityDescriptor = {
  resource: string;
  operation: string;
  scope: string;
  label: string;
  description: string;
  risk: 'low' | 'medium' | 'high';
  /** Explicit user grant required before the capability can be used. */
  grantRequired: boolean;
  /** Allowed event names when this is the external events capability. */
  allowedEvents?: readonly string[];
};

export type ExternalPermissionCheck = {
  allowed: boolean;
  permission: string;
  capability?: ExternalCapability;
  reason?: string;
  code?: 'E_PERMISSION_DENIED' | 'E_PERMISSION_UNKNOWN' | 'E_PERMISSION_FORBIDDEN' | 'E_PERMISSION_NOT_DECLARED';
};

/* ----------------------------------------------------------------------------
 * Manifest
 * ------------------------------------------------------------------------- */

export type ExternalRendererMatchRule = {
  textPrefix?: string;
  textIncludes?: string;
  regex?: string;
  regexFlags?: string;
};

export type ExternalCommandContribution = {
  id: string;
  title: string;
  description?: string;
  /**
   * `selection` commands receive a clip of the user's selected text snapshot
   * (`{selectionText}`). They never receive chat history or peer/account data.
   */
  input?: 'none' | 'selection';
};

export type ExternalRendererContribution = {
  id: string;
  title?: string;
  priority?: number;
  /** Host-executed match rule; the plugin never receives unmatched text. */
  match: ExternalRendererMatchRule;
};

export type ExternalSettingsField = {
  key: string;
  title?: string;
  type: 'text' | 'number' | 'boolean' | 'select';
  description?: string;
  default?: JsonValue;
  options?: string[];
};

export type ExternalSettingsContribution = {
  title?: string;
  description?: string;
  fields?: ExternalSettingsField[];
};

export type ExternalPluginContributes = {
  /** P2a declarative UI slot contributions (schema/data only, no callbacks). */
  ui?: UISlotManifestContribution[];
  commands?: ExternalCommandContribution[];
  renderers?: ExternalRendererContribution[];
  settings?: ExternalSettingsContribution;
};

export type ExternalPluginManifest = {
  schemaVersion: 1;
  /** Globally unique, reverse-domain style recommended (e.g. org.example.math). */
  id: string;
  name: string;
  version: string;
  /** Host plugin API semver range (e.g. `^1.0.0`). SDK v0 is experimental. */
  apiVersion: string;
  /** Only `quickjs` is accepted; `native` or any other runtime is rejected. */
  runtime: 'quickjs';
  /** Relative entry path inside the local package (e.g. `dist/main.js`). */
  entry: string;
  description?: string;
  author?: string;
  license?: string;
  homepage?: string;
  /** Optional publisher metadata; never trust on its own (host keeps install record). */
  publisherKeyId?: string;
  contributes?: ExternalPluginContributes;
  /** Required capabilities: every one must be explicitly granted by the host. */
  permissions?: ExternalPermission[];
  /** Optional capabilities the plugin may ask for later; still requires a grant. */
  optionalPermissions?: ExternalPermission[];
  /** Default settings merged under the host config row. */
  defaultConfig?: JsonObject;
  /** Declarative metadata for a settings UI (no executable code). */
  configSchema?: JsonObject;
};

/**
 * Local plugin package handed to the host for installation.
 *
 * P4a ships local package install only. `origin`, `integrity`, `signature`
 * and `verifyPackage` are extension points for a later static signed index
 * (P4b); they are never trusted by themselves and are recorded in the host's
 * installation record.
 */
export type ExternalPackageOrigin =
  | {kind: 'local'; label?: string}
  | {kind: 'static-index'; url?: string; indexEntryId?: string}
  | {kind: 'builtin'};

export type ExternalPluginSignature = {
  algorithm: 'ed25519';
  publisherKeyId?: string;
  value: string;
};

export type ExternalPluginPackage = {
  manifest: ExternalPluginManifest;
  /** Entry module source (contents of `dist/main.js`). Plain script, SDK on `tweb`. */
  source: string;
  origin?: ExternalPackageOrigin;
  /** Optional expected integrity for future index verification. */
  integrity?: {sha256?: string};
  /** Optional detached signature for future P4b verification. */
  signature?: ExternalPluginSignature;
};

export type ExternalInstallVerification = {
  status: 'unverified' | 'verified' | 'rejected';
  verifier?: string;
  reason?: string;
};

export type ExternalPluginInstallRecord = {
  pluginId: string;
  version: string;
  installedAt: number;
  packageHash?: string;
  /** SHA-256 of the exact static-index package bytes (when installed from an index). */
  packageSha256?: string;
  origin: ExternalPackageOrigin;
  verification: ExternalInstallVerification;
  declaredPermissions: string[];
  optionalPermissions: string[];
  grantedPermissions: string[];
};

/* ----------------------------------------------------------------------------
 * DTOs crossing the sandbox boundary (minimal on purpose)
 * ------------------------------------------------------------------------- */

/** DTO passed to an external renderer handler. Only the matched message text. */
export type ExternalMessageDTO = {
  text: string;
  truncated: boolean;
};

/** DTO passed to `selection` commands. Only the selected text snapshot clip. */
export type ExternalSelectionDTO = {
  selectionText: string;
  truncated: boolean;
};

/** Small, fixed set of external events; `action` is the declarative UI action event. */
export type ExternalEventName = 'action' | 'settings.changed' | 'lifecycle';

export type ExternalActionEvent = {
  action: string;
  payload?: JsonValue;
  slot?: string;
  contributionId?: string;
  pluginId?: string;
  rendererId?: string;
  commandId?: string;
};

export type ExternalEventPayload =
  | ExternalActionEvent
  | {event: 'settings.changed'; settings: JsonObject}
  | {event: 'lifecycle'; state: string};

/* ----------------------------------------------------------------------------
 * Runtime result and error types
 * ------------------------------------------------------------------------- */

export type ExternalErrorCode =
  | 'E_MANIFEST_INVALID'
  | 'E_MANIFEST_TRUST_FIELD'
  | 'E_API_VERSION_UNSUPPORTED'
  | 'E_RUNTIME_UNSUPPORTED'
  | 'E_DUPLICATE_PLUGIN'
  | 'E_INVALID_SCHEMA'
  | 'E_PERMISSION_DENIED'
  | 'E_PERMISSION_UNKNOWN'
  | 'E_PERMISSION_FORBIDDEN'
  | 'E_PERMISSION_NOT_DECLARED'
  | 'E_QUOTA_EXCEEDED'
  | 'E_MESSAGE_TOO_LARGE'
  | 'E_TIMEOUT'
  | 'E_MEMORY_LIMIT'
  | 'E_ENGINE_CRASHED'
  | 'E_ENGINE_DESTROYED'
  | 'E_PLUGIN_DISABLED'
  | 'E_PLUGIN_ERROR'
  | 'E_PLUGIN_LOAD'
  | 'E_UNKNOWN_COMMAND'
  | 'E_UNKNOWN_RENDERER'
  | 'E_UNKNOWN_METHOD'
  | 'E_VERIFICATION_FAILED'
  | 'E_INDEX_INVALID'
  | 'E_INDEX_ROLLBACK'
  | 'E_VERSION_DOWNGRADE'
  | 'E_VERSION_CONFLICT'
  | 'E_PLUGIN_REVOKED'
  | 'E_PACKAGE_NOT_FOUND'
  | 'E_NO_ROLLBACK'
  | 'E_CANCELLED'
  | 'E_INVALID_PARAM'
  | 'E_UNKNOWN_PLUGIN'
  | (string & {});

export type ExternalErrorInfo = {
  code: ExternalErrorCode;
  message: string;
  name?: string;
  details?: Record<string, any>;
};

export type ExternalResult<T = any> =
  | {ok: true; value: T}
  | {ok: false; error: ExternalErrorInfo};

export type ExternalCommandResult = {
  ok: boolean;
  schema?: any;
  node?: Node | null;
  value?: any;
  error?: ExternalErrorInfo;
};

export type ExternalRuntimeLimits = {
  /** Total Wasm memory cap for one plugin instance (QuickJS fork enforces via wasm memory maximum). */
  memoryLimitBytes: number;
  maxStackBytes: number;
  /** Default per-invocation time limit (command/renderer/event). */
  invocationTimeoutMs: number;
  commandTimeoutMs: number;
  rendererTimeoutMs: number;
  eventTimeoutMs: number;
  /** Engine/plugin initialization time limit. */
  initTimeoutMs: number;
  /** Max bytes for JSON messages crossing the sandbox boundary. */
  maxMessageBytes: number;
  /** Max plugin source length. */
  maxSourceBytes: number;
  /** Clip limits for minimal DTOs. */
  maxMessageChars: number;
  maxSelectionChars: number;
  /** Worker transport hard-kill grace after the QuickJS deadline. */
  workerKillGraceMs: number;
};

export type ExternalKVQuota = {
  maxEntries: number;
  maxKeyBytes: number;
  maxValueBytes: number;
  maxTotalBytes: number;
};

export type ExternalEngineMode = 'auto' | 'worker' | 'inline';

export type ExternalRuntimeOptions = {
  limits?: Partial<ExternalRuntimeLimits>;
  kvQuota?: Partial<ExternalKVQuota>;
  engineMode?: ExternalEngineMode;
  /**
   * Persistence backend for installed packages + private KV (P4b). `false` or
   * omitted keeps persistence off; browser boot passes an IndexedDB/localStorage
   * auto backend.
   */
  persistence?: ExternalPluginPersistence | false;
  /** Static signed index configuration (P4b; local JSON or static URL). */
  staticIndex?: ExternalStaticIndexOptions;
  /** Host hook for P4b static signed index verification; default marks local packages unverified. */
  verifyPackage?: (pkg: ExternalPluginPackage, context: {
    packageHash?: string;
    manifest: ExternalPluginManifest;
  }) => Promise<{ok: boolean; verifier?: string; reason?: string; status?: ExternalInstallVerification['status']}> | {ok: boolean; verifier?: string; reason?: string; status?: ExternalInstallVerification['status']};
  /** Custom Worker factory (tests / embeddings). */
  workerFactory?: (url: URL) => Worker;
};

export type ExternalInstallRecord = ExternalPluginInstallRecord;

export type ExternalInstallOptions = {
  /** Explicitly granted permissions. Defaults to [] (deny by default). */
  grantedPermissions?: ExternalPermission[];
  origin?: ExternalPackageOrigin;
  /** Host-trusted verification outcome (used by the static index manager after it verified bytes). */
  verification?: ExternalInstallVerification;
  /** Host-trusted SHA-256 of exact package bytes (static index installs). */
  packageSha256?: string;
  /** Preserve install time across restarts (persistence restore). */
  installedAt?: number;
  /** Internal: skip writing this install/change to the persistence store. */
  skipPersist?: boolean;
};
