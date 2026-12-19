/*
 * P3a domain service: calls (`calls.core`, plugin `svc.calls`).
 *
 * Keeps a lightweight call-session state machine around `appCallsManager`:
 * calling -> active -> ended, duration tracking, mute/speaker defaults,
 * a persisted recent-call log and session events. Calls are guarded so a
 * missing manager degrades to local state tracking instead of throwing.
 */

import type {CallsCoreService} from '../services/defs/calls';
import {
  formatDuration,
  getLocalStorageApi,
  getManager,
  readPersistedList,
  safeCall,
  safeEmit,
  toBoolean,
  toInt,
  writePersistedList,
  type DomainDeps
} from './shared';

export const CALLS_HISTORY_STORAGE_KEY = 'tweb.domain.calls.history';

export type CallsConfig = {
  muteOnJoin: boolean;
  speakerDefault: boolean;
  maxHistory: number;
  historyKey: string;
  persistHistory: boolean;
};

export function normalizeCallsConfig(config: Record<string, any> = {}): CallsConfig {
  return {
    muteOnJoin: toBoolean(config.muteOnJoin, true),
    speakerDefault: toBoolean(config.speakerDefault, false),
    maxHistory: toInt(config.maxHistory, 20, 0, 200),
    historyKey: typeof config.historyKey === 'string' && config.historyKey ? config.historyKey : CALLS_HISTORY_STORAGE_KEY,
    persistHistory: toBoolean(config.persistHistory, true)
  };
}

