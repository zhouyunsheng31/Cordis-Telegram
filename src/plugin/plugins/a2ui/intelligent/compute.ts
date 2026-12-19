/*
 * Pure local calculations for Intelligent UI components. No network, no model
 * calls: cost/budget derivations and dynamic-list helpers run synchronously
 * in the client and are shared by the Solid renderer and tests.
 */

import {getByPointer, isPlainObject, resolveValue, setByPointer} from '../protocol';

export function round2(value: number): number {
  if(!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Local pure unit-price formula: quantity * unitPrice, rounded to cents. */
export function pricePerUnit(quantity: number, unitPrice: number): number {
  return round2(quantity * unitPrice);
}

export type BudgetItemSpec = {
  key: string;
  label: string;
  path: string;
  unit: string;
  unitPrice: number;
};

export type BudgetItemComputation = BudgetItemSpec & {
  quantity: number;
  cost: number;
};

export type BudgetComputation = {
  items: BudgetItemComputation[];
  total: number;
  budget: number;
  remaining: number;
  over: number;
  isOver: boolean;
  currency: string;
  period: string;
};

function numericValue(value: any): number {
  if(typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if(typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function resolveBudgetItems(spec: Record<string, any>): BudgetItemSpec[] {
  const prices = isPlainObject(spec.pricePerUnit) ? spec.pricePerUnit :
    (isPlainObject(spec.prices) ? spec.prices : {});
  if(Array.isArray(spec.items)) {
    return spec.items
      .filter((item: any) => isPlainObject(item) && typeof item.key === 'string')
      .map((item: any) => ({
        key: item.key,
        label: typeof item.label === 'string' ? item.label : item.key,
        path: typeof item.path === 'string' ? item.path :
          (typeof item.bind === 'string' ? item.bind : `/${item.key}`),
        unit: typeof item.unit === 'string' ? item.unit : '',
        unitPrice: numericValue(item.unitPrice ?? item.price ?? prices[item.key] ?? 0)
      }));
  }
  const bindings = isPlainObject(spec.bindings) ? spec.bindings : {};
  return Object.keys(bindings).filter((key) => typeof bindings[key] === 'string').map((key) => ({
    key,
    label: key,
    path: bindings[key],
    unit: '',
    unitPrice: numericValue(prices[key] ?? 0)
  }));
}

export function computeBudgetSummary(spec: Record<string, any>, dataModel: any): BudgetComputation {
  const items = resolveBudgetItems(spec).map((item) => {
    const rawQuantity = getByPointer(dataModel, item.path);
    const quantity = numericValue(rawQuantity);
    return {
      ...item,
      quantity,
      cost: pricePerUnit(quantity, item.unitPrice)
    };
  });
  const total = round2(items.reduce((sum, item) => sum + item.cost, 0));
  const budget = numericValue(resolveValue(spec.budget, dataModel));
  const remaining = round2(budget - total);
  const over = round2(Math.max(0, total - budget));
  return {
    items,
    total,
    budget,
    remaining,
    over,
    isOver: total > budget,
    currency: typeof spec.currency === 'string' ? spec.currency : '¥',
    period: typeof spec.period === 'string' ? spec.period : ''
  };
}

export function derivedPathsOf(spec: Record<string, any>): Record<string, string> {
  if(isPlainObject(spec.derivedPaths)) {
    const out: Record<string, string> = {};
    for(const key of ['total', 'remaining', 'over', 'overBudget']) {
      if(typeof spec.derivedPaths[key] === 'string') out[key] = spec.derivedPaths[key];
    }
    return out;
  }
  return {};
}

/** Write derived values into the data model where derivedPaths says to. */
export function writeDerivedValues(spec: Record<string, any>, computation: BudgetComputation, dataModel: any): boolean {
  const paths = derivedPathsOf(spec);
  let changed = false;
  const values: Record<string, any> = {
    total: computation.total,
    remaining: computation.remaining,
    over: computation.over,
    overBudget: computation.isOver
  };
  for(const [key, pointer] of Object.entries(paths)) {
    const next = values[key];
    if(next === undefined) continue;
    const current = getByPointer(dataModel, pointer);
    if(current !== next) {
      setByPointer(dataModel, pointer, next);
      changed = true;
    }
  }
  return changed;
}

export function formatMoney(amount: number, currency = '¥'): string {
  const rounded = round2(amount);
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${currency}${text}`;
}

/** Interpolate `{key}` placeholders from a resolved action context. */
export function formatCopyTemplate(template: string, context: Record<string, any>): string {
  return String(template).replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, key) => {
    if(!Object.prototype.hasOwnProperty.call(context, key)) return match;
    const value = context[key];
    if(value === null || value === undefined) return '';
    if(typeof value === 'object') {
      try { return JSON.stringify(value); } catch { return String(value); }
    }
    return String(value);
  });
}

export function cloneListItems(value: any): Array<Record<string, any>> {
  if(!Array.isArray(value)) return [];
  return value.filter((item) => isPlainObject(item)).map((item) => ({...item}));
}

export function nextListItemId(items: Array<Record<string, any>>, prefix = 'item'): string {
  const used = new Set(items.map((item) => String(item?.id ?? '')));
  let max = 0;
  for(const item of items) {
    const id = String(item?.id ?? '');
    const match = new RegExp(`^${prefix}-(\\d+)$`).exec(id);
    if(match) max = Math.max(max, Number(match[1]));
  }
  let candidate = `${prefix}-${max + 1}`;
  let bump = max + 1;
  while(used.has(candidate)) {
    bump += 1;
    candidate = `${prefix}-${bump}`;
  }
  return candidate;
}
