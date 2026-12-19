/*
 * Typed Cordis events exposed by the tweb plugin kernel.
 *
 * Listeners use the regular Cordis API:
 *   ctx.on('tweb/plugin-loaded', (info) => { ... })
 *   ctx.emit(...), ctx.bail(...), await ctx.serial(...), ctx.waterfall(...)
 */

import type {PluginInfo} from './types';

export type A2UIActionPayload = {
  surfaceId: string;
  catalogId?: string | null;
  name: string;
  context: Record<string, any>;
  origin?: string;
  messageId?: string;
};

export type PluginMessageActionPayload = {
  text: string;
  peerId?: any;
  message?: any;
  meta?: Record<string, any>;
};

export type LiveBeforeSendPayload = {
  text: string;
  peerId?: any;
  message?: any;
  meta?: Record<string, any>;
};

export type LiveRenderMessagePayload = {
  text: string;
  rendererId?: string;
  peerId?: any;
  messageId?: string;
  message?: any;
};

export type LivePermissionCheckPayload = {
  pluginId?: string;
  action: string;
  resource?: string;
  allowed?: boolean;
};

export type CapabilityEventPayload = {
  capability: string;
  pluginId?: string;
  args?: any[];
  result?: any;
};

declare module 'cordis' {
  interface Events {
    /** A plugin fiber finished loading (state active). */
    'tweb/plugin-loaded': (info: PluginInfo) => void;
    /** A plugin fiber was dismissed on unload. */
    'tweb/plugin-unloaded': (id: string) => void;
    /** A plugin failed to load or run. */
    'tweb/plugin-error': (payload: {id: string; error: unknown}) => void;
    /** An A2UI component issued an action (button click, programmatic trigger). */
    'tweb/a2ui-action': (payload: A2UIActionPayload) => void;
    /** A plugin asked to send a text back to a chat. */
    'tweb/message-action': (payload: PluginMessageActionPayload) => void;

    /** A declarative UI contribution dispatched an action (P2a). */
    'session/ui-action': (payload: {
      slot: string;
      contributionId: string;
      pluginId?: string;
      action: string;
      payload?: any;
    }) => void;

    /* ---- P1.5 canonical event domains (see domains.ts) ---- */

    // session/*: persistent facts, visible to all tiers.
    'session/plugin-loaded': (info: PluginInfo) => void;
    'session/plugin-unloaded': (id: string) => void;
    'session/plugin-error': (payload: {id: string; error: unknown}) => void;
    'session/a2ui-action': (payload: A2UIActionPayload) => void;

    // live/*: real-time interception/policy, trusted+ tiers.
    'live/message-action': (payload: PluginMessageActionPayload) => void;
    'live/before-send': (
      payload: LiveBeforeSendPayload,
      next: () => LiveBeforeSendPayload
    ) => LiveBeforeSendPayload | null | undefined;
    'live/render-message': (
      payload: LiveRenderMessagePayload,
      next: () => LiveRenderMessagePayload
    ) => LiveRenderMessagePayload | null | undefined;
    'live/permission-check': (payload: LivePermissionCheckPayload) => boolean | undefined | void;

    // cap/*: capability invocations, internal only (use guarded broker in P4).
    'cap/service-call': (payload: CapabilityEventPayload) => any;
    'cap/storage': (payload: CapabilityEventPayload) => any;
    'cap/network': (payload: CapabilityEventPayload) => any;
  }
}
