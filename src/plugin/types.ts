/*
 * tweb plugin kernel — shared types.
 *
 * The kernel is built on Cordis 4 (MIT). A plugin is a Cordis component with a
 * declarative manifest; it can provide services, inject services, listen to
 * events, register reversible effects and add message renderers.
 */

import type {Component} from 'cordis';
import type {PluginContributes} from './ui/types';
import type {ExternalRuntimeOptions} from './sdk/external/types';

export type PluginConfig = Record<string, any>;

/**
 * Service / plugin visibility tiers.
 *
 * - `internal`: kernel and built-in core (legacy rootScope/managers bridge).
 * - `trusted`: built-in domain services and reviewed extensions.
 * - `external`: third-party / sandboxed plugins and narrow external APIs.
 *
 * A plugin at tier P may access a service at tier S iff rank(S) >= rank(P):
 * internal plugins see everything, trusted plugins see trusted+external,
 * external plugins only see external services.
 */
export type ServiceVisibility = 'internal' | 'trusted' | 'external';

export type PluginManifest = {
  /** Unique id, e.g. "markdown", "latex", "a2ui", "app-bridge". */
  id: string;
  /** Human-readable name shown in the debug API. */
  name: string;
  version?: string;
  description?: string;
  /** Services this plugin needs before it is applied (Cordis inject). */
  inject?: string[] | Record<string, any>;
  /** Load order hint (lower loads first); renderer priority is separate. */
  order?: number;
  tags?: string[];
  /** Optional default config, merged under the user's config tree entry. */
  defaultConfig?: PluginConfig;
  /** Built-in only: this plugin cannot be disabled by the config tree. */
  required?: boolean;
  /**
   * Declared visibility requirement / trust tier of the plugin.
   * Optional for backwards compatibility: when omitted it defaults to
   * `trusted` (legacy third-party/test plugins). The host never lets a
   * manifest self-upgrade beyond the grant passed at registration.
   */
  visibility?: ServiceVisibility;
  /** Host API semver range this plugin is built against (e.g. `^1.0.0`). */
  apiVersion?: string;
  /** Explicit plugin-id dependencies with semver ranges (`{"svc.storage": "^1.0.0"}`). */
  dependencies?: Record<string, string>;
  /** Service tokens this plugin provides (used for dependency graph/order). */
  provides?: string[];
  /** Declarative contributions to UI slots (P2a). External plugins: schema/data only. */
  contributes?: PluginContributes;
};

export type BuiltinPlugin = {
  manifest: PluginManifest;
  /** Cordis component: function, class or `{apply(ctx, config)}`. */
  component: Component;
  defaultConfig?: PluginConfig;
};

export type PluginConfigEntry = {
  id: string;
  enabled?: boolean;
  disabled?: boolean;
  config?: PluginConfig;
};

export type PluginStateName =
  | 'disabled'
  | 'pending'
  | 'loading'
  | 'active'
  | 'failed'
  | 'disposed'
  | 'unloading'
  | 'updating';

export type PluginInfo = {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  state: PluginStateName;
  stateCode: number;
  error?: string;
  /** Services a pending plugin is still waiting for. */
  missing?: string[];
  inject: string[];
  order: number;
  tags: string[];
  required: boolean;
  /** Effective visibility (stricter of declared requirement and host grant). */
  visibility: ServiceVisibility;
  declaredVisibility: ServiceVisibility;
  grantedVisibility: ServiceVisibility;
  /** Why a disabled plugin is disabled (config layer / safe mode / policy). */
  disabledReason?: string;
  loadCount: number;
  loadedAt?: number;
  config: PluginConfig;
};

export type PluginLogEntry = {
  at: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  pluginId?: string;
  message: string;
  data?: any;
};

/* ----------------------------------------------------------------------------
 * Message rendering extension point
 * ------------------------------------------------------------------------- */

export type MessageRenderActions = {
  /** Send text back to the chat the rendered message belongs to (best effort). */
  sendText: (text: string, meta?: Record<string, any>) => Promise<boolean> | boolean;
  /** Emit a host-level action event (for other plugins / automation). */
  emit?: (event: string, payload?: any) => void;
};

export type MessageRenderContext = {
  /** Plain text of the message. */
  text: string;
  /** Raw tweb message object, when rendered inside a real chat. */
  message?: any;
  peerId?: any;
  mid?: number;
  messageId?: string;
  /** Read-only Telegram message entities (`[Entities]`). */
  readonly entities?: readonly any[];
  /** Message media object (photo/document/webpage/poll/dice/geo/...). */
  readonly media?: any;
  /** Lightweight attachment descriptors derived from the message media. */
  readonly attachments?: readonly any[];
  /** Peer descriptor: `{id, type}` derived from message.peerId. */
  readonly peer?: {readonly id?: any, readonly type?: string};
  /** Rich message payload when present (`message.rich_message`). */
  readonly richMessage?: any;
  /** Chat type passed by the host when known. */
  readonly chatType?: string;
  /** Whether the message is outgoing. */
  readonly isOut?: boolean;
  /** Same as isOut, explicit sender-is-me flag for content gating. */
  readonly fromMe?: boolean;
  /** Derived from message.fwd_from / fwdFromId / forwarded. */
  readonly forwarded?: boolean;
  /** Sender peer id when known (message.fromId). */
  readonly fromId?: any;
  /** Forward source peer id when known (message.fwdFromId). */
  readonly fwdFromId?: any;
  /** Via-bot peer id when known (message.viaBotId). */
  readonly viaBotId?: any;
  /** Message date (unix seconds). */
  readonly date?: number;
  /** Channel post views when present. */
  readonly views?: number;
  actions?: MessageRenderActions;
};

