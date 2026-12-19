/*
 * Lightweight helpers for P3b keyed UI panel slots.
 *
 * These helpers keep the "plugin wins / disabled falls back to original UI"
 * rule in one place for non-Solid DOM builders (emoticons tabs, topbar tools,
 * sidebar menu, popup close button) and host-object slots. They do not import
 * Cordis or host code; without an active host every helper falls back.
 */

import {resolveSlotFirstNode, resolveSlotFirstRaw} from './uiSlotsBridge';
import type {UISlotContribution} from '../ui/types';

export type KeyedSlotNodeResolution = {
  found: boolean;
  hidden: boolean;
  node: Node | null;
  contribution?: UISlotContribution;
};

/** Resolve one keyed slot node. `found:false` means fallback to the original component. */
export function resolveKeyedSlotNode<Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx = {} as Ctx
): KeyedSlotNodeResolution {
  const result = resolveSlotFirstNode(slot, {...context, key});
  if(result === undefined) return {found: false, hidden: false, node: null};
  return {
    found: true,
    hidden: result.node === null,
    node: result.node,
    contribution: result.contribution
  };
}

/** Pick the slot node (or `null` when the contribution claimed/hid the key) or build the fallback node. */
export function pickKeyedSlotNode<Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx,
  fallback: () => Node | null
): Node | null {
  const resolution = resolveKeyedSlotNode(slot, key, context);
  if(resolution.found) return resolution.node;
  return fallback();
}

export type KeyedSlotValueResolution<T> = {
  found: boolean;
  hidden: boolean;
  value: T | null;
  contribution?: UISlotContribution;
};

/** Resolve one keyed slot to a raw host value (e.g. a menu option object or Solid config descriptor). */
export function resolveKeyedSlotValue<T = any, Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx,
  fallback: () => T | null
): KeyedSlotValueResolution<T> {
  const resolution = resolveSlotFirstRaw(slot, {...context, key});
  if(!resolution) return {found: false, hidden: false, value: fallback()};
  if(resolution.output === null) {
    return {found: true, hidden: true, value: null, contribution: resolution.contribution};
  }
  if(resolution.output === undefined) return {found: false, hidden: false, value: fallback()};
  return {found: true, hidden: false, value: resolution.output as T, contribution: resolution.contribution};
}

/** Same as `pickKeyedSlotNode` for raw values (null claims/hides the key). */
export function pickKeyedSlotValue<T = any, Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx,
  fallback: () => T | null
): T | null {
  return resolveKeyedSlotValue<T, Ctx>(slot, key, context, fallback).value;
}

/** Collect the DOM nodes for a fixed key list; hidden keys produce no node, missing keys use fallback. */
export function collectKeyedSlotNodes<Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  keys: readonly string[],
  context: Ctx,
  fallback: (key: string) => Node | null
): Node[] {
  const nodes: Node[] = [];
  for(const key of keys) {
    const node = pickKeyedSlotNode(slot, key, context, () => fallback(key));
    if(node) nodes.push(node);
  }
  return nodes;
}
