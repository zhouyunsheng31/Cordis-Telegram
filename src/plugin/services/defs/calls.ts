/*
 * Service Definition: calls (`calls.core`).
 *
 * P3a domain service over `appCallsManager`: call session state machine
 * (calling/active/ended), duration tracking, persisted recent-call log and
 * preferences, with guarded fallbacks when the manager is absent.
 */

import type {MaybePromise} from './common';

export const CALLS_CORE = 'calls.core' as const;

export interface CallsCoreService {
  startCall(input: Record<string, any>): MaybePromise<Record<string, any>>;
  acceptCall(input: Record<string, any>): MaybePromise<Record<string, any>>;
  hangUp(input: Record<string, any>): MaybePromise<Record<string, any>>;
  saveCall(call: any): MaybePromise<any>;
  getState(): Record<string, any>;
  getDurationMs(now?: number): number;
  formatDuration(ms: number): string;
  getRecentCalls(limit?: number): any[];
  clearRecentCalls(): boolean;
  updateSettings(patch: Record<string, any>): Record<string, any>;
  getStats(): Record<string, any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const callsServiceDefinition = {
  token: CALLS_CORE,
  pluginId: 'svc.calls',
  visibility: 'trusted' as const,
  inject: ['app.settings', 'app.storage'] as string[],
  methods: [
    'startCall', 'acceptCall', 'hangUp', 'saveCall', 'getState',
    'getDurationMs', 'formatDuration', 'getRecentCalls', 'clearRecentCalls',
    'updateSettings', 'getStats', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'calls.core': CallsCoreService;
  }
}
