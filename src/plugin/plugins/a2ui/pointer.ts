/*
 * JSON Pointer / plain-JSON helpers shared by the A2UI protocol, the dynamic
 * value resolver and the local expression engine.
 */

export function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function cloneJson<T>(value: T): T {
  if(value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

export function unescapePointer(segment: string): string {
  return String(segment).replace(/~1/g, '/').replace(/~0/g, '~');
}

export function hasByPointer(obj: any, pointer: string | undefined | null): boolean {
  if(pointer === undefined || pointer === null || pointer === '') return true;
  if(typeof pointer !== 'string' || !pointer.startsWith('/')) return false;
  const keys = pointer.slice(1).split('/').map(unescapePointer);
  let cursor = obj;
  for(const key of keys) {
    if(cursor === null || cursor === undefined || typeof cursor !== 'object') return false;
    if(!(key in cursor)) return false;
    cursor = cursor[key];
  }
  return true;
}

export function getByPointer(obj: any, pointer: string | undefined | null): any {
  if(pointer === undefined || pointer === null || pointer === '') return obj;
  if(typeof pointer !== 'string' || !pointer.startsWith('/')) return undefined;
  return pointer
    .slice(1)
    .split('/')
    .map(unescapePointer)
    .reduce((current, key) => (
      current !== null && current !== undefined && typeof current === 'object' ? current[key] : undefined
    ), obj);
}

export function setByPointer(obj: any, pointer: string, value: any): any {
  if(typeof pointer !== 'string' || !pointer.startsWith('/')) return obj;
  const keys = pointer.slice(1).split('/').map(unescapePointer);
  let cursor = obj;
  for(let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    if(cursor[key] === null || typeof cursor[key] !== 'object') cursor[key] = {};
    cursor = cursor[key];
  }
  const last = keys[keys.length - 1];
  if(value === null || value === undefined) {
    if(Array.isArray(cursor) && last === '-') cursor.pop();
    else delete cursor[last];
  } else if(last === '-' && Array.isArray(cursor)) {
    cursor.push(value);
  } else {
    cursor[last] = value;
  }
  return obj;
}
