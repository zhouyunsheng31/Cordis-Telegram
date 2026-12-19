/*
 * Browser entry for the plugin kernel. Imported dynamically from src/index.ts
 * early in startup; `?plugins=0` keeps it from loading at all.
 */

import {TwebPluginHost} from './host';
import {BUILTIN_PLUGINS} from './plugins';
import {isPluginsEnabled} from './flags';
import {setActivePluginHost} from './runtime';
import {createDefaultExternalPersistence} from './runtime/external/persistence';
import type {PluginHostOptions} from './types';

let bootPromise: Promise<TwebPluginHost | undefined> | undefined;
let currentHost: TwebPluginHost | undefined;

export function bootTwebPlugins(options: Partial<PluginHostOptions> = {}): Promise<TwebPluginHost | undefined> {
  if(bootPromise) return bootPromise;
  bootPromise = (async() => {
    if(!isPluginsEnabled() && !options.force) {
      return undefined;
    }

    const externalRuntime = {...(options.externalRuntime ?? {})};
    if(externalRuntime.persistence === undefined) {
      externalRuntime.persistence = createDefaultExternalPersistence();
    }
    if(!externalRuntime.staticIndex && typeof window !== 'undefined') {
      const windowIndex = (window as any).__TWEB_PLUGIN_STATIC_INDEX__;
      if(windowIndex && typeof windowIndex === 'object') externalRuntime.staticIndex = windowIndex;
    }
    const host = new TwebPluginHost({
      ...options,
      config: options.config,
      externalRuntime,
      getRootScope: options.getRootScope ?? (() => (typeof window !== 'undefined' ? (window as any).rootScope : undefined)),
      profile: options.profile
    });

    for(const plugin of BUILTIN_PLUGINS) {
      host.registerPlugin(plugin);
    }

    await host.boot();
    currentHost = host;
    setActivePluginHost(host);

    if(typeof window !== 'undefined') {
      const api = host.createDebugApi();
      api.openPluginCenter = async () => {
        const mod = await import('./tweb/pluginCenterLauncher');
        return mod.openPluginCenter(host);
      };
      (window as any).__twebPlugins = api;
      host.log('info', 'plugin kernel ready; inspect with window.__twebPlugins.help()');
    }

    return host;
  })().catch((error: unknown): undefined => {
    console.error('[tweb-plugins] boot failed', error);
    return undefined;
  });

  return bootPromise;
}

export async function shutdownTwebPlugins(): Promise<void> {
  const host = currentHost;
  currentHost = undefined;
  setActivePluginHost(undefined);
  if(host) await host.dispose();
  bootPromise = undefined;
  if(typeof window !== 'undefined') {
    try {
      delete (window as any).__twebPlugins;
    } catch {
      (window as any).__twebPlugins = undefined;
    }
  }
}

/** Test helper: reset module-level boot state without touching the DOM. */
export function resetPluginBootForTests(): void {
  bootPromise = undefined;
  currentHost = undefined;
  setActivePluginHost(undefined);
}