export type NormalizedRenderOutput = {
  node?: Node;
  dispose?: () => void;
  /** In-place update for the same rendered message (stable mount). */
  update?: (ctx: MessageRenderContext) => boolean | void;
};

export type MessageRenderOutput =
  | Node
  | string
  | {
      node?: Node | string;
      element?: Node | string;
      dispose?: () => void;
      cleanup?: () => void;
      /** In-place update for the same rendered message (stable mount). */
      update?: (ctx: MessageRenderContext) => boolean | void;
    }
  | null
  | undefined;

export type MessageRendererOutput = MessageRenderOutput | Promise<MessageRenderOutput>;

export type MessageRenderer = {
  /** Unique within the registry. */
  id: string;
  title?: string;
  /** Owning plugin id, for the debug API. */
  pluginId?: string;
  /** Higher wins; ties keep registration order. Default 0. */
  priority?: number;
  /** Return truthy if this renderer handles the message. Default: always. */
  match?: (ctx: MessageRenderContext) => boolean | number | null | undefined;
  /**
   * Build the rendered content. Return a DOM Node, a string, or
   * `{node, dispose}`. Return `undefined`/`null` to decline and let the next
   * renderer (or tweb's built-in text renderer) handle the message.
   */
  render: (ctx: MessageRenderContext) => MessageRendererOutput;
};

export type MessageRenderSelection = {
  renderer: MessageRenderer;
};

export type MessageRenderResult = {
  rendererId: string;
  output: MessageRendererOutput;
};

export interface MessageRendererRegistryLike {
  register(renderer: MessageRenderer): () => void;
  unregister(id: string): boolean;
  list(): MessageRenderer[];
  select(ctx: MessageRenderContext): MessageRenderer | undefined;
  render(ctx: MessageRenderContext): MessageRenderResult | undefined;
  subscribe(listener: () => void): () => void;
}

/* ----------------------------------------------------------------------------
 * App service bridge
 * ------------------------------------------------------------------------- */

export type AppServiceName =
  | 'app.rootScope'
  | 'app.managers'
  | 'app.messages'
  | 'app.chats'
  | 'app.users'
  | 'app.peers'
  | 'app.files'
  | 'app.storage'
  | 'app.network'
  | 'app.settings'
  | 'app.state'
  | 'app.events'
  | 'app.lang'
  | 'app.stickers'
  | 'app.notifications'
  | 'app.calls'
  | 'app.stories'
  | 'app.theme'
  | 'app.account'
  | 'app.drafts'
  | 'tg.rootScope'
  | 'tg.managers'
  | 'tg.events'
  | 'tg.lang';

export type GetRootScope = () => any;

export type PluginHostOptions = {
  /** Session overlay config rows (compatibility alias for `sessionOverlay`). */
  config?: PluginConfigEntry[];
  /** Resolve tweb's rootScope lazily (the app's singleton). */
  getRootScope?: GetRootScope;
  /** Disable console output (tests). */
  silent?: boolean;
  /** Initial runtime config (used by boot). */
  force?: boolean;
  /** Config profile name (standard/minimal/vanilla/experimental/web) and log label. */
  profile?: string;
  /** Named bundles applied after the profile layer. */
  bundles?: string[];
  /** Optional remote config layer (cannot grant visibility/permissions). */
  remoteConfig?: PluginConfigEntry[] | Record<string, any>;
  /** Explicit local patch layer; defaults to localStorage when included. */
  localPatch?: PluginConfigEntry[] | Record<string, any>;
  /** Explicit session overlay layer (merged after local patch). */
  sessionOverlay?: PluginConfigEntry[] | Record<string, any>;
  /** Build default rows; defaults to DEFAULT_PLUGIN_CONFIG. */
  buildDefaults?: PluginConfigEntry[] | Record<string, any>;
  /** Force emergency safe mode (disables all non-required plugins). */
  safeMode?: boolean;
  /** URL search string to interpret (defaults to current location.search). */
  search?: string;
  /** Storage implementation used for local patch (defaults to localStorage). */
  storage?: Storage;
  includeStorage?: boolean;
  includeWindow?: boolean;
  /** Per-host service visibility overrides (token -> tier). */
  serviceVisibility?: Record<string, ServiceVisibility>;
  /** Per-host event visibility overrides (event name -> tier). */
  eventVisibility?: Record<string, ServiceVisibility>;
  /** Grant tier for plugins registered without an explicit grant (default internal). */
  defaultPluginVisibility?: ServiceVisibility;
  /** Host plugin API version used for manifest apiVersion checks. */
  hostVersion?: string;
  /** P2b external plugin runtime (sandbox limits, engine mode, verification hook). */
  externalRuntime?: ExternalRuntimeOptions;
  /** Optional local external packages installed after the built-in boot loop. */
  externalPlugins?: Array<{
    package: any;
    grantedPermissions?: string[];
    origin?: any;
  }>;
};
