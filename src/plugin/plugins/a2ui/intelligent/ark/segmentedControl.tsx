import {For, Show} from 'solid-js';
import {SegmentGroup} from '@ark-ui/solid/segment-group';

export type ArkSegmentOption = {value: string; label: string};

export type ArkSegmentedControlProps = {
  nodeId?: string;
  label?: string;
  options: ArkSegmentOption[];
  value: string;
  disabled?: boolean;
  onValue: (value: string) => void;
};

/** Ark UI SegmentGroup (headless, subpath import) for few exclusive choices. */
export default function ArkSegmentedControlControl(props: ArkSegmentedControlProps) {
  return (
    <SegmentGroup.Root
      class="iui-seg"
      data-node-id={props.nodeId}
      data-component="SegmentedControl"
      value={props.value}
      disabled={props.disabled}
      onValueChange={(details) => {
        if(typeof details.value === 'string') props.onValue(details.value);
      }}
    >
      <Show when={props.label}>
        <SegmentGroup.Label class="iui-seg__label">{props.label}</SegmentGroup.Label>
      </Show>
      <div class="iui-seg__items">
        <For each={props.options}>
          {(option) => (
            <SegmentGroup.Item class="iui-seg__item" value={option.value}>
              <SegmentGroup.ItemText class="iui-seg__text">{option.label}</SegmentGroup.ItemText>
              <SegmentGroup.ItemControl class="iui-seg__control"/>
              <SegmentGroup.ItemHiddenInput/>
            </SegmentGroup.Item>
          )}
        </For>
      </div>
    </SegmentGroup.Root>
  );
}
