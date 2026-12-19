import {Show} from 'solid-js';
import {Slider} from '@ark-ui/solid/slider';

export type ArkSliderProps = {
  nodeId?: string;
  label?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  showValue?: boolean;
  disabled?: boolean;
  onValue: (value: number) => void;
};

/** Ark UI Slider (headless, subpath import) styled by tweb .iui-* SCSS. */
export default function ArkSliderControl(props: ArkSliderProps) {
  const valueArray = () => [props.value];
  return (
    <Slider.Root
      class="iui-slider"
      data-node-id={props.nodeId}
      data-component="Slider"
      min={props.min}
      max={props.max}
      step={props.step}
      value={valueArray()}
      disabled={props.disabled}
      onValueChange={(details) => {
        const next = Array.isArray(details.value) ? details.value[0] : (details.value as any);
        if(typeof next === 'number' && Number.isFinite(next)) props.onValue(next);
      }}
    >
      <div class="iui-slider__head">
        <Slider.Label class="iui-slider__label">{props.label ?? ''}</Slider.Label>
        <Show when={props.showValue !== false}>
          <span class="iui-slider__value" data-role="slider-value">
            {props.value}{props.unit ? ` ${props.unit}` : ''}
          </span>
        </Show>
      </div>
      <Slider.Control class="iui-slider__control">
        <Slider.Track class="iui-slider__track">
          <Slider.Range class="iui-slider__range"/>
        </Slider.Track>
        <Slider.Thumb index={0} class="iui-slider__thumb" aria-label={props.label ?? '滑块'}>
          <span class="iui-slider__thumb-dot"/>
        </Slider.Thumb>
      </Slider.Control>
    </Slider.Root>
  );
}
