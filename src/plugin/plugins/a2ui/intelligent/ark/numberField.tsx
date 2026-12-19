import {NumberInput} from '@ark-ui/solid/number-input';

export type ArkNumberFieldProps = {
  nodeId?: string;
  label?: string;
  value: number | '';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  onValue: (value: number | '') => void;
};

/** Ark UI NumberInput (headless, subpath import) with step triggers. */
export default function ArkNumberFieldControl(props: ArkNumberFieldProps) {
  const display = () => props.value === '' || props.value === null || props.value === undefined ? '' : String(props.value);
  return (
    <NumberInput.Root
      class="iui-number"
      data-node-id={props.nodeId}
      data-component="NumberField"
      value={display()}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      disabled={props.disabled}
      clampValueOnBlur={false}
      onValueChange={(details) => {
        const raw = details.value;
        if(raw === '' || raw === null || raw === undefined) {
          if(props.value !== '') props.onValue('');
          return;
        }
        const next = typeof details.valueAsNumber === 'number' && Number.isFinite(details.valueAsNumber) ?
          details.valueAsNumber : Number(raw);
        if(Number.isFinite(next)) props.onValue(next);
      }}
    >
      <NumberInput.Label class="iui-number__label">{props.label ?? ''}</NumberInput.Label>
      <NumberInput.Control class="iui-number__control">
        <NumberInput.Input
          class="iui-number__input"
          data-field={props.nodeId}
          placeholder={props.placeholder ?? ''}
          inputMode="decimal"
          aria-label={props.label ?? '数字'}
        />
        {props.unit ? <span class="iui-number__unit">{props.unit}</span> : null}
        <NumberInput.DecrementTrigger class="iui-number__btn" aria-label="减少">−</NumberInput.DecrementTrigger>
        <NumberInput.IncrementTrigger class="iui-number__btn" aria-label="增加">+</NumberInput.IncrementTrigger>
      </NumberInput.Control>
    </NumberInput.Root>
  );
}
