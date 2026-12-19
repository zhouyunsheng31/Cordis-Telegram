import type {JsonValue} from './types';

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined;

export function utf8ByteLength(text: string): number {
  if(textEncoder) return textEncoder.encode(text).length;
  let bytes = 0;
  for(let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if(code < 0x80) bytes += 1;
    else if(code < 0x800) bytes += 2;
    else if(code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function isPlainObject(value: any): value is Record<string, any> {
  if(!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** True for values that survive JSON round-trips as plain data (no cycles/functions/undefined). */
export function isJsonValue(value: any, depthLimit = 32, depth = 0): value is JsonValue {
  if(depth > depthLimit) return false;
  if(value === null) return true;
  const type = typeof value;
  if(type === 'string' || type === 'boolean') return true;
  if(type === 'number') return Number.isFinite(value);
  if(type === 'undefined' || type === 'function' || type === 'symbol' || type === 'bigint') return false;
  if(Array.isArray(value)) {
    for(const item of value) {
      if(!isJsonValue(item, depthLimit, depth + 1)) return false;
    }
    return true;
  }
  if(isPlainObject(value)) {
    for(const [key, item] of Object.entries(value)) {
      if(typeof key !== 'string') return false;
      if(!isJsonValue(item, depthLimit, depth + 1)) return false;
    }
    return true;
  }
  return false;
}

export function cloneJsonValue<T>(value: T): T {
  if(value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

/**
 * Safely stringify a JSON value with a byte-size guard. Returns undefined when
 * the value cannot be serialized or exceeds `maxBytes`.
 */
export function stringifyWithLimit(value: any, maxBytes: number): {json: string; bytes: number} | undefined {
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return undefined;
  }
  if(typeof json !== 'string') return undefined;
  const bytes = utf8ByteLength(json);
  if(bytes > maxBytes) return undefined;
  return {json, bytes};
}

/** Clip a string to a max number of Unicode code points. */
export function clipText(text: any, maxChars: number): {text: string; truncated: boolean} {
  const source = typeof text === 'string' ? text : '';
  if(maxChars <= 0) return {text: '', truncated: source.length > 0};
  let count = 0;
  let index = 0;
  for(const char of source) {
    if(count >= maxChars) return {text: source.slice(0, index), truncated: true};
    count++;
    index += char.length;
  }
  return {text: source, truncated: false};
}