export function createCallsDomain(deps: DomainDeps): CallsCoreService & {dispose(): void} {
  const config = normalizeCallsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  const settings = {
    muteOnJoin: config.muteOnJoin,
    speakerDefault: config.speakerDefault
  };
  let active: {
    callId: any;
    userId?: any;
    video: boolean;
    state: 'calling' | 'active';
    startedAt: number;
    muted: boolean;
    speaker: boolean;
    direction: 'outgoing' | 'incoming';
  } | undefined;
  let history: any[] = [];
  let historyLoaded = false;
  let errors = 0;
  let lastError: string | undefined;
  let callsStarted = 0;
  let callsEnded = 0;

  const getCallsManager = () => getManager(deps.getRootScope, 'appCallsManager');

  const loadHistory = () => {
    if(historyLoaded) return;
    historyLoaded = true;
    if(!config.persistHistory || config.maxHistory <= 0) return;
    history = readPersistedList<any>(storageApi, config.historyKey, config.maxHistory)
    .filter((entry) => entry && typeof entry === 'object');
  };

  const saveHistory = () => {
    if(!config.persistHistory) return;
    writePersistedList(storageApi, config.historyKey, history, config.maxHistory);
  };

  const snapshot = () => {
    loadHistory();
    return {
      active: active ? {...active} : undefined,
      settings: {...settings},
      historyCount: history.length,
      isActive: !!active,
      durationMs: active && active.state === 'active' ? Math.max(0, now() - active.startedAt) : 0
    };
  };

  const recordEnded = (entry: any) => {
    if(config.maxHistory <= 0) return;
    loadHistory();
    history = [entry, ...history].slice(0, config.maxHistory);
    saveHistory();
  };

  const finalizeActive = (callId: any, extra: Record<string, any> = {}) => {
    if(!active) return undefined;
    if(callId !== undefined && active.callId !== undefined && String(active.callId) !== String(callId)) {
      return undefined;
    }
    const endedAt = now();
    const durationMs = active.state === 'active' ? Math.max(0, endedAt - active.startedAt) : 0;
    const ended = {
      callId: active.callId,
      userId: active.userId,
      video: active.video,
      direction: active.direction,
      startedAt: active.startedAt,
      endedAt,
      durationMs,
      duration: Math.round(durationMs / 1000),
      reason: extra.reason ?? 'hangup'
    };
    active = undefined;
    callsEnded++;
    recordEnded(ended);
    safeEmit(deps.emit, 'session/calls-state', {state: 'ended', ...ended});
    return ended;
  };

  const startCall = async (input: Record<string, any> = {}) => {
    if(active) return {ok: false, reason: 'busy', active: {...active}};
    callsStarted++;
    const callId = input.callId;
    const manager = getCallsManager();
    let managerResult: any;
    if(manager && typeof manager.requestCall === 'function') {
      try {
        managerResult = await manager.requestCall(input.userId, input.protocol, input.g_a_hash, input.video);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
        return {ok: false, reason: 'manager-error', error: lastError};
      }
    } else if(!input.allowLocal) {
      return {ok: false, reason: 'unavailable'};
    }
    const resolvedCallId = input.callId ?? managerResult?.id ?? managerResult?.call?.id ?? `local-call-${now()}`;
    active = {
      callId: resolvedCallId,
      userId: input.userId,
      video: !!input.video,
      state: 'calling',
      startedAt: now(),
      muted: settings.muteOnJoin,
      speaker: settings.speakerDefault,
      direction: 'outgoing'
    };
    safeEmit(deps.emit, 'session/calls-state', {state: 'calling', ...active});
    return {ok: true, callId: resolvedCallId, state: 'calling', result: managerResult};
  };

  const acceptCall = async (input: Record<string, any> = {}) => {
    const callId = input.callId ?? active?.callId;
    if(callId === undefined) return {ok: false, reason: 'no-call'};
    const manager = getCallsManager();
    let managerResult: any;
    if(manager && typeof manager.acceptCall === 'function') {
      try {
        managerResult = await manager.acceptCall(callId, input.protocol, input.g_b, input.video);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
        return {ok: false, reason: 'manager-error', error: lastError};
      }
    } else if(!input.allowLocal) {
      return {ok: false, reason: 'unavailable'};
    }
    if(!active || String(active.callId) !== String(callId)) {
      active = {
        callId,
        userId: input.userId,
        video: !!input.video,
        state: 'active',
        startedAt: now(),
        muted: settings.muteOnJoin,
        speaker: settings.speakerDefault,
        direction: input.direction === 'outgoing' ? 'outgoing' : 'incoming'
      };
    } else {
      active.state = 'active';
      active.startedAt = now();
      if(input.video !== undefined) active.video = !!input.video;
    }
    safeEmit(deps.emit, 'session/calls-state', {state: 'active', ...active});
    return {ok: true, callId, state: 'active', result: managerResult};
  };

  const hangUp = async (input: Record<string, any> = {}) => {
    const callId = input.callId ?? active?.callId;
    if(callId === undefined) return {ok: false, reason: 'no-call'};
    const durationMs = active && active.state === 'active' ? Math.max(0, now() - active.startedAt) : 0;
    const duration = Math.round(durationMs / 1000);
    const reason = input.reason ?? {_: 'phoneCallDiscardReasonHangup'};
    const manager = getCallsManager();
    let managerResult: any;
    if(manager && typeof manager.discardCall === 'function') {
      try {
        managerResult = await manager.discardCall(callId, duration, reason, input.video ?? active?.video);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
        // local state still ends so the UI is never stuck in a call
      }
    }
    const ended = finalizeActive(callId, {reason: reason?._ ?? input.reason ?? 'hangup'});
    return {ok: true, callId, ended: ended ?? undefined, durationMs, duration, result: managerResult};
  };

  const saveCall = async (call: any) => {
    const manager = getCallsManager();
    let managerResult: any;
    if(manager && typeof manager.saveCall === 'function') {
      try {
        managerResult = safeCall(manager, 'saveCall', [call]);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    if(call && typeof call === 'object') {
      if(call._ === 'phoneCallRequested' || call._ === 'phoneCallWaiting') {
        if(!active) {
          active = {
            callId: call.id,
            userId: call.admin_id ?? call.participant_id,
            video: !!call.video,
            state: 'calling',
            startedAt: now(),
            muted: settings.muteOnJoin,
            speaker: settings.speakerDefault,
            direction: call._ === 'phoneCallRequested' ? 'incoming' : 'outgoing'
          };
          safeEmit(deps.emit, 'session/calls-state', {state: 'calling', ...active});
        }
      } else if(call._ === 'phoneCall' || call._ === 'phoneCallAccepted') {
        if(!active || String(active.callId) !== String(call.id)) {
          active = {
            callId: call.id,
            userId: call.admin_id ?? call.participant_id,
            video: !!call.video,
            state: 'active',
            startedAt: now(),
            muted: settings.muteOnJoin,
            speaker: settings.speakerDefault,
            direction: 'incoming'
          };
        } else {
          active.state = 'active';
          if(!active.startedAt) active.startedAt = now();
        }
        safeEmit(deps.emit, 'session/calls-state', {state: 'active', ...active});
      } else if(call._ === 'phoneCallDiscarded') {
        finalizeActive(call.id, {reason: call.reason?._ ?? 'discarded'});
      }
    }
    return managerResult;
  };

  const service: CallsCoreService & {dispose(): void} = {
    startCall,
    acceptCall,
    hangUp,
    saveCall,
    getState: snapshot,
    getDurationMs(nowArg?: number) {
      if(!active || active.state !== 'active') return 0;
      return Math.max(0, (nowArg ?? now()) - active.startedAt);
    },
    formatDuration,
    getRecentCalls(limit?: number) {
      loadHistory();
      const max = typeof limit === 'number' ? Math.max(0, Math.floor(limit)) : history.length;
      return history.slice(0, max).map((entry) => ({...entry}));
    },
    clearRecentCalls() {
      history = [];
      historyLoaded = true;
      if(config.persistHistory) writePersistedList(storageApi, config.historyKey, [], config.maxHistory);
      return true;
    },
    updateSettings(patch: Record<string, any> = {}) {
      if(typeof patch.muteOnJoin === 'boolean') settings.muteOnJoin = patch.muteOnJoin;
      if(typeof patch.speakerDefault === 'boolean') settings.speakerDefault = patch.speakerDefault;
      if(active && typeof patch.muted === 'boolean') active.muted = patch.muted;
      if(active && typeof patch.speaker === 'boolean') active.speaker = patch.speaker;
      safeEmit(deps.emit, 'session/calls-settings', {...settings});
      return {...settings};
    },
    getStats() {
      loadHistory();
      return {
        hasActive: !!active,
        activeState: active?.state,
        durationMs: active && active.state === 'active' ? Math.max(0, now() - active.startedAt) : 0,
        callsStarted,
        callsEnded,
        historyCount: history.length,
        errors,
        lastError,
        settings: {...settings},
        maxHistory: config.maxHistory
      };
    },
    getManager() {
      return getCallsManager();
    },
    isAvailable() {
      return !!getCallsManager();
    },
    dispose() {
      if(config.persistHistory) saveHistory();
    }
  };

  return service;
}
