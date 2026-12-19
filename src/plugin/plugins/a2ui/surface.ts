/*
 * Renders one A2UI surface into a DOM container. Adapted from Telegram Plugin
 * Lab's renderer; no user content reaches innerHTML — every property is
 * resolved from the data model and assigned with textContent / DOM APIs.
 */

import {BASIC_CATALOG, CATALOG_ID, PROTOCOL_VERSION} from './catalog';
import {
  cloneJson,
  getByPointer,
  isPlainObject,
  reduceSurface,
  resolveDeep,
  resolveValue,
  setByPointer,
  type ParsedA2UI
} from './protocol';

const MAX_DEPTH = 14;
const MAX_COMPONENTS = 90;
const DECIMAL_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
let surfaceInstanceSeq = 0;

/**
 * Explicit field type declaration in the catalog/manifest. `inputMode` is only
 * a keyboard hint (e.g. showing a numeric keypad) and never changes the type
 * of a value on its own: a postal code like "007" with inputMode="numeric"
 * must stay a string with its leading zeros.
 */
export function isDeclaredNumericField(spec: Record<string, any> | null | undefined): boolean {
  return spec?.valueType === 'number' || spec?.inputType === 'number';
}

/**
 * TextField writes form text into the JSON data model. A field is numeric only
 * when (1) its bound value currently is a JSON number, or (2) the component
 * explicitly declares valueType/inputType "number". Valid decimal input for
 * such a field is stored as a finite JSON number; empty input stays "" and
 * invalid text stays the raw string, so no user input is lost and clearing a
 * numeric field never turns it into 0.
 */
export function coerceTextFieldValue(raw: string, numericIntent: boolean): string | number {
  if(!numericIntent) return raw;
  const trimmed = String(raw ?? '').trim();
  if(!trimmed || !DECIMAL_NUMBER_RE.test(trimmed)) return raw;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : raw;
}

