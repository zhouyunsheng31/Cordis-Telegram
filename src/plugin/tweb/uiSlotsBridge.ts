/*
 * Runtime bridge between tweb UI code and the active plugin host's
 * `uiSlots` registry.
 *
 * Kept free of Cordis/host imports (runtime + type-only imports) so hot UI
 * modules do not pull the kernel chunk when no plugin host is active. With no
 * active host every helper returns undefined/empty, which makes callers take
 * their original (fallback) path unchanged.
 */

import {getActivePluginHost} from '../runtime';
import type {UISlotContribution} from '../ui/types';
import type {PluginUIContributor, UISlotRegistry} from '../ui/slots';

export type SlotNodeResult = {
  contribution: UISlotContribution;
  node: Node | null;
  dispose?: () => void;
};

export type KeyedSlotNodeResult = {
  byKey: Record<string, SlotNodeResult>;
  order: string[];
};

export function getUISlotRegistry(): UISlotRegistry | undefined {
  const host = getActivePluginHost();
  if(!host) return undefined;
  try {
    const registry = host.getService<UISlotRegistry>('uiSlots');
    if(registry && typeof (registry as any).resolveFirst === 'function') return registry;
  } catch {}
  return undefined;
}

export function getPluginUIContributor(pluginId: string): PluginUIContributor | undefined {
  const host = getActivePluginHost();
  if(!host) return undefined;
  try {
    const api = host.getPluginApi?.(pluginId);
    return api?.ui as PluginUIContributor | undefined;
  } catch {
    return undefined;
  }
}

function normalizeDispose(value: any): (() => void) | undefined {
  if(!value || typeof value !== 'object') return undefined;
  const dispose = typeof value.dispose === 'function' ?
    value.dispose :
    (typeof value.cleanup === 'function' ? value.cleanup : undefined);
  if(!dispose) return undefined;
  return () => {
    try {
      dispose();
    } catch(error) {
      console.error('[tweb-plugins] UI slot output dispose failed', error);
    }
  };
}

export function normalizeSlotOutput(output: any): {node: Node | null; dispose?: () => void} {
  if(output === null) return {node: null};
  if(output === undefined) return {node: null};

  if(typeof output === 'string' || typeof output === 'number') {
    return {node: document.createTextNode(String(output))};
  }

  if(typeof Node !== 'undefined' && output instanceof Node) {
    return {node: output};
  }

  if(typeof output === 'object') {
    const dispose = normalizeDispose(output);
    if('node' in output) {
      const rawNode = output.node;
      if(rawNode === null) return {node: null, dispose};
      if(typeof rawNode === 'string' || typeof rawNode === 'number') {
        return {node: document.createTextNode(String(rawNode)), dispose};
      }
      if(typeof Node !== 'undefined' && rawNode instanceof Node) {
        return {node: rawNode, dispose};
      }
      throw new Error('UI slot output.node must be a DOM Node, string, number or null');
    }
  }

  throw new Error(`Unsupported UI slot output type: ${typeof output}`);
}

function safeNormalize(output: any, slot: string, contribution: UISlotContribution): SlotNodeResult | undefined {
  try {
    const normalized = normalizeSlotOutput(output);
    return {contribution, node: normalized.node, dispose: normalized.dispose};
  } catch(error) {
    console.error(`[tweb-plugins] UI slot "${slot}" contribution "${contribution.id}" output is not renderable`, error);
    return undefined;
  }
}

/** Resolve the highest-priority matching contribution for a slot and normalize its DOM output. */
export function resolveSlotFirstNode<Ctx = any>(slot: string, ctx: Ctx): SlotNodeResult | undefined {
  const registry = getUISlotRegistry();
  if(!registry) return undefined;
  const resolution = registry.resolveFirst(slot, ctx);
  if(!resolution) return undefined;
  return safeNormalize(resolution.output, slot, resolution.contribution);
}

/** Resolve every keyed slot winner; keeps `null` outputs (claimed hide) in `byKey`. */
export function resolveSlotKeyedNodes<Ctx = any>(slot: string, ctx: Ctx): KeyedSlotNodeResult {
  const registry = getUISlotRegistry();
  if(!registry) return {byKey: {}, order: []};
  const resolution = registry.resolveKeyed(slot, ctx);
  const byKey: Record<string, SlotNodeResult> = {};
  const order: string[] = [];
  for(const key of resolution.order) {
    const item = resolution.byKey[key];
    if(!item) continue;
    const normalized = safeNormalize(item.output, slot, item.contribution);
    if(!normalized) continue;
    byKey[key] = normalized;
    order.push(key);
  }
  return {byKey, order};
}

/** Resolve list-slot contributions and append their DOM outputs to `container`. */
export function appendSlotList<Ctx = any>(container: Node, slot: string, ctx: Ctx): SlotNodeResult[] {
  const registry = getUISlotRegistry();
  if(!registry) return [];
  const resolutions = registry.resolveAll(slot, ctx);
  const results: SlotNodeResult[] = [];
  for(const resolution of resolutions) {
    const normalized = safeNormalize(resolution.output, slot, resolution.contribution);
    if(!normalized) continue;
    if(normalized.node) container.appendChild(normalized.node);
    results.push(normalized);
  }
  return results;
}

/** Resolve merged token contributions (higher priority wins per token). */
export function resolveSlotTokens<Ctx = any>(slot: string, ctx: Ctx): Record<string, string> {
  const registry = getUISlotRegistry();
  if(!registry) return {};
  return registry.resolveTokens(slot, ctx);
}

export type {UISlotContribution, UISlotRegistry};

export type SlotRawResult = {
  contribution: UISlotContribution;
  output: any;
};

/** Resolve the highest-priority matching contribution and return its raw output (DOM or host object). */
export function resolveSlotFirstRaw<Ctx = any>(slot: string, ctx: Ctx): SlotRawResult | undefined {
  const registry = getUISlotRegistry();
  if(!registry) return undefined;
  const resolution = registry.resolveFirst(slot, ctx);
  if(!resolution) return undefined;
  return {contribution: resolution.contribution, output: resolution.output};
}
