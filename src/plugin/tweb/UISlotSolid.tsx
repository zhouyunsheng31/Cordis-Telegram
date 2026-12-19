/*
 * Solid bindings for UI slots: reactive accessors that re-resolve when the
 * active plugin host or the slot registry changes, so enabling/disabling a UI
 * plugin updates mounted Solid UI in place (hot swap).
 */

import {Accessor, createMemo, createSignal, JSX, onCleanup, Show} from 'solid-js';
import {render} from 'solid-js/web';
import {subscribePluginHost} from '../runtime';
import {
  resolveSlotFirstNode,
  resolveSlotKeyedNodes,
  type SlotNodeResult
} from './uiSlotsBridge';

export function createUISlotRevision(): Accessor<number> {
  const [revision, setRevision] = createSignal(0);
  const off = subscribePluginHost(() => setRevision((value) => value + 1));
  onCleanup(off);
  return revision;
}

export function createSlotFirstAccessor<Ctx extends Record<string, any>>(
  slot: string,
  getContext: () => Ctx,
  key?: string
): Accessor<SlotNodeResult | undefined> {
  const revision = createUISlotRevision();
  let lastDispose: (() => void) | undefined;
  const memo = createMemo(() => {
    revision();
    lastDispose?.();
    lastDispose = undefined;
    const context = getContext();
    const result = resolveSlotFirstNode(slot, key !== undefined ? {...context, key} : context);
    lastDispose = result?.dispose;
    return result;
  });
  onCleanup(() => {
    lastDispose?.();
    lastDispose = undefined;
  });
  return memo;
}

export type KeyedSlotEntry = SlotNodeResult & {key: string};

export function createKeyedSlotAccessor<Ctx extends Record<string, any>>(
  slot: string,
  getContext: () => Ctx
): Accessor<{entries: KeyedSlotEntry[]; byKey: Record<string, KeyedSlotEntry>}> {
  const revision = createUISlotRevision();
  let lastDisposes: Array<() => void> = [];
  const memo = createMemo(() => {
    revision();
    for(const dispose of lastDisposes) dispose();
    lastDisposes = [];
    const resolution = resolveSlotKeyedNodes(slot, getContext());
    const entries: KeyedSlotEntry[] = [];
    const byKey: Record<string, KeyedSlotEntry> = {};
    for(const key of resolution.order) {
      const item = resolution.byKey[key];
      if(!item) continue;
      if(item.dispose) lastDisposes.push(item.dispose);
      const entry: KeyedSlotEntry = {...item, key};
      entries.push(entry);
      byKey[key] = entry;
    }
    return {entries, byKey};
  });
  onCleanup(() => {
    for(const dispose of lastDisposes) dispose();
    lastDisposes = [];
  });
  return memo;
}

/**
 * Render a Solid JSX tree built by a host component into a DOM Node (plus a
 * disposer), so declarative slot contributions can ask for it through a
 * `host` node while Solid keeps its fine-grained bindings.
 */
export function renderSolidSlotNode(factory: () => JSX.Element): {node: Node; dispose: () => void} {
  const host = document.createElement('div');
  const dispose = render(() => factory() as any, host);
  let node: Node;
  if(host.childNodes.length > 1) {
    // Keep every root node of a fragment/reactive list; `display: contents`
    // leaves layout to the children, matching a direct render into a parent.
    host.style.display = 'contents';
    node = host;
  } else {
    node = (host.firstElementChild ?? host.firstChild ?? host) as Node;
  }
  return {node, dispose};
}

export type UISlotFirstProps = {
  slot: string;
  key?: string;
  context: () => Record<string, any>;
  fallback?: () => JSX.Element;
};

/**
 * Solid component rendering the winning `first` slot contribution, falling
 * back to `fallback` when no contribution claims the slot (host disabled or
 * contributing plugin disabled/not installed). A `null` output claims the
 * slot and renders nothing.
 */
export function UISlotFirst(props: UISlotFirstProps): JSX.Element {
  const result = createSlotFirstAccessor(props.slot, () => props.context(), props.key);
  return (
    <Show when={result()} keyed fallback={props.fallback?.()}>
      {(entry: SlotNodeResult) => entry.node as any}
    </Show>
  );
}
