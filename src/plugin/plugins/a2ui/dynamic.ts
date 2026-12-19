/*
 * Dynamic value resolution for A2UI / Intelligent UI props.
 *
 * Supported dynamic forms (resolved recursively through arrays and objects):
 *   {"@path": "/json/pointer"}  JSON Pointer into the data model
 *   {"@expr": "..."}            safe sandboxed expression (see expr.ts)
 *   {"@item": "field"|"$"|true} Repeat item field or raw item (item scope only)
 *   {"@index": true}            Repeat item index (item scope only)
 *
 * Any invalid expression / missing scope is recorded as a diagnostic and
 * resolves to undefined instead of throwing into the renderer.
 */

import {getByPointer, isPlainObject} from './pointer';
import {evaluateExpression} from './expr';

export type EvalScope = {
  hasItem?: boolean;
  item?: any;
  index?: number;
  key?: string;
};

export type ResolveDiagnostic = {
  kind: 'expr' | 'dynamic';
  message: string;
  expr?: string;
};

export type ResolveOptions = {
  scope?: EvalScope;
  onDiagnostic?: (diagnostic: ResolveDiagnostic) => void;
};

const MAX_RESOLVE_DEPTH = 32;

function report(options: ResolveOptions | undefined, diagnostic: ResolveDiagnostic): void {
  try {
    options?.onDiagnostic?.(diagnostic);
  } catch {}
}

export function resolveItemSelector(item: any, selector: any): any {
  if(selector === undefined || selector === null || selector === true || selector === '$' || selector === '') return item;
  if(item === null || item === undefined) return undefined;
  if(typeof selector !== 'string' && typeof selector !== 'number') return undefined;
  const key = String(selector);
  if(key === '$') return item;
  if(key.startsWith('/')) return getByPointer(item, key);
  if(typeof item !== 'object') {
    if(key === 'length' && typeof item === 'string') return item.length;
    return undefined;
  }
  if(key in item) return (item as any)[key];
  if(key.includes('.')) {
    let cursor: any = item;
    for(const part of key.split('.')) {
      if(cursor === null || cursor === undefined || typeof cursor !== 'object') return undefined;
      cursor = cursor[part];
    }
    return cursor;
  }
  return undefined;
}

function resolveInternal(
  value: any,
  dataModel: any,
  options: ResolveOptions | undefined,
  depth: number
): any {
  if(depth > MAX_RESOLVE_DEPTH) {
    report(options, {kind: 'dynamic', message: '动态值嵌套超过深度上限'});
    return undefined;
  }
  if(Array.isArray(value)) {
    return value.map((item) => resolveInternal(item, dataModel, options, depth + 1));
  }
  if(!isPlainObject(value)) return value;

  const scope = options?.scope;

  if(Object.prototype.hasOwnProperty.call(value, '@expr')) {
    const source = value['@expr'];
    if(typeof source !== 'string') {
      report(options, {kind: 'expr', message: '@expr 必须是字符串'});
      return undefined;
    }
    return evaluateExpression(source, {
      dataModel,
      hasItem: !!scope?.hasItem,
      item: scope?.item,
      index: scope?.index,
      onDiagnostic: (debug) => report(options, {kind: 'expr', message: debug.message, expr: debug.expr})
    });
  }

  if(Object.prototype.hasOwnProperty.call(value, '@path')) {
    const pointer = value['@path'];
    if(typeof pointer !== 'string') {
      report(options, {kind: 'dynamic', message: '@path 必须是字符串'});
      return undefined;
    }
    return getByPointer(dataModel, pointer);
  }

  if(Object.prototype.hasOwnProperty.call(value, '@item')) {
    if(!scope?.hasItem) {
      report(options, {kind: 'dynamic', message: '@item 只能在 Repeat 作用域内使用'});
      return undefined;
    }
    return resolveItemSelector(scope.item, value['@item']);
  }

  if(Object.prototype.hasOwnProperty.call(value, '@index')) {
    if(!scope?.hasItem || scope.index === undefined) {
      report(options, {kind: 'dynamic', message: '@index 只能在 Repeat 作用域内使用'});
      return undefined;
    }
    return scope.index;
  }

  // Plain object: resolve each entry recursively (keeps keys, drops nothing).
  const out: Record<string, any> = {};
  for(const [key, item] of Object.entries(value)) {
    out[key] = resolveInternal(item, dataModel, options, depth + 1);
  }
  return out;
}

/** Resolve a Dynamic prop recursively against dataModel (+ Repeat item scope). */
export function resolveValue(value: any, dataModel: any, options?: ResolveOptions): any {
  return resolveInternal(value, dataModel, options, 0);
}

/** Resolve deep object/array structures (action context, Table rows, ...). */
export function resolveDeep(value: any, dataModel: any, options?: ResolveOptions): any {
  return resolveInternal(value, dataModel, options, 0);
}
