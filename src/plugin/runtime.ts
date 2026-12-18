/*
 * Lightweight runtime bridge between the plugin host and hot-path code
 * (message text rendering). Kept free of Cordis imports so the normal message
 * renderer bundle does not pay for the kernel when no plugin host is active.
 */

import type {PluginHostLike} from './hostLike';

let activeHost: PluginHostLike | undefined;
const listeners = new Set<() => void>();

export function getActivePluginHost(): PluginHostLike | undefined {
  return activeHost;
}

export function setActivePluginHost(host: PluginHostLike | undefined): void {
  if(activeHost === host) return;
  activeHost = host;
  notifyPluginHostChanged();
}

export function subscribePluginHost(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyPluginHostChanged(): void {
  for(const listener of [...listeners]) {
    try {
      listener();
    } catch(error) {
      console.error('[tweb-plugins] runtime listener failed', error);
    }
  }
}

/** Reset module state in tests. */
export function resetPluginRuntime(): void {
  activeHost = undefined;
  listeners.clear();
}
