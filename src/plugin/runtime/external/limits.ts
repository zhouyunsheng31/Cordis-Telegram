import type {ExternalKVQuota, ExternalRuntimeLimits} from '../../sdk/external/types';

export const DEFAULT_EXTERNAL_RUNTIME_LIMITS: ExternalRuntimeLimits = {
  memoryLimitBytes: 8 * 1024 * 1024,
  maxStackBytes: 512 * 1024,
  invocationTimeoutMs: 500,
  commandTimeoutMs: 500,
  rendererTimeoutMs: 300,
  eventTimeoutMs: 300,
  initTimeoutMs: 2000,
  maxMessageBytes: 64 * 1024,
  maxSourceBytes: 256 * 1024,
  maxMessageChars: 4096,
  maxSelectionChars: 4096,
  workerKillGraceMs: 200
};

export const DEFAULT_EXTERNAL_KV_QUOTA: ExternalKVQuota = {
  maxEntries: 64,
  maxKeyBytes: 128,
  maxValueBytes: 4096,
  maxTotalBytes: 16 * 1024
};

export function resolveExternalLimits(partial?: Partial<ExternalRuntimeLimits>): ExternalRuntimeLimits {
  const result = {...DEFAULT_EXTERNAL_RUNTIME_LIMITS};
  if(partial) {
    for(const [key, value] of Object.entries(partial)) {
      if(value === undefined || value === null) continue;
      if(typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        (result as any)[key] = value;
      }
    }
  }
  return result;
}

export function resolveExternalKVQuota(partial?: Partial<ExternalKVQuota>): ExternalKVQuota {
  const result = {...DEFAULT_EXTERNAL_KV_QUOTA};
  if(partial) {
    for(const [key, value] of Object.entries(partial)) {
      if(value === undefined || value === null) continue;
      if(typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        (result as any)[key] = value;
      }
    }
  }
  return result;
}
