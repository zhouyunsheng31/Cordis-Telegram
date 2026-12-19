/*
 * Intelligent UI Solid renderer (catalog `intelligent.ui.v1`).
 *
 * Loaded through a dynamic import from surface.ts so @ark-ui/solid and the
 * Solid layer stay out of the main chunk. Basic components are native Solid;
 * Slider / NumberField / SegmentedControl are lazily loaded Ark UI subpath
 * chunks. All bindings read the A2UISurface model reactively and local edits
 * update it synchronously without calling the model.
 */

import {createContext, createMemo, createSignal, For, Match, onCleanup, Show, Switch, useContext, type Accessor} from 'solid-js';
import {Dynamic, render} from 'solid-js/web';
import type {A2UISurface} from '../surface';
import {coerceTextFieldValue} from '../numeric';
import {computeBudgetSummary, formatMoney, nextListItemId} from './compute';
import {isPlainObject, type EvalScope} from '../protocol';

type ScopeProps = {
  item: Accessor<any>;
  index: Accessor<number>;
  key: string;
};

type NodeProps = {
  id: string;
  depth: number;
  seen: string[];
  scope?: ScopeProps;
};

function scopeOf(props: NodeProps): EvalScope | undefined {
  const scope = props.scope;
  if(!scope) return undefined;
  return {hasItem: true, item: scope.item(), index: scope.index(), key: scope.key};
}

const MAX_REPEAT_ITEMS = 100;

type SurfaceContextValue = {
  controller: A2UISurface;
  revision: () => number;
};

const SurfaceContext = createContext<SurfaceContextValue>();

function useSurface(): SurfaceContextValue {
  const value = useContext(SurfaceContext);
  if(!value) throw new Error('Intelligent UI surface context missing');
  return value;
}

function textOf(value: any): string {
  if(value === null || value === undefined) return '';
  return String(value);
}

function bindingPath(value: any): string | null {
  if(isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, '@path') && typeof value['@path'] === 'string') {
    return value['@path'];
  }
  return null;
}

function clampNum(value: any, fallback: number, min: number, max: number): number {
  const number = Number(value);
  if(!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

type ArkName = 'slider' | 'numberField' | 'segmentedControl';
const arkModulePromises: Partial<Record<ArkName, Promise<any>>> = {};

function loadArkModule(name: ArkName): Promise<any> {
  if(!arkModulePromises[name]) {
    if(name === 'slider') arkModulePromises[name] = import('./ark/slider');
    else if(name === 'numberField') arkModulePromises[name] = import('./ark/numberField');
    else arkModulePromises[name] = import('./ark/segmentedControl');
  }
  return arkModulePromises[name]!;
}

function useLazyArk(name: ArkName) {
  const [component, setComponent] = createSignal<any>(null);
  let alive = true;
  void loadArkModule(name).then((mod) => {
    if(alive) setComponent(() => mod.default);
  }).catch((error) => {
    console.error(`[a2ui] failed to load Ark UI ${name}`, error);
  });
  onCleanup(() => {
    alive = false;
  });
  return component;
}

function ErrorCard(props: {message: string}) {
  return (
    <div class="a2ui-error" role="alert">
      <span>⚠</span>
      <span>{props.message}</span>
    </div>
  );
}

function specVersion(spec: any): string {
  const value = spec?.version ?? spec?.revision;
  return value === null || value === undefined ? '' : String(value);
}

function SurfaceNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = createMemo(() => {
    ctx.revision();
    return ctx.controller.getComponent(props.id);
  });
  const type = () => spec()?.component;
  const visible = createMemo(() => {
    ctx.revision();
    return ctx.controller.isVisible(spec(), scopeOf(props));
  });
  return (
    <Show when={visible()}>
      <Show when={spec()} fallback={<ErrorCard message={`缺少子组件：${props.id}`}/>}>
        <Show when={props.depth <= 14} fallback={<ErrorCard message="组件嵌套超过深度上限"/>}>
          <Show when={!props.seen.includes(props.id)} fallback={<ErrorCard message={`检测到循环引用：${props.id}`}/>}>
            <Switch fallback={<ErrorCard message={`未注册组件：${String(type())}`}/>}>
            <Match when={type() === 'Column'}><ColumnNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Row'}><RowNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Card'}><CardNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Heading'}><HeadingNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Text'}><TextNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Badge'}><BadgeNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Button'}><ButtonNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'TextField'}><TextFieldNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Divider'}><DividerNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Progress'}><ProgressNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Slider'}><SliderNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'SegmentedControl'}><SegmentedControlNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'NumberField'}><NumberFieldNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'BudgetSummary'}><BudgetSummaryNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Table'}><TableNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'List'}><ListNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
            <Match when={type() === 'Repeat'}><RepeatNode id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/></Match>
          </Switch>
        </Show>
      </Show>
    </Show>
  </Show>
  );
}

