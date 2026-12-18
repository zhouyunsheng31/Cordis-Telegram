/*
 * tweb plugin kernel — shared types.
 *
 * The kernel is built on Cordis 4 (MIT). A plugin is a Cordis component with a
 * declarative manifest; it can provide services, inject services, listen to
 * events, register reversible effects and add message renderers.
 */

import type {Component} from 'cordis';

export type PluginConfig = Record<string, any>;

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
  /** Plain text of the message (Telegram entities are not included). */
  text: string;
  /** Raw tweb message object, when rendered inside a real chat. */
  message?: any;
  peerId?: any;
  mid?: number;
  messageId?: string;
  actions?: MessageRenderActions;
};

export type NormalizedRenderOutput = {
  node?: Node;
  dispose?: () => void;
};

export type MessageRenderOutput =
  | Node
  | string
  | {
      node?: Node | string;
      element?: Node | string;
      dispose?: () => void;
      cleanup?: () => void;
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
  /** Config tree rows. Defaults to the built-in config in config.ts. */
  config?: PluginConfigEntry[];
  /** Resolve tweb's rootScope lazily (the app's singleton). */
  getRootScope?: GetRootScope;
  /** Disable console output (tests). */
  silent?: boolean;
  /** Initial runtime config (used by boot). */
  force?: boolean;
  /** Extra environment label for logs. */
  profile?: string;
};
