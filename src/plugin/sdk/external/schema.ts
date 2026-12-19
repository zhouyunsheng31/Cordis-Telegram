/*
 * Strict validator for declarative UI schemas returned/accepted from external
 * plugins. Reuses the P2a declarative node vocabulary (`text` / `element` /
 * `fragment` / `host`) but rejects anything that could smuggle HTML, CSS, DOM,
 * JS callbacks or oversized trees across the sandbox boundary.
 */

import {ExternalRuntimeError} from './errors';
import {isJsonValue, isPlainObject, stringifyWithLimit, utf8ByteLength} from './json';

export const DECLARATIVE_ALLOWED_TAGS: readonly string[] = [
  'span', 'div', 'i', 'b', 'em', 'strong', 'small', 'p', 'section', 'label', 'button', 'br'
];

export const DECLARATIVE_ALLOWED_HOST_COMPONENTS: readonly string[] = ['externalCommandButton'];

export type DeclarativeSchemaLimits = {
  maxDepth: number;
  maxNodes: number;
  maxChildren: number;
  maxStringLength: number;
  maxAttrs: number;
  maxHostProps: number;
  maxPayloadBytes: number;
  maxSchemaBytes: number;
  allowHostComponents: boolean;
  allowedHostComponents: readonly string[];
};

export const DEFAULT_DECLARATIVE_SCHEMA_LIMITS: DeclarativeSchemaLimits = {
  maxDepth: 12,
  maxNodes: 120,
  maxChildren: 32,
  maxStringLength: 4096,
  maxAttrs: 16,
  maxHostProps: 16,
  maxPayloadBytes: 2048,
  maxSchemaBytes: 32768,
  allowHostComponents: false,
  allowedHostComponents: []
};

const ALLOWED_ATTR_RE = /^(class|className|title|role|dir|tabindex|disabled|type|aria-[a-z0-9-]+|data-[a-z0-9-]+)$/i;
const FORBIDDEN_KEY_RE = /^(on[a-z]+|style|css|html|innerHTML|outerHTML|script|render|tokens|handler|callback|component|footer)$/i;
const ACTION_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/;
const CLASS_NAME_RE = /^[\w\s-]{1,128}$/;

const FORBIDDEN_NODE_FIELDS = new Set([
  'html', 'innerHTML', 'outerHTML', 'css', 'style', 'script', 'render', 'handler', 'callback',
  'events', 'listeners', 'url', 'src', 'href', 'eval', 'code'
]);

function fail(message: string): never {
  throw new ExternalRuntimeError('E_INVALID_SCHEMA', message);
}

type ValidationState = {
  nodes: number;
  limits: DeclarativeSchemaLimits;
  allowedHost: Set<string>;
};

function checkString(value: any, field: string, maxLength: number): string {
  if(typeof value !== 'string') fail(`declarative schema field "${field}" must be a string`);
  if(value.length > maxLength) fail(`declarative schema field "${field}" exceeds ${maxLength} characters`);
  return value;
}

function checkNoForbiddenFields(node: Record<string, any>, allowedKeys: Set<string>): void {
  for(const key of Object.keys(node)) {
    if(key.startsWith('on') && key.length > 2) fail(`declarative schema field "${key}" is not allowed`);
    if(FORBIDDEN_NODE_FIELDS.has(key) && !allowedKeys.has(key)) {
      fail(`declarative schema field "${key}" is not allowed`);
    }
  }
}

function validatePayload(payload: any, limits: DeclarativeSchemaLimits, depth: number): void {
  if(payload === undefined) return;
  if(!isJsonValue(payload, limits.maxDepth - depth)) fail('declarative schema payload must be plain JSON data');
  const serialized = stringifyWithLimit(payload, limits.maxPayloadBytes);
  if(!serialized) fail(`declarative schema payload exceeds ${limits.maxPayloadBytes} bytes`);
}

