/*
 * Narrow interface of the plugin host needed by runtime/UI code. Kept separate
 * from host.ts so importing runtime does not pull Cordis into hot modules.
 */

import type {
  MessageRenderActions,
  MessageRenderer,
  MessageRendererRegistryLike,
  PluginConfigEntry,
  PluginConfig,
  PluginInfo
} from './types';

export interface PluginHostLike {
  readonly id: string;
  list(): PluginInfo[];
  enable(id: string): Promise<boolean>;
  disable(id: string): Promise<boolean>;
  reload(id: string): Promise<boolean>;
  toggle(id: string): Promise<boolean>;
  setPluginConfig(id: string, config: PluginConfig): Promise<boolean>;
  getService<T = any>(name: string): T | undefined;
  /** Guarded narrow API (P1.5); optional for lightweight fakes. */
  getPluginApi?(pluginId: string): any;
  /** P2b external plugin runtime; optional for lightweight fakes. */
  getExternalRuntime?(): any;
  getMessageRenderers(): MessageRendererRegistryLike | undefined;
  listRenderers(): MessageRenderer[];
  getConfig(): PluginConfigEntry[];
  getLogs(): any[];
  createMessageActions(input: {message?: any}): MessageRenderActions;
  emit(name: string, ...args: any[]): void;
  subscribe(listener: () => void): () => void;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, pluginId?: string): void;
  createDebugApi(): any;
  dispose(): Promise<void>;
}
