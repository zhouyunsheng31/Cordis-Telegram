/*
 * A2UI v1.0-shaped wire payload helpers (POC subset).
 * Envelope: { "a2ui": { "version": "v1.0", "surfaceId": "...", "messages": [ ... ] } }
 * Messages: createSurface / updateComponents / updateDataModel / deleteSurface.
 * Also accepts a bare JSON object or a ```a2ui fenced block in a message.
 */

export type A2UIComponent = Record<string, any> & {id?: string; component?: string};

export type ParsedA2UI = {
  surfaceId: string;
  catalogId: string | null;
  version: string | null;
  ops: Array<Record<string, any> & {type: string}>;
  raw: string;
};

export type A2UISurfaceState = {
  surfaceId: string;
  catalogId: string | null;
  components: Map<string, A2UIComponent>;
  dataModel: any;
  deleted: boolean;
};

export function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function cloneJson<T>(value: T): T {
  if(value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

export function stripA2uiFence(text: string): string | null {
  if(typeof text !== 'string') return null;
  const trimmed = text.trim();
  const fence = /^```a2ui[^\n]*\n([\s\S]*?)\n```\s*$/i.exec(trimmed);
  if(fence) return fence[1].trim();
  if(trimmed.startsWith('{')) return trimmed;
  return null;
}

export function parseA2UIPayload(text: string): ParsedA2UI | null {
  const raw = stripA2uiFence(text);
  if(!raw) return null;
  let doc: any;
  try {
    doc = JSON.parse(raw);
  } catch {
    return null;
  }
  if(!isPlainObject(doc)) return null;
  const body = isPlainObject(doc.a2ui) ? doc.a2ui : doc;
  if(!body || typeof body !== 'object') return null;

  const rawMessages: any[] = Array.isArray(body.messages) ? body.messages : [body];
  const ops: Array<Record<string, any> & {type: string}> = [];
  let surfaceId = typeof body.surfaceId === 'string' ? body.surfaceId : null;
  let catalogId = typeof body.catalogId === 'string' ? body.catalogId : null;
  let version = typeof body.version === 'string' ? body.version : null;

  for(const message of rawMessages) {
    if(!isPlainObject(message)) continue;
    if(isPlainObject(message.createSurface)) {
      const op = message.createSurface;
      if(typeof op.surfaceId === 'string' && op.surfaceId) surfaceId ||= op.surfaceId;
      if(typeof op.catalogId === 'string') catalogId ||= op.catalogId;
      ops.push({...op, type: 'createSurface', surfaceId: op.surfaceId || surfaceId});
    } else if(isPlainObject(message.updateComponents)) {
      const op = message.updateComponents;
      if(typeof op.surfaceId === 'string' && op.surfaceId) surfaceId ||= op.surfaceId;
      ops.push({...op, type: 'updateComponents', surfaceId: op.surfaceId || surfaceId});
    } else if(isPlainObject(message.updateDataModel)) {
      const op = message.updateDataModel;
      if(typeof op.surfaceId === 'string' && op.surfaceId) surfaceId ||= op.surfaceId;
      ops.push({...op, type: 'updateDataModel', surfaceId: op.surfaceId || surfaceId});
    } else if(isPlainObject(message.deleteSurface)) {
      const op = message.deleteSurface;
      if(typeof op.surfaceId === 'string' && op.surfaceId) surfaceId ||= op.surfaceId;
      ops.push({...op, type: 'deleteSurface', surfaceId: op.surfaceId || surfaceId});
    }
  }

  if(!surfaceId || ops.length === 0) return null;
  return {surfaceId, catalogId, version, ops, raw};
}

export function componentVersionOf(component: Record<string, any> | null | undefined): number | null {
  if(!component) return null;
  const raw = component.version ?? component.revision;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/** Apply protocol ops onto an existing surface state (mutates state). */
export function applySurfaceOps(state: A2UISurfaceState, ops: Array<Record<string, any> & {type: string}>): A2UISurfaceState {
  for(const op of ops) {
    if(op.type === 'createSurface') {
      if(op.catalogId) state.catalogId = op.catalogId;
      state.deleted = false;
      state.dataModel = isPlainObject(op.dataModel) ? cloneJson(op.dataModel) : {};
      state.components.clear();
      for(const component of Array.isArray(op.components) ? op.components : []) {
        if(isPlainObject(component) && typeof component.id === 'string') {
          state.components.set(component.id, component as A2UIComponent);
        }
      }
    } else if(op.type === 'updateComponents') {
      for(const component of Array.isArray(op.components) ? op.components : []) {
        if(!isPlainObject(component) || typeof component.id !== 'string') continue;
        const previous = state.components.get(component.id);
        const previousVersion = componentVersionOf(previous);
        const incomingVersion = componentVersionOf(component);
        // Component versions are monotonic: an older revision never overwrites a newer one.
        if(previous && previousVersion !== null && incomingVersion !== null && incomingVersion < previousVersion) continue;
        state.components.set(component.id, component as A2UIComponent);
      }
    } else if(op.type === 'updateDataModel') {
      if(!op.path) {
        if(op.value === null) state.dataModel = {};
        else if(isPlainObject(op.value)) state.dataModel = cloneJson(op.value);
      } else {
        setByPointer(state.dataModel, op.path, cloneJson(op.value));
      }
    } else if(op.type === 'deleteSurface') {
      state.components.clear();
      state.dataModel = {};
      state.deleted = true;
    }
  }
  return state;
}

/** Reduce all protocol messages for one surface into the local view model. */
export function reduceSurface(parsed: ParsedA2UI): A2UISurfaceState {
  const state: A2UISurfaceState = {
    surfaceId: parsed.surfaceId,
    catalogId: parsed.catalogId || null,
    components: new Map(),
    dataModel: {},
    deleted: false
  };
  return applySurfaceOps(state, parsed.ops);
}

/** Apply ops for a parsed payload onto a copy of an existing state (incremental merge). */
export function mergeSurfaceState(previous: A2UISurfaceState, parsed: ParsedA2UI): A2UISurfaceState {
  const hasCreateSurface = parsed.ops.some((op) => op.type === 'createSurface');
  if(hasCreateSurface) {
    const reduced = reduceSurface(parsed);
    if(!reduced.catalogId && previous.catalogId) reduced.catalogId = previous.catalogId;
    return reduced;
  }
  const state: A2UISurfaceState = {
    surfaceId: previous.surfaceId,
    catalogId: previous.catalogId,
    components: new Map(previous.components),
    dataModel: cloneJson(previous.dataModel),
    deleted: previous.deleted
  };
  applySurfaceOps(state, parsed.ops);
  if(parsed.catalogId) state.catalogId = parsed.catalogId;
  return state;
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

export function unescapePointer(segment: string): string {
  return String(segment).replace(/~1/g, '/').replace(/~0/g, '~');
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

export function resolveValue(value: any, dataModel: any): any {
  if(Array.isArray(value)) return value.map((item) => resolveValue(item, dataModel));
  if(isPlainObject(value)) {
    if(Object.prototype.hasOwnProperty.call(value, '@path')) return getByPointer(dataModel, value['@path']);
    return value;
  }
  return value;
}

export function resolveDeep(value: any, dataModel: any): any {
  if(Array.isArray(value)) return value.map((item) => resolveDeep(item, dataModel));
  if(isPlainObject(value)) {
    if(Object.prototype.hasOwnProperty.call(value, '@path')) return getByPointer(dataModel, value['@path']);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveDeep(item, dataModel)])
    );
  }
  return value;
}
