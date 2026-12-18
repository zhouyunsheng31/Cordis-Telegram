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
  }
}