function validateNode(node: any, state: ValidationState, depth: number): void {
  if(depth > state.limits.maxDepth) fail(`declarative schema exceeds max depth ${state.limits.maxDepth}`);
  if(++state.nodes > state.limits.maxNodes) fail(`declarative schema exceeds max nodes ${state.limits.maxNodes}`);
  if(!isPlainObject(node)) fail('declarative schema node must be a plain object');

  const type = node.type;
  if(typeof type !== 'string') fail('declarative schema node needs a string type');

  switch(type) {
    case 'text': {
      const allowed = new Set(['type', 'text']);
      checkNoForbiddenFields(node, allowed);
      for(const key of Object.keys(node)) {
        if(!allowed.has(key) && FORBIDDEN_KEY_RE.test(key)) fail(`declarative schema field "${key}" is not allowed in a text node`);
      }
      if(typeof node.text !== 'string' && typeof node.text !== 'number') fail('text node "text" must be a string');
      const text = String(node.text);
      if(text.length > state.limits.maxStringLength) fail(`text node exceeds ${state.limits.maxStringLength} characters`);
      return;
    }

    case 'fragment': {
      const allowed = new Set(['type', 'children']);
      checkNoForbiddenFields(node, allowed);
      if(node.children !== undefined) {
        if(!Array.isArray(node.children)) fail('fragment "children" must be an array');
        if(node.children.length > state.limits.maxChildren) fail(`fragment exceeds ${state.limits.maxChildren} children`);
        for(const child of node.children) validateNode(child, state, depth + 1);
      }
      return;
    }

    case 'element': {
      const allowed = new Set([
        'type', 'tag', 'className', 'text', 'title', 'attrs', 'children', 'action', 'payload'
      ]);
      checkNoForbiddenFields(node, allowed);
      for(const key of Object.keys(node)) {
        if(FORBIDDEN_KEY_RE.test(key) && !allowed.has(key)) fail(`declarative schema field "${key}" is not allowed`);
        if(key.startsWith('on') && key.length > 2) fail(`declarative schema event handler "${key}" is not allowed`);
      }
      if(node.tag !== undefined) {
        const tag = checkString(node.tag, 'tag', 24).toLowerCase();
        if(!DECLARATIVE_ALLOWED_TAGS.includes(tag)) fail(`declarative schema tag "${tag}" is not allowed`);
      }
      if(node.className !== undefined) {
        const className = checkString(node.className, 'className', 128);
        if(!CLASS_NAME_RE.test(className)) fail('declarative schema className contains invalid characters');
      }
      if(node.title !== undefined) checkString(node.title, 'title', state.limits.maxStringLength);
      if(node.text !== undefined) {
        if(typeof node.text !== 'string' && typeof node.text !== 'number') fail('element "text" must be a string');
        if(String(node.text).length > state.limits.maxStringLength) fail(`element text exceeds ${state.limits.maxStringLength} characters`);
      }
      if(node.attrs !== undefined) {
        if(!isPlainObject(node.attrs)) fail('element "attrs" must be a plain object');
        const entries = Object.entries(node.attrs);
        if(entries.length > state.limits.maxAttrs) fail(`element attrs exceed ${state.limits.maxAttrs} entries`);
        for(const [name, value] of entries) {
          if(!ALLOWED_ATTR_RE.test(name)) fail(`declarative schema attribute "${name}" is not allowed`);
          if(name.toLowerCase().startsWith('on')) fail(`declarative schema event handler "${name}" is not allowed`);
          if(typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
            fail(`declarative schema attribute "${name}" must be a primitive`);
          }
          if(String(value).length > state.limits.maxStringLength) fail(`attribute "${name}" exceeds ${state.limits.maxStringLength} characters`);
        }
      }
      if(node.action !== undefined) {
        const action = checkString(node.action, 'action', 64);
        if(!ACTION_RE.test(action)) fail('declarative schema action id contains invalid characters');
      }
      validatePayload(node.payload, state.limits, depth);
      if(node.children !== undefined) {
        if(!Array.isArray(node.children)) fail('element "children" must be an array');
        if(node.children.length > state.limits.maxChildren) fail(`element exceeds ${state.limits.maxChildren} children`);
        for(const child of node.children) validateNode(child, state, depth + 1);
      }
      return;
    }

    case 'host': {
      if(!state.limits.allowHostComponents) {
        fail('host components are not allowed in plugin-returned declarative schema');
      }
      const allowed = new Set(['type', 'component', 'props']);
      checkNoForbiddenFields(node, allowed);
      const component = checkString(node.component, 'component', 64);
      if(!state.allowedHost.has(component)) {
        fail(`host component "${component}" is not allowed for this slot/schema (allowed: ${[...state.allowedHost].join(', ') || 'none'})`);
      }
      if(node.props !== undefined) {
        if(!isPlainObject(node.props)) fail('host component "props" must be a plain object');
        const entries = Object.entries(node.props);
        if(entries.length > state.limits.maxHostProps) fail(`host component props exceed ${state.limits.maxHostProps} entries`);
        if(!isJsonValue(node.props, 8)) fail('host component props must be plain JSON data');
        const serialized = stringifyWithLimit(node.props, state.limits.maxPayloadBytes);
        if(!serialized) fail(`host component props exceed ${state.limits.maxPayloadBytes} bytes`);
        for(const key of Object.keys(node.props)) {
          if(key.startsWith('on') || FORBIDDEN_NODE_FIELDS.has(key)) fail(`host component prop "${key}" is not allowed`);
        }
      }
      return;
    }

    default:
      fail(`unknown declarative node type "${String(type)}"`);
  }
}

export type ValidateDeclarativeSchemaOptions = Partial<Pick<
  DeclarativeSchemaLimits,
  'maxDepth' | 'maxNodes' | 'maxChildren' | 'maxStringLength' | 'maxAttrs' | 'maxHostProps' |
  'maxPayloadBytes' | 'maxSchemaBytes' | 'allowHostComponents' | 'allowedHostComponents'
>>;

/**
 * Validate a declarative UI schema returned by an external plugin (or declared
 * in its manifest). Throws ExternalRuntimeError(E_INVALID_SCHEMA) on anything
 * outside the safe data vocabulary.
 *
 * `null` is a valid schema (claim the slot / render nothing) and is returned as-is.
 */
export function validateDeclarativeSchema<T = any>(
  schema: T,
  options: ValidateDeclarativeSchemaOptions = {}
): T {
  if(schema === null) return schema;
  if(schema === undefined) fail('declarative schema is missing (use null to claim and render nothing)');

  const limits: DeclarativeSchemaLimits = {
    ...DEFAULT_DECLARATIVE_SCHEMA_LIMITS,
    ...options,
    allowedHostComponents: options.allowedHostComponents ?? DEFAULT_DECLARATIVE_SCHEMA_LIMITS.allowedHostComponents
  };
  const state: ValidationState = {
    nodes: 0,
    limits,
    allowedHost: new Set(limits.allowHostComponents ? limits.allowedHostComponents : [])
  };
  validateNode(schema, state, 0);

  let serialized: string;
  try {
    serialized = JSON.stringify(schema);
  } catch {
    fail('declarative schema is not JSON-serializable');
  }
  if(utf8ByteLength(serialized) > limits.maxSchemaBytes) {
    fail(`declarative schema exceeds ${limits.maxSchemaBytes} bytes`);
  }
  return schema;
}

