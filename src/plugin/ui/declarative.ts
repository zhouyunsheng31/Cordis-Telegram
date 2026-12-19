/*
 * Safe, DOM-only renderer for declarative UI slot contributions.
 *
 * Supported node kinds:
 *   {type: 'text', text}
 *   {type: 'element', tag?, className?, text?, title?, attrs?, children?, action?, payload?}
 *   {type: 'fragment', children?}
 *   {type: 'host', component, props?}  -> calls ctx.hostComponents[component](props, ctx, contribution)
 *
 * The renderer never parses HTML and never executes plugin-supplied code:
 * tags and attributes are allowlisted, text always goes through textContent,
 * and `action` only dispatches a declarative action event through the host.
 */

import type {UISlotContribution, UISlotDeclarativeNode} from './types';

const ALLOWED_TAGS = new Set([
  'span', 'div', 'i', 'b', 'em', 'strong', 'small', 'p', 'section', 'label', 'button', 'br'
]);

const ALLOWED_ATTR_RE = /^(class|className|title|role|dir|tabindex|disabled|type|aria-[a-z0-9-]+|data-[a-z0-9-]+)$/i;
const FORBIDDEN_ATTR_RE = /^on/i;

function isNode(value: any): value is Node {
  return typeof Node !== 'undefined' && value instanceof Node;
}

function appendValue(parent: Node, value: any): void {
  if(value === null || value === undefined || value === false || value === true) return;
  if(Array.isArray(value)) {
    for(const item of value) appendValue(parent, item);
    return;
  }

  if(typeof value === 'string' || typeof value === 'number') {
    parent.appendChild(document.createTextNode(String(value)));
    return;
  }

  if(isNode(value)) {
    parent.appendChild(value);
    return;
  }

  if(typeof value === 'object') {
    if('node' in value) {
      appendValue(parent, value.node);
      return;
    }
  }
}

export function renderDeclarativeNode(
  node: UISlotDeclarativeNode | null | undefined,
  ctx: any,
  contribution: UISlotContribution,
  dispatchAction?: (action: string, payload?: any) => void
): any {
  if(node === null) return null;
  if(node === undefined) return undefined;
  if(!node || typeof node !== 'object' || typeof (node as any).type !== 'string') {
    throw new Error(`Invalid declarative UI node for slot "${contribution.slot}" (${contribution.id})`);
  }

  switch(node.type) {
    case 'text':
      return document.createTextNode(String(node.text ?? ''));

    case 'fragment': {
      const fragment = document.createDocumentFragment();
      for(const child of node.children ?? []) {
        const rendered = renderDeclarativeNode(child, ctx, contribution, dispatchAction);
        appendValue(fragment, rendered);
      }
      return fragment;
    }

    case 'element': {
      const tag = String(node.tag ?? 'span').toLowerCase();
      if(!ALLOWED_TAGS.has(tag)) {
        throw new Error(`Declarative UI tag "${tag}" is not allowed (slot "${contribution.slot}", ${contribution.id})`);
      }

      const element = document.createElement(tag);
      if(node.className) element.className = String(node.className);
      if(node.title !== undefined) element.title = String(node.title);
      if(node.text !== undefined) element.textContent = String(node.text);

      for(const [rawName, rawValue] of Object.entries(node.attrs ?? {})) {
        if(FORBIDDEN_ATTR_RE.test(rawName) || !ALLOWED_ATTR_RE.test(rawName)) continue;
        if(rawValue === undefined || rawValue === null || rawValue === false) continue;
        const name = rawName === 'className' ? 'class' : rawName;
        const value = rawValue === true ? '' : String(rawValue);
        try {
          element.setAttribute(name, value);
        } catch {}
      }

      for(const child of node.children ?? []) {
        const rendered = renderDeclarativeNode(child, ctx, contribution, dispatchAction);
        appendValue(element, rendered);
      }

      if(typeof node.action === 'string' && node.action) {
        const action = node.action;
        const payload = node.payload;
        element.addEventListener('click', (event) => {
          try {
            if(dispatchAction) dispatchAction(action, payload);
            else ctx?.actions?.trigger?.(action, payload, contribution);
          } catch(error) {
            console.error('[tweb-plugins] declarative UI action failed', error);
          }
        });
        if(!element.hasAttribute('role') && tag !== 'button') element.setAttribute('role', 'button');
      }

      return element;
    }

    case 'host': {
      const componentName = String(node.component ?? '');
      const component = ctx?.hostComponents?.[componentName];
      if(typeof component !== 'function') {
        throw new Error(
          `Unknown host UI component "${componentName}" for slot "${contribution.slot}" (${contribution.id})`
        );
      }
      const result = component(node.props ?? {}, ctx, contribution);
      if(result && typeof (result as any).then === 'function') {
        throw new Error(`Async host UI component "${componentName}" is not supported in slot "${contribution.slot}"`);
      }
      return result;
    }

    default:
      throw new Error(`Unknown declarative UI node type "${String((node as any).type)}" in slot "${contribution.slot}"`);
  }
}

export function matchesUISlotWhen(when: any, ctx: any): boolean {
  if(!when || typeof when !== 'object') return true;
  const target = ctx ?? {};
  if(when.equals && typeof when.equals === 'object') {
    for(const [key, expected] of Object.entries(when.equals)) {
      if(target[key] !== expected) return false;
    }
  }
  if(when.notEquals && typeof when.notEquals === 'object') {
    for(const [key, expected] of Object.entries(when.notEquals)) {
      if(target[key] === expected) return false;
    }
  }
  if(Array.isArray(when.exists)) {
    for(const key of when.exists) {
      if(target[key] === undefined || target[key] === null) return false;
    }
  }
  if(Array.isArray(when.truthy)) {
    for(const key of when.truthy) {
      if(!target[key]) return false;
    }
  }
  return true;
}
