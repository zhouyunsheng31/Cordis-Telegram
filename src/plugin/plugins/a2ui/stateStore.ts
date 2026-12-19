/*
 * Persistent draft store for Intelligent UI surfaces.
 *
 * A surface's local draft is isolated per account / bot / chat / message /
 * surface. M1 always has messageId + surfaceId; peerId/mid/accountId are
 * included when available, so message list scroll-unmount/remount restores
 * the draft without leaking between messages that share a surfaceId.
 *
 * The submitted snapshot is stored separately from the draft (requirement:
 * committed snapshots never overwrite local uncommitted edits).
 */

export type SurfaceScope = {
  accountId?: string | number;
  botId?: string | number;
  peerId?: string | number;
  mid?: string | number;
  messageId?: string;
  surfaceId: string;
};

export type StructuredSubmission = {
  submissionId: string;
  surfaceId: string;
  catalogId?: string | null;
  messageId?: string;
  action: string;
  context: Record<string, any>;
  snapshot: any;
  version: number;
  origin: string;
  at: number;
  /** Dirty paths present in the local draft when this submission was made. */
  dirtyPaths?: string[];
};

export type PersistedSurfaceState = {
  schema: 1;
  surfaceId: string;
  messageId?: string;
  draftModel: any;
  dirtyPaths: string[];
  numericFields?: string[];
  submittedModel?: any;
  lastSubmission?: StructuredSubmission | null;
  updatedAt: number;
};

const STORAGE_PREFIX = 'tweb:intelligent-ui:v1:';
const memoryStore = new Map<string, PersistedSurfaceState>();

function storageAvailable(): Storage | null {
  try {
    if(typeof sessionStorage !== 'undefined' && sessionStorage) {
      const probe = `${STORAGE_PREFIX}__probe__`;
      sessionStorage.setItem(probe, '1');
      sessionStorage.removeItem(probe);
      return sessionStorage;
    }
  } catch {}
  return null;
}

export function buildSurfaceStateKey(scope: SurfaceScope): string {
  const messageId = scope.messageId ??
    (scope.peerId !== undefined && scope.mid !== undefined && scope.peerId !== '' && scope.mid !== '' ?
      `${scope.peerId}:${scope.mid}` : '');
  const parts = [
    scope.accountId ?? 'anon',
    scope.botId ?? 'bot',
    scope.peerId ?? '',
    scope.mid ?? '',
    messageId,
    scope.surfaceId
  ].map((part) => encodeURIComponent(String(part)));
  return `${STORAGE_PREFIX}${parts.join(':')}`;
}

export function loadSurfaceState(key: string): PersistedSurfaceState | undefined {
  const storage = storageAvailable();
  if(storage) {
    try {
      const raw = storage.getItem(key);
      if(!raw) return undefined;
      const parsed = JSON.parse(raw);
      if(parsed && parsed.schema === 1) return parsed as PersistedSurfaceState;
      return undefined;
    } catch {
      return undefined;
    }
  }
  return memoryStore.get(key);
}

export function saveSurfaceState(key: string, state: PersistedSurfaceState): void {
  memoryStore.set(key, state);
  const storage = storageAvailable();
  if(!storage) return;
  try {
    storage.setItem(key, JSON.stringify(state));
  } catch {
    // Quota or private-mode failure: the in-memory copy still covers the
    // mounted lifetime; persistence is best effort.
  }
}

export function clearSurfaceState(key: string): void {
  memoryStore.delete(key);
  const storage = storageAvailable();
  if(!storage) return;
  try {
    storage.removeItem(key);
  } catch {}
}

export function resetSurfaceStateMemoryForTests(): void {
  memoryStore.clear();
}

let submissionSeq = 0;

export function createSubmissionId(): string {
  submissionSeq += 1;
  try {
    const uuid = (globalThis as any).crypto?.randomUUID?.();
    if(typeof uuid === 'string' && uuid) return `sub_${uuid}`;
  } catch {}
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `sub_${stamp}_${submissionSeq}_${random}`;
}
