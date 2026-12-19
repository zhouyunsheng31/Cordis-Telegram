/*
 * Solid binding for P5.4 keyed UI slots. Mirrors the P5.3 TabSlotHost
 * pattern: the default built-in host component renders the original JSX in a
 * nested Solid root with the same fine-grained reactivity; a disabled or
 * missing plugin renders the fallback directly; `show:false` renders nothing.
 */
import {JSX, Show} from 'solid-js';
import {createSlotFirstAccessor, renderSolidSlotNode} from './UISlotSolid';

export type P5dSlotHostProps = {
  slot: string;
  slotKey: string;
  hostComponent: string;
  context?: () => Record<string, any>;
  fallback: () => JSX.Element;
};

export function P5dSlotHost(props: P5dSlotHostProps) {
  const accessor = createSlotFirstAccessor(props.slot, () => ({
    ...(props.context?.() ?? {}),
    hostComponents: {
      [props.hostComponent]: () => renderSolidSlotNode(() => props.fallback())
    }
  }), props.slotKey);

  return (
    <Show when={accessor()} keyed fallback={props.fallback()}>
      {(entry: any) => entry.node}
    </Show>
  );
}