function NodeChildren(props: NodeProps) {
  const ctx = useSurface();
  const children = () => {
    ctx.revision();
    const spec = ctx.controller.getComponent(props.id);
    return Array.isArray(spec?.children) ? spec.children.filter((child: any) => typeof child === 'string') : [];
  };
  return (
    <For each={children()}>
      {(childId) => <SurfaceNode id={childId} depth={props.depth + 1} seen={[...props.seen, props.id]} scope={props.scope}/>}
    </For>
  );
}

function ColumnNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const gap = () => clampNum(spec().gap, 8, 0, 32);
  return (
    <div
      class="iui-col a2ui-col"
      data-node-id={props.id}
      data-component="Column"
      data-component-version={specVersion(spec())}
      style={{gap: `${gap()}px`}}
    >
      <NodeChildren id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/>
    </div>
  );
}

function RowNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const gap = () => clampNum(spec().gap, 8, 0, 32);
  const justify = () => ['start', 'center', 'between', 'end'].includes(spec().justify) ? spec().justify : 'start';
  return (
    <div
      class={`iui-row a2ui-row a2ui-row--${justify()}`}
      data-node-id={props.id}
      data-component="Row"
      data-component-version={specVersion(spec())}
      style={{gap: `${gap()}px`}}
    >
      <NodeChildren id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/>
    </div>
  );
}

function CardNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  return (
    <div
      class={`iui-card a2ui-card${spec().variant === 'soft' ? ' a2ui-card--soft' : ''}`}
      data-node-id={props.id}
      data-component="Card"
      data-component-version={specVersion(spec())}
    >
      <NodeChildren id={props.id} depth={props.depth} seen={props.seen} scope={props.scope}/>
    </div>
  );
}

function HeadingNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const level = () => clampNum(spec().level, 2, 1, 3);
  const value = () => textOf(ctx.controller.resolveValue(spec().text, scopeOf(props)));
  return (
    <Show when={level() === 1} fallback={
      <Show when={level() === 3} fallback={
        <h2 class="a2ui-heading iui-heading" data-node-id={props.id} data-component="Heading" data-component-version={specVersion(spec())} style={{display: value() ? '' : 'none'}}>{value()}</h2>
      }>
        <h3 class="a2ui-heading iui-heading" data-node-id={props.id} data-component="Heading" data-component-version={specVersion(spec())} style={{display: value() ? '' : 'none'}}>{value()}</h3>
      </Show>
    }>
      <h1 class="a2ui-heading iui-heading" data-node-id={props.id} data-component="Heading" data-component-version={specVersion(spec())} style={{display: value() ? '' : 'none'}}>{value()}</h1>
    </Show>
  );
}

function TextNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const value = () => {
    const raw = textOf(ctx.controller.resolveValue(spec().text, scopeOf(props)));
    if(!raw) return '';
    const prefix = textOf(ctx.controller.resolveValue(spec().prefix, scopeOf(props)));
    const suffix = textOf(ctx.controller.resolveValue(spec().suffix, scopeOf(props)));
    return `${prefix}${raw}${suffix}`;
  };
  const toneValue = () => ctx.controller.resolveValue(spec().tone, scopeOf(props));
  const tone = () => ['muted', 'accent', 'success', 'warning', 'danger'].includes(toneValue()) ? ` a2ui-text--${toneValue()}` : '';
  const size = () => spec().size === 'caption' ? ' a2ui-text--caption' : '';
  return (
    <div
      class={`iui-text a2ui-text${tone()}${size()}${spec().bold ? ' a2ui-text--bold' : ''}${spec().mono ? ' a2ui-text--mono' : ''}`}
      data-node-id={props.id}
      data-component="Text"
      data-component-version={specVersion(spec())}
      style={{display: value() ? '' : 'none'}}
    >
      {value()}
    </div>
  );
}

function BadgeNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const value = () => textOf(ctx.controller.resolveValue(spec().text, scopeOf(props)));
  const toneValue = () => ctx.controller.resolveValue(spec().tone, scopeOf(props));
  const tone = () => ['accent', 'success', 'warning', 'danger'].includes(toneValue()) ? ` a2ui-badge--${toneValue()}` : '';
  return (
    <span
      class={`iui-badge a2ui-badge${tone()}`}
      data-node-id={props.id}
      data-component="Badge"
      data-component-version={specVersion(spec())}
      style={{display: value() ? '' : 'none'}}
    >
      {value()}
    </span>
  );
}

function ButtonNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const rawAction = () => isPlainObject(spec().action) ? spec().action : null;
  const hostAction = () => {
    const action = rawAction();
    return action && typeof action.host === 'string' && action.host ? action : null;
  };
  const eventAction = () => {
    const action = rawAction();
    if(!action || hostAction()) return null;
    return isPlainObject(action.event) ? action.event : action;
  };
  const eventName = () => {
    const action = eventAction();
    return typeof action?.name === 'string' ? action.name : '';
  };
  const label = () => textOf(ctx.controller.resolveValue(spec().text, scopeOf(props))) || '继续';
  const variant = () => ['tonal', 'danger', 'text'].includes(spec().variant) ? spec().variant : 'primary';
  const disabled = () => Boolean(ctx.controller.resolveValue(spec().disabled, scopeOf(props))) || !hostAction() && !eventName();
  const resolvedContext = () => {
    const action = rawAction();
    if(!action) return {};
    if(hostAction()) return ctx.controller.resolveDeep(action.context || {}, scopeOf(props));
    const event = isPlainObject(action.event) ? action.event : action;
    return ctx.controller.resolveDeep(event?.context || {}, scopeOf(props));
  };
  const signature = () => `${hostAction() ? `host:${hostAction()!.host}` : eventName()}|${JSON.stringify(resolvedContext())}`;
  const [pendingSig, setPendingSig] = createSignal<string | null>(null);
  let pendingTimer: any;
  onCleanup(() => clearTimeout(pendingTimer));
  const submitting = () => pendingSig() !== null && pendingSig() === signature();

  const handleClick = () => {
    if(disabled()) return;
    const context = resolvedContext();
    const host = hostAction();
    if(host) {
      const sig = signature();
      void ctx.controller.triggerHostAction(host, context, {origin: 'user', actionId: props.id}).then((result) => {
        if(result.host === 'copy') {
          setPendingSig(sig);
          clearTimeout(pendingTimer);
          pendingTimer = setTimeout(() => {
            if(pendingSig() === sig) setPendingSig(null);
          }, 1200);
        }
      });
      return;
    }
    const name = eventName();
    if(!name) return;
    const sig = signature();
    if(submitting()) return;
    setPendingSig(sig);
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      if(pendingSig() === sig) setPendingSig(null);
    }, 1200);
    ctx.controller.triggerAction(name, context, {origin: 'user', actionId: props.id});
  };

  const displayText = () => {
    if(submitting()) {
      if(hostAction()) return '已复制';
      const busy = spec().busyText;
      return busy ? textOf(ctx.controller.resolveValue(busy, scopeOf(props))) : '分析中…';
    }
    return label();
  };
  const actionAttr = () => hostAction() ? `host:${hostAction()!.host}` : (eventName() || 'none');

  return (
    <button
      type="button"
      class={`iui-btn a2ui-btn a2ui-btn--${variant()}`}
      data-node-id={props.id}
      data-component="Button"
      data-component-version={specVersion(spec())}
      data-action={actionAttr()}
      data-submitting={submitting() ? 'true' : 'false'}
      disabled={disabled() || submitting()}
      onClick={handleClick}
    >
      {displayText()}
    </button>
  );
}

function TextFieldNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const binding = () => bindingPath(spec().value);
  const modelValue = () => {
    const path = binding();
    return path ? ctx.controller.getData(path) : ctx.controller.resolveValue(spec().value, scopeOf(props));
  };
  const numeric = () => ctx.controller.resolveNumericFieldIntent(props.id, binding(), spec(), modelValue());
  const [focused, setFocused] = createSignal(false);
  const [editing, setEditing] = createSignal<string | null>(null);
  const shownValue = () => {
    if(focused() && editing() !== null) return editing()!;
    return textOf(modelValue());
  };
  const onInput = (event: InputEvent & {currentTarget: HTMLInputElement}) => {
    const raw = event.currentTarget.value;
    setEditing(raw);
    const path = binding();
    if(path) ctx.controller.setDraftValue(path, coerceTextFieldValue(raw, numeric()), {dirty: true});
  };
  const onFocus = () => {
    setFocused(true);
    setEditing(textOf(modelValue()));
  };
  const onBlur = () => {
    setFocused(false);
    setEditing(null);
  };
  const maxLength = () => spec().maxLength != null ? Math.round(clampNum(spec().maxLength, 120, 1, 500)) : undefined;
  return (
    <label class="iui-field a2ui-field" for={`iui-${props.id}`} data-node-id={props.id} data-component="TextField" data-component-version={specVersion(spec())}>
      <span class="iui-field__label a2ui-field__label" style={{display: spec().label ? '' : 'none'}}>{spec().label ? String(spec().label) : ''}</span>
      <input
        id={`iui-${props.id}`}
        class="iui-input a2ui-input"
        type="text"
        data-field={props.id}
        data-bind-path={binding() || ''}
        value={shownValue()}
        placeholder={spec().placeholder ? String(spec().placeholder) : ''}
        inputmode={(spec().inputMode ? String(spec().inputMode) : undefined) as any}
        maxlength={maxLength()}
        autocomplete="off"
        spellcheck={false}
        disabled={spec().disabled === true}
        onInput={onInput}
        onFocus={onFocus}
        onBlur={onBlur}
      />
    </label>
  );
}