function clampNumber(value: any, fallback: number, min: number, max: number): number {
  const number = Number(value);
  if(!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function textOf(value: any): string {
  if(value === null || value === undefined) return '';
  return String(value);
}

function appendChildren(node: Node, children: any[]): void {
  for(const child of children) {
    if(child === null || child === undefined || child === false) continue;
    if(Array.isArray(child)) appendChildren(node, child);
    else if(typeof child === 'string') node.appendChild(document.createTextNode(child));
    else if(child instanceof Node) node.appendChild(child);
  }
}

function el(tag: string, props: Record<string, any> = {}, ...children: any[]): HTMLElement {
  const node = document.createElement(tag);
  for(const [key, value] of Object.entries(props)) {
    if(value === null || value === undefined || value === false) continue;
    if(key === 'class') node.className = String(value);
    else if(key === 'dataset') {
      for(const [dataKey, dataValue] of Object.entries(value)) {
        if(dataValue !== null && dataValue !== undefined) node.dataset[dataKey] = String(dataValue);
      }
    } else if(key === 'style' && typeof value === 'object') {
      Object.assign(node.style, value);
    } else if(key === 'disabled') {
      (node as HTMLButtonElement).disabled = !!value;
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  appendChildren(node, children);
  return node;
}

export type A2UIActionResult = {
  ok?: boolean;
  emit?: boolean;
  name?: string;
  context?: Record<string, any>;
  reason?: string;
};

export type A2UISurfaceOptions = {
  parsed: ParsedA2UI;
  messageId?: string;
  container: HTMLElement;
  catalog?: Record<string, any>;
  onAction?: (
    surface: A2UISurface,
    name: string,
    context: Record<string, any>,
    meta: Record<string, any>
  ) => A2UIActionResult | void;
};

export class A2UISurface {
  parsed: ParsedA2UI;
  messageId?: string;
  container: HTMLElement;
  catalog: Record<string, any>;
  onAction?: A2UISurfaceOptions['onAction'];
  surfaceId: string;
  catalogId: string | null;
  components: Map<string, any>;
  dataModel: any;
  deleted: boolean;
  supportedCatalog: boolean;
  rootEl: HTMLElement | null = null;
  renderCount = 0;
  instanceId: number;
  private numericFields = new Map<string, boolean>();

  constructor(options: A2UISurfaceOptions) {
    this.parsed = options.parsed;
    this.messageId = options.messageId;
    this.instanceId = ++surfaceInstanceSeq;
    this.container = options.container;
    this.catalog = options.catalog ?? BASIC_CATALOG;
    this.onAction = options.onAction;
    this.surfaceId = options.parsed.surfaceId;

    const reduced = reduceSurface(options.parsed);
    this.catalogId = reduced.catalogId || options.parsed.catalogId || null;
    this.components = reduced.components;
    this.dataModel = reduced.dataModel;
    this.deleted = reduced.deleted;
    this.supportedCatalog = !this.catalogId || this.catalogId === CATALOG_ID;
    this.render();
  }

  render(): void {
    if(!this.container) return;
    this.renderCount = 0;
    this.container.replaceChildren();
    const surface = el('div', {
      class: 'a2ui-surface',
      dataset: {
        surfaceId: this.surfaceId,
        catalogId: this.catalogId || CATALOG_ID,
        protocol: PROTOCOL_VERSION
      }
    });
    this.rootEl = surface;

    const chrome = el(
      'div',
      {class: 'a2ui-chrome'},
      el('span', {class: 'a2ui-mark'}, 'A2UI'),
      el('code', {class: 'a2ui-chrome__id'}, this.surfaceId),
      el('span', {class: 'a2ui-chrome__live'}, el('i'), this.catalogId || CATALOG_ID)
    );
    surface.appendChild(chrome);

    if(this.deleted) {
      surface.appendChild(this.errorCard('Surface 已删除 (deleteSurface)'));
    } else if(!this.supportedCatalog) {
      surface.appendChild(this.errorCard(`未支持的 Catalog：${this.catalogId}（本插件实现 ${CATALOG_ID}）`));
    } else if(!this.components.has('root')) {
      surface.appendChild(this.errorCard('无效 Surface：缺少 id 为 "root" 的根组件'));
    } else {
      const rootNode = this.renderNode('root', 0, new Set());
      if(rootNode) surface.appendChild(el('div', {class: 'a2ui-root'}, rootNode));
    }
    this.container.appendChild(surface);
  }

  update(patch: Record<string, any>): this {
    if(!patch || typeof patch !== 'object') return this;
    for(const [path, value] of Object.entries(patch)) {
      if(path === '' || path === '/') {
        if(isPlainObject(value)) this.dataModel = cloneJson(value);
      } else {
        setByPointer(this.dataModel, path, value);
      }
    }
    this.render();
    return this;
  }

  setData(path: string, value: any): this {
    return this.update({[path]: value});
  }

  getData(path = ''): any {
    return getByPointer(this.dataModel, path);
  }

  triggerAction(name: string, context: Record<string, any> = {}, meta: Record<string, any> = {}): A2UIActionResult {
    if(!name) return {ok: false, emit: false, reason: 'missing-action'};
    if(!this.onAction) return {ok: true, emit: false, context};
    try {
      const result = this.onAction(this, name, context, meta);
      if(result && typeof result === 'object') return result;
      return {ok: true, emit: true, context};
    } catch(error) {
      console.error(`[a2ui] action "${name}" failed`, error);
      return {ok: false, emit: false, reason: String(error)};
    }
  }

  errorCard(message: string): HTMLElement {
    return el('div', {class: 'a2ui-error'}, el('span', {}, '⚠'), el('span', {}, message));
  }

  renderChildren(spec: Record<string, any>, depth: number, seen: Set<string>): Node[] {
    if(!Array.isArray(spec.children)) return [];
    const out: Node[] = [];
    for(const childId of spec.children) {
      if(typeof childId !== 'string') continue;
      if(depth + 1 > MAX_DEPTH) {
        out.push(this.errorCard('组件嵌套超过深度上限'));
        break;
      }
      if(this.renderCount >= MAX_COMPONENTS) {
        out.push(this.errorCard('组件数量超过上限'));
        break;
      }
      const node = this.renderNode(childId, depth + 1, seen);
      if(node) out.push(node);
    }
    return out;
  }

  renderNode(id: string, depth: number, seen: Set<string>): Node | null {
    if(this.renderCount >= MAX_COMPONENTS) return this.errorCard('组件数量超过上限');
    const spec = this.components.get(id);
    if(!spec) return this.errorCard(`缺少子组件：${id}`);
    if(seen.has(id)) return this.errorCard(`检测到循环引用：${id}`);
    const type = spec.component;
    const definition = this.catalog.components[type];
    if(!definition) return this.errorCard(`未注册组件：${String(type)}`);

    this.renderCount += 1;
    const nextSeen = new Set(seen);
    nextSeen.add(id);
    const data = this.dataModel;

    switch(type) {
      case 'Column': {
        const gap = clampNumber(spec.gap, 8, 0, 32);
        return el('div', {
          class: 'a2ui-col',
          dataset: {component: 'Column'},
          style: {gap: `${gap}px`}
        }, this.renderChildren(spec, depth, nextSeen));
      }
      case 'Row': {
        const gap = clampNumber(spec.gap, 8, 0, 32);
        const justify = ['start', 'center', 'between', 'end'].includes(spec.justify) ? spec.justify : 'start';
        return el('div', {
          class: `a2ui-row a2ui-row--${justify}`,
          dataset: {component: 'Row'},
          style: {gap: `${gap}px`}
        }, this.renderChildren(spec, depth, nextSeen));
      }
      case 'Card': {
        const variant = spec.variant === 'soft' ? ' a2ui-card--soft' : '';
        return el('div', {
          class: `a2ui-card${variant}`,
          dataset: {component: 'Card'}
        }, this.renderChildren(spec, depth, nextSeen));
      }
      case 'Heading': {
        const value = textOf(resolveValue(spec.text, data));
        if(!value) return null;
        const level = clampNumber(spec.level, 2, 1, 3);
        return el(`h${level}`, {
          class: 'a2ui-heading',
          dataset: {component: 'Heading'}
        }, value);
      }
      case 'Text': {
        const value = textOf(resolveValue(spec.text, data));
        if(!value) return null;
        const toneValue = resolveValue(spec.tone, data);
        const tone = ['muted', 'accent', 'success', 'warning', 'danger'].includes(toneValue) ? ` a2ui-text--${toneValue}` : '';
        const size = spec.size === 'caption' ? ' a2ui-text--caption' : '';
        return el('div', {
          class: `a2ui-text${tone}${size}${spec.bold ? ' a2ui-text--bold' : ''}${spec.mono ? ' a2ui-text--mono' : ''}`,
          dataset: {component: 'Text'}
        }, value);
      }
      case 'Badge': {
        const value = textOf(resolveValue(spec.text, data));
        if(!value) return null;
        const toneValue = resolveValue(spec.tone, data);
        const tone = ['accent', 'success', 'warning', 'danger'].includes(toneValue) ? ` a2ui-badge--${toneValue}` : '';
        return el('span', {
          class: `a2ui-badge${tone}`,
          dataset: {component: 'Badge'}
        }, value);
      }
      case 'Button': {
        const value = textOf(resolveValue(spec.text, data)) || '继续';
        const rawAction = isPlainObject(spec.action) ? spec.action : null;
        const action = rawAction && isPlainObject(rawAction.event) ? rawAction.event : rawAction;
        const eventName = typeof action?.name === 'string' ? action.name : undefined;
        const variant = ['tonal', 'danger', 'text'].includes(spec.variant) ? spec.variant : 'primary';
        const disabled = Boolean(resolveValue(spec.disabled, data)) || !eventName;
        const button = el('button', {
          type: 'button',
          class: `a2ui-btn a2ui-btn--${variant}`,
          dataset: {action: eventName || 'none', component: 'Button'},
          disabled
        }, value) as HTMLButtonElement;
        button.addEventListener('click', () => {
          if(button.disabled || !eventName) return;
          const context = resolveDeep(action?.context || {}, this.dataModel);
          this.triggerAction(eventName, context, {origin: 'user'});
        });
        return button;
      }
      case 'TextField': {
        const binding = isPlainObject(spec.value) && Object.prototype.hasOwnProperty.call(spec.value, '@path') ?
          spec.value['@path'] as string :
          null;
        let rawValue = binding ? getByPointer(data, binding) : resolveValue(spec.value, data);
        const numericKey = `${id}:${binding ?? ''}`;
        let numericIntent = this.numericFields.get(numericKey);
        if(numericIntent === undefined) {
          numericIntent = typeof rawValue === 'number' || isDeclaredNumericField(spec);
          if(numericIntent) this.numericFields.set(numericKey, true);
        }
        if(binding && numericIntent && typeof rawValue === 'string') {
          const normalized = coerceTextFieldValue(rawValue, true);
          if(typeof normalized === 'number') {
            setByPointer(this.dataModel, binding, normalized);
            rawValue = normalized;
          }
        }
        const inputId = `a2ui-${this.messageId ?? `m${this.instanceId}`}-${id}`;
        const input = el('input', {
          class: 'a2ui-input',
          id: inputId,
          type: 'text',
          placeholder: spec.placeholder || '',
          inputmode: spec.inputMode || null,
          maxlength: spec.maxLength != null ? String(clampNumber(spec.maxLength, 120, 1, 500)) : null,
          autocomplete: 'off',
          spellcheck: 'false',
          disabled: spec.disabled === true,
          'data-bind-path': binding || '',
          'data-field': id
        }) as HTMLInputElement;
        input.value = rawValue === null || rawValue === undefined ? '' : String(rawValue);
        if(binding) {
          const fieldNumericIntent = numericIntent === true;
          input.addEventListener('input', () => {
            setByPointer(this.dataModel, binding, coerceTextFieldValue(input.value, fieldNumericIntent));
          });
        }
        const labelText = spec.label ? el('span', {class: 'a2ui-field__label'}, String(spec.label)) : null;
        return el('label', {
          class: 'a2ui-field',
          for: inputId,
          dataset: {component: 'TextField'}
        }, labelText, input);
      }
      case 'Divider':
        return el('div', {
          class: 'a2ui-divider',
          role: 'separator',
          dataset: {component: 'Divider'}
        });
      case 'Progress': {
        const raw = Number(resolveValue(spec.value, data));
        const value = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
        const label = textOf(resolveValue(spec.label, data));
        const showValue = spec.showValue !== false;
        const head = label || showValue ?
          el('div', {class: 'a2ui-progress__head'},
            el('span', {class: 'a2ui-progress__label'}, label),
            showValue ? el('span', {class: 'a2ui-progress__value'}, `${Math.round(value)}%`) : null) :
          null;
        return el('div', {
          class: 'a2ui-progress',
          role: 'progressbar',
          'aria-valuemin': '0',
          'aria-valuemax': '100',
          'aria-valuenow': String(Math.round(value)),
          'aria-label': label || '进度',
          dataset: {component: 'Progress', progressValue: String(Math.round(value))}
        },
        head,
        el('div', {class: 'a2ui-progress__track'},
          el('div', {class: 'a2ui-progress__fill', style: {width: `${value}%`}})));
      }
      default:
        return this.errorCard(`未实现的组件：${String(type)}`);
    }
  }
}