function DividerNode(props: NodeProps) {
  return <div class="a2ui-divider iui-divider" role="separator" data-node-id={props.id} data-component="Divider"/>;
}

function ProgressNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const value = () => {
    const raw = Number(ctx.controller.resolveValue(spec().value, scopeOf(props)));
    return Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
  };
  const label = () => textOf(ctx.controller.resolveValue(spec().label, scopeOf(props)));
  const showValue = () => spec().showValue !== false;
  const toneValue = () => ctx.controller.resolveValue(spec().tone, scopeOf(props));
  const tone = () => ['success', 'warning', 'danger'].includes(toneValue()) ? ` iui-progress--${toneValue()}` : '';
  return (
    <div
      class={`iui-progress a2ui-progress${tone()}`}
      data-node-id={props.id}
      data-component="Progress"
      data-component-version={specVersion(spec())}
      data-progress-value={String(Math.round(value()))}
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={String(Math.round(value()))}
      aria-label={label() || '进度'}
    >
      <Show when={label() || showValue()}>
        <div class="a2ui-progress__head">
          <span class="a2ui-progress__label" style={{display: label() ? '' : 'none'}}>{label()}</span>
          <span class="a2ui-progress__value" style={{display: showValue() ? '' : 'none'}}>{`${Math.round(value())}%`}</span>
        </div>
      </Show>
      <div class="a2ui-progress__track">
        <div class="a2ui-progress__fill" style={{width: `${value()}%`}}/>
      </div>
    </div>
  );
}

function SliderNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const binding = () => bindingPath(spec().value);
  const value = () => {
    const path = binding();
    const raw = path ? ctx.controller.getData(path) : ctx.controller.resolveValue(spec().value, scopeOf(props));
    const number = Number(raw);
    return Number.isFinite(number) ? number : clampNum(raw, 0, -1e9, 1e9);
  };
  const min = () => clampNum(spec().min, 0, -1e9, 1e9);
  const max = () => {
    const maxValue = clampNum(spec().max, 100, -1e9, 1e9);
    return maxValue > min() ? maxValue : min() + 1;
  };
  const step = () => Math.max(1e-9, clampNum(spec().step, 1, 1e-9, 1e9));
  const label = () => spec().label ? String(spec().label) : '';
  const unit = () => spec().unit ? String(spec().unit) : '';
  const disabled = () => Boolean(ctx.controller.resolveValue(spec().disabled, scopeOf(props)));
  const ark = useLazyArk('slider');
  return (
    <div class="iui-control iui-control--slider" data-node-id={props.id} data-component="Slider" data-component-version={specVersion(spec())}>
      <Show
        when={ark()}
        fallback={<div class="iui-ark-loading" data-ark-loading="slider">{`${label()} ${value()}${unit() ? ` ${unit()}` : ''}`}</div>}
      >
        {(component) => (
          <Dynamic
            component={component()}
            nodeId={props.id}
            label={label()}
            min={min()}
            max={max()}
            step={step()}
            value={value()}
            unit={unit()}
            showValue={spec().showValue !== false}
            disabled={disabled()}
            onValue={(next: number) => {
              const path = binding();
              if(path) ctx.controller.setDraftValue(path, next, {dirty: true});
            }}
          />
        )}
      </Show>
    </div>
  );
}

function SegmentedControlNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const binding = () => bindingPath(spec().value);
  const rawOptions = () => {
    const value = ctx.controller.resolveValue(spec().options, scopeOf(props));
    return Array.isArray(value) ? value : [];
  };
  const options = () => rawOptions().map((option: any) => {
    if(isPlainObject(option) && ('value' in option)) {
      return {
        key: String(option.value),
        rawValue: option.value,
        label: option.label !== undefined ? String(option.label) : String(option.value)
      };
    }
    return {key: String(option), rawValue: option, label: String(option)};
  });
  const currentRaw = () => {
    const path = binding();
    return path ? ctx.controller.getData(path) : ctx.controller.resolveValue(spec().value, scopeOf(props));
  };
  const selectedKey = () => {
    const current = currentRaw();
    const found = options().find((option: any) => option.key === String(current));
    return found ? found.key : '';
  };
  const label = () => spec().label ? String(spec().label) : '';
  const disabled = () => Boolean(ctx.controller.resolveValue(spec().disabled, scopeOf(props)));
  const ark = useLazyArk('segmentedControl');
  return (
    <div class="iui-control iui-control--segmented" data-node-id={props.id} data-component="SegmentedControl" data-component-version={specVersion(spec())}>
      <Show
        when={ark()}
        fallback={<div class="iui-ark-loading" data-ark-loading="segmentedControl">{label()}</div>}
      >
        {(component) => (
          <Dynamic
            component={component()}
            nodeId={props.id}
            label={label()}
            options={options().map((option: any) => ({value: option.key, label: option.label}))}
            value={selectedKey()}
            disabled={disabled()}
            onValue={(key: string) => {
              const path = binding();
              if(!path) return;
              const option = options().find((entry: any) => entry.key === key);
              if(option) ctx.controller.setDraftValue(path, option.rawValue, {dirty: true});
            }}
          />
        )}
      </Show>
    </div>
  );
}

function NumberFieldNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const binding = () => bindingPath(spec().value);
  const modelValue = () => {
    const path = binding();
    const raw = path ? ctx.controller.getData(path) : ctx.controller.resolveValue(spec().value, scopeOf(props));
    if(raw === '' || raw === null || raw === undefined) return '' as const;
    const number = Number(raw);
    return Number.isFinite(number) ? number : '';
  };
  const label = () => spec().label ? String(spec().label) : '';
  const unit = () => spec().unit ? String(spec().unit) : '';
  const min = () => spec().min !== undefined ? clampNum(spec().min, 0, -1e9, 1e9) : undefined;
  const max = () => spec().max !== undefined ? clampNum(spec().max, 0, -1e9, 1e9) : undefined;
  const step = () => spec().step !== undefined ? clampNum(spec().step, 1, 1e-9, 1e9) : 1;
  const disabled = () => Boolean(ctx.controller.resolveValue(spec().disabled, scopeOf(props)));
  const ark = useLazyArk('numberField');
  return (
    <div class="iui-control iui-control--number" data-node-id={props.id} data-component="NumberField" data-component-version={specVersion(spec())}>
      <Show
        when={ark()}
        fallback={<div class="iui-ark-loading" data-ark-loading="numberField">{`${label()} ${textOf(modelValue())}${unit() ? ` ${unit()}` : ''}`}</div>}
      >
        {(component) => (
          <Dynamic
            component={component()}
            nodeId={props.id}
            label={label()}
            value={modelValue()}
            min={min()}
            max={max()}
            step={step()}
            unit={unit()}
            placeholder={spec().placeholder ? String(spec().placeholder) : ''}
            disabled={disabled()}
            onValue={(next: number | '') => {
              const path = binding();
              if(path) ctx.controller.setDraftValue(path, next, {dirty: true});
            }}
          />
        )}
      </Show>
    </div>
  );
}

function BudgetSummaryNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const computation = () => {
    ctx.revision();
    return ctx.controller.getDerived(props.id) ?? computeBudgetSummary(spec(), ctx.controller.getData(''));
  };
  const currency = () => computation().currency;
  const period = () => computation().period;
  const totalText = () => `${formatMoney(computation().total, currency())}${period() ? ` ${period()}` : ''}`;
  const statusText = () => {
    const comp = computation();
    if(comp.isOver) return `超出 ${formatMoney(comp.over, currency())}`;
    if(comp.remaining === 0) return `预算刚好用完（剩余 ${formatMoney(0, currency())}）`;
    return `预算剩余 ${formatMoney(comp.remaining, currency())}`;
  };
  const percent = () => {
    const comp = computation();
    if(comp.budget <= 0) return comp.total > 0 ? 100 : 0;
    return Math.min(100, Math.max(0, (comp.total / comp.budget) * 100));
  };
  return (
    <div
      class={`iui-budget${computation().isOver ? ' iui-budget--over' : ''}`}
      data-node-id={props.id}
      data-component="BudgetSummary"
      data-component-version={specVersion(spec())}
      data-total={String(computation().total)}
      data-budget={String(computation().budget)}
      data-remaining={String(computation().remaining)}
      data-over={String(computation().over)}
      data-over-budget={computation().isOver ? 'true' : 'false'}
    >
      <Show when={spec().title}>
        <div class="iui-budget__title">{String(spec().title)}</div>
      </Show>
      <div class="iui-budget__head">
        <div class="iui-budget__total" data-role="budget-total">{totalText()}</div>
        <div class="iui-budget__status" data-role="budget-status">{statusText()}</div>
      </div>
      <Show when={spec().showBar !== false}>
        <div
          class="iui-budget__bar"
          data-role="budget-bar"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax={String(computation().budget)}
          aria-valuenow={String(computation().total)}
          aria-label="预算使用情况"
        >
          <div class="iui-budget__fill" style={{width: `${percent()}%`}}/>
        </div>
      </Show>
      <div class="iui-budget__items">
        <For each={computation().items}>
          {(item) => (
            <div class="iui-budget__item" data-role="budget-item" data-key={item.key}>
              <span class="iui-budget__item-label">{item.label}</span>
              <span class="iui-budget__item-detail">{`${item.quantity}${item.unit ? ` ${item.unit}` : ''} × ${formatMoney(item.unitPrice, currency())}`}</span>
              <span class="iui-budget__item-cost">{formatMoney(item.cost, currency())}</span>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

function TableNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const columns = () => {
    const raw = ctx.controller.resolveValue(spec().columns, scopeOf(props));
    if(!Array.isArray(raw)) return [];
    return raw.map((column: any) => {
      if(typeof column === 'string') return {key: column, label: column, align: 'start'};
      if(isPlainObject(column)) {
        const key = String(column.key ?? '');
        return {
          key,
          label: column.label !== undefined ? String(column.label) : key,
          align: ['start', 'center', 'end'].includes(column.align) ? column.align : 'start'
        };
      }
      return {key: String(column), label: String(column), align: 'start'};
    });
  };
  const rows = () => {
    const raw = ctx.controller.resolveDeep(spec().rows, scopeOf(props));
    if(!Array.isArray(raw)) return [];
    return raw.filter((row: any) => isPlainObject(row));
  };
  return (
    <div class="iui-table-wrap" data-node-id={props.id} data-component="Table" data-component-version={specVersion(spec())}>
      <table class="iui-table">
        <Show when={spec().caption}>
          <caption class="iui-table__caption">{String(spec().caption)}</caption>
        </Show>
        <thead>
          <tr>
            <For each={columns()}>
              {(column) => (
                <th class={`iui-table__th iui-table__cell--${column.align}`} data-col={column.key}>{column.label}</th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <Show when={rows().length > 0} fallback={
            <tr><td class="iui-table__empty" colspan={Math.max(1, columns().length)}>暂无数据</td></tr>
          }>
            <For each={rows()}>
              {(row) => (
                <tr class="iui-table__row">
                  <For each={columns()}>
                    {(column) => (
                      <td class={`iui-table__td iui-table__cell--${column.align}`} data-col={column.key}>
                        {textOf(row[column.key])}
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </Show>
        </tbody>
      </table>
    </div>
  );
}

function ListNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const bindPath = () => typeof spec().bind === 'string' ? spec().bind : bindingPath(spec().items);
  const items = () => {
    const path = bindPath();
    const raw = path ? ctx.controller.getData(path) : ctx.controller.resolveValue(spec().items, scopeOf(props));
    if(!Array.isArray(raw)) return [];
    return raw.filter((item: any) => isPlainObject(item));
  };
  const idOf = (item: Record<string, any>, index: number) => String(item.id ?? `idx-${index}`);
  const itemsWithIds = () => items().map((item, index) => ({item, id: idOf(item, index)}));
  const titleField = () => typeof spec().itemTitleField === 'string' ? spec().itemTitleField : 'title';
  const doneField = () => typeof spec().itemDoneField === 'string' ? spec().itemDoneField : 'done';
  const dateField = () => typeof spec().itemDateField === 'string' ? spec().itemDateField : '';
  const noteField = () => typeof spec().itemNoteField === 'string' ? spec().itemNoteField : '';
  const filterValue = () => {
    if(spec().filter === undefined) return 'all';
    const value = ctx.controller.resolveValue(spec().filter, scopeOf(props));
    return typeof value === 'string' && value ? value : 'all';
  };
  const hideDone = () => Boolean(ctx.controller.resolveValue(spec().hideDone, scopeOf(props)));
  const visibleIds = () => {
    const filter = filterValue();
    const hide = hideDone();
    const doneF = doneField();
    const out: string[] = [];
    for(const entry of itemsWithIds()) {
      const done = Boolean(entry.item[doneF]);
      if(hide && done) continue;
      if(filter === 'active' && done) continue;
      if(filter === 'done' && !done) continue;
      out.push(entry.id);
    }
    return out;
  };
  const itemById = (id: string) => itemsWithIds().find((entry) => entry.id === id)?.item;
  const counts = () => {
    const list = items();
    const doneF = doneField();
    let done = 0;
    for(const item of list) if(item[doneF]) done += 1;
    return {total: list.length, done, active: list.length - done};
  };
  const updateList = (next: Array<Record<string, any>>) => {
    const path = bindPath();
    if(path) ctx.controller.setDraftValue(path, next, {dirty: true});
  };
  const toggleItem = (id: string) => {
    const doneF = doneField();
    const next = items().map((item, index) => {
      if(idOf(item, index) !== id) return {...item};
      return {...item, [doneF]: !item[doneF]};
    });
    updateList(next);
  };
  const setItemField = (id: string, field: string, value: any) => {
    if(!field) return;
    const next = items().map((item, index) => {
      if(idOf(item, index) !== id) return {...item};
      return {...item, [field]: value};
    });
    updateList(next);
  };
  const removeItem = (id: string) => {
    updateList(itemsWithIds().filter((entry) => entry.id !== id).map((entry) => ({...entry.item})));
  };
  const [addText, setAddText] = createSignal('');
  const addItem = () => {
    const title = addText().trim();
    if(!title) return;
    const list = items().map((item) => ({...item}));
    const titleF = titleField();
    const next: Record<string, any> = {
      id: nextListItemId(list, typeof spec().idPrefix === 'string' ? spec().idPrefix : 'item'),
      [titleF]: title,
      [doneField()]: false
    };
    if(dateField()) next[dateField()] = '';
    if(noteField()) next[noteField()] = '';
    updateList([...list, next]);
    setAddText('');
  };
  const dateValue = (item: Record<string, any> | undefined) => {
    const field = dateField();
    if(!field || !item) return '';
    return textOf(item[field]);
  };
  const emptyText = () => typeof spec().emptyText === 'string' ? spec().emptyText : '暂无条目';
  const countText = () => {
    const count = counts();
    const prefix = typeof spec().countLabel === 'string' ? `${spec().countLabel} ` : '';
    return `${prefix}未完成 ${count.active} · 已完成 ${count.done} · 共 ${count.total}`;
  };
  return (
    <div class="iui-list" data-node-id={props.id} data-component="List" data-component-version={specVersion(spec())}>
      <Show when={spec().title}>
        <div class="iui-list__title">{String(spec().title)}</div>
      </Show>
      <div class="iui-list__meta">
        <span
          class="iui-list__count"
          data-role="list-count"
          data-total={String(counts().total)}
          data-done={String(counts().done)}
          data-active={String(counts().active)}
        >
          {countText()}
        </span>
      </div>
      <div class="iui-list__items" data-role="list-items">
        <For each={visibleIds()}>
          {(id) => {
            const item = () => itemById(id);
            const done = () => Boolean(item()?.[doneField()]);
            return (
              <div class="iui-list__item" data-role="list-item" data-item-id={id} data-done={done() ? 'true' : 'false'}>
                <input
                  type="checkbox"
                  class="iui-list__checkbox"
                  data-role="item-done"
                  aria-label="完成"
                  checked={done()}
                  onChange={() => toggleItem(id)}
                />
                <div class="iui-list__main">
                  <input
                    class="iui-list__title-input"
                    classList={{'iui-list__title-input--done': done()}}
                    data-role="item-title"
                    value={textOf(item()?.[titleField()])}
                    onInput={(event) => setItemField(id, titleField(), event.currentTarget.value)}
                  />
                  <Show when={dateField() || noteField()}>
                    <div class="iui-list__sub">
                      <Show when={dateField()}>
                        <input
                          type="date"
                          class="iui-list__date"
                          data-role="item-date"
                          value={dateValue(item())}
                          onInput={(event) => setItemField(id, dateField(), event.currentTarget.value)}
                        />
                      </Show>
                      <Show when={dateField() && dateValue(item())}>
                        <span class="iui-list__date-hint" data-role="date-hint">{`已设日期 ${dateValue(item())}`}</span>
                      </Show>
                      <Show when={noteField()}>
                        <input
                          class="iui-list__note-input"
                          data-role="item-note"
                          placeholder="备注"
                          value={textOf(item()?.[noteField()])}
                          onInput={(event) => setItemField(id, noteField(), event.currentTarget.value)}
                        />
                      </Show>
                    </div>
                  </Show>
                </div>
                <button
                  type="button"
                  class="iui-list__remove"
                  data-role="item-remove"
                  aria-label="删除"
                  onClick={() => removeItem(id)}
                >
                  ×
                </button>
              </div>
            );
          }}
        </For>
        <Show when={visibleIds().length === 0}>
          <div class="iui-list__empty" data-role="list-empty">{emptyText()}</div>
        </Show>
      </div>
      <div class="iui-list__add">
        <input
          class="iui-input a2ui-input iui-list__add-input"
          data-role="list-add-input"
          placeholder={spec().placeholder ? String(spec().placeholder) : '添加一项…'}
          value={addText()}
          onInput={(event) => setAddText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if(event.key === 'Enter') {
              event.preventDefault();
              addItem();
            }
          }}
        />
        <button
          type="button"
          class="a2ui-btn a2ui-btn--tonal iui-list__add-btn"
          data-role="list-add"
          onClick={addItem}
        >
          {spec().addLabel ? String(spec().addLabel) : '添加'}
        </button>
      </div>
    </div>
  );
}

type RepeatEntry = {
  key: string;
  item: Accessor<any>;
  setItem: (value: any) => void;
  index: Accessor<number>;
  setIndex: (value: number) => void;
};

function RepeatNode(props: NodeProps) {
  const ctx = useSurface();
  const spec = () => {
    ctx.revision();
    return ctx.controller.getComponent(props.id) || {};
  };
  const keyField = () => typeof spec().keyField === 'string' && spec().keyField ? spec().keyField : 'id';
  const items = () => {
    const raw = ctx.controller.resolveValue(spec().items, scopeOf(props));
    if(!Array.isArray(raw)) return [];
    if(raw.length > MAX_REPEAT_ITEMS) {
      ctx.controller.recordDiagnostic({kind: 'repeat', message: `Repeat items 超过上限 ${MAX_REPEAT_ITEMS}，已截断`});
      return raw.slice(0, MAX_REPEAT_ITEMS);
    }
    return raw;
  };
  const emptyText = () => {
    if(typeof spec().emptyText === 'string') return spec().emptyText;
    return '暂无条目';
  };
  const cache = new Map<string, RepeatEntry>();
  const entries = createMemo<RepeatEntry[]>(() => {
    ctx.revision();
    const list = items();
    const field = keyField();
    const used = new Map<string, number>();
    const next: RepeatEntry[] = [];
    for(let i = 0; i < list.length; i++) {
      const item = list[i];
      let base: string;
      if(isPlainObject(item) && item[field] !== undefined && item[field] !== null &&
        (typeof item[field] === 'string' || typeof item[field] === 'number')) {
        base = String(item[field]);
      } else {
        base = String(i);
      }
      const count = (used.get(base) ?? 0) + 1;
      used.set(base, count);
      const key = count === 1 ? base : `${base}#${count}`;
      let entry = cache.get(key);
      if(!entry) {
        const [itemAccessor, setItem] = createSignal<any>(item);
        const [indexAccessor, setIndex] = createSignal<number>(i);
        entry = {
          key,
          item: itemAccessor,
          setItem: (value: any) => setItem(() => value),
          index: indexAccessor,
          setIndex: (value: number) => setIndex(value)
        };
        cache.set(key, entry);
      } else {
        entry.setItem(item);
        entry.setIndex(i);
      }
      next.push(entry);
    }
    const nextKeys = new Set(next.map((entry) => entry.key));
    for(const key of [...cache.keys()]) {
      if(!nextKeys.has(key)) cache.delete(key);
    }
    return next;
  });
  onCleanup(() => cache.clear());
  return (
    <div
      class="iui-repeat"
      data-node-id={props.id}
      data-component="Repeat"
      data-component-version={specVersion(spec())}
      data-key-field={keyField()}
      data-item-count={String(entries().length)}
    >
      <Show
        when={entries().length > 0}
        fallback={<div class="iui-repeat__empty" data-role="repeat-empty">{emptyText()}</div>}
      >
        <For each={entries()}>
          {(entry) => {
            const childScope: ScopeProps = {
              item: entry.item,
              index: entry.index,
              key: entry.key
            };
            return (
              <div
                class="iui-repeat__item"
                data-repeat-item="true"
                data-key={entry.key}
                data-index={String(entry.index())}
                data-item-index={String(entry.index())}
              >
                <NodeChildren
                  id={props.id}
                  depth={props.depth}
                  seen={props.seen}
                  scope={childScope}
                />
              </div>
            );
          }}
        </For>
      </Show>
    </div>
  );
}

function IntelligentSurfaceView(props: {controller: A2UISurface}) {
  const [revision, setRevision] = createSignal(props.controller.getRevision());
  const off = props.controller.subscribe(() => setRevision(props.controller.getRevision()));
  onCleanup(off);
  const context: SurfaceContextValue = {controller: props.controller, revision};
  return (
    <SurfaceContext.Provider value={context}>
      <div class="iui-root" data-surface-id={props.controller.surfaceId}>
        <SurfaceNode id="root" depth={0} seen={[]}/>
      </div>
    </SurfaceContext.Provider>
  );
}

/** Mount the Solid surface into the given element; returns the dispose function. */
export function mountIntelligentSurface(controller: A2UISurface, mountEl: HTMLElement): () => void {
  mountEl.replaceChildren();
  const dispose = render(() => <IntelligentSurfaceView controller={controller}/>, mountEl);
  return () => {
    try { dispose(); } catch {}
    try { mountEl.replaceChildren(); } catch {}
  };
}
