/*
 * P3a domain service: notifications (`notify.core`, plugin `svc.notifications`).
 *
 * Delivery policy in front of `appNotificationsManager`:
 *  - suppress notifications for the chat a tab currently shows, through
 *    tweb's isNotificationOfOpenChat helper (account/peer/thread/idle aware);
 *  - quiet-hours windows (with optional mention bypass);
 *  - duplicate throttling per account/peer/thread/mid;
 *  - sound/desktop/badge flags from config + per-notification overrides;
 *  - routed delivery, decision log and counters for diagnostics.
 */

import isNotificationOfOpenChat from '@lib/notifications/isNotificationOfOpenChat';
import type {NotifyCoreService} from '../services/defs/notifications';
import {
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

export const NOTIFY_LOG_STORAGE_KEY = 'tweb.domain.notifications.log';

export type NotificationsConfig = {
  sound: boolean;
  desktop: boolean;
  badge: boolean;
  suppressOpenChat: boolean;
  throttleMs: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  mentionsBypassQuietHours: boolean;
  maxLog: number;
  maxDedup: number;
  soundName: string;
  persistLog: boolean;
  logKey: string;
};

export function normalizeNotificationsConfig(config: Record<string, any> = {}): NotificationsConfig {
  return {
    sound: toBoolean(config.sound, true),
    desktop: toBoolean(config.desktop, true),
    badge: toBoolean(config.badge, true),
    suppressOpenChat: toBoolean(config.suppressOpenChat, true),
    throttleMs: toInt(config.throttleMs, 5000, 0, 60 * 60 * 1000),
    quietHoursStart: toInt(config.quietHoursStart, -1, -1, 23),
    quietHoursEnd: toInt(config.quietHoursEnd, -1, -1, 23),
    mentionsBypassQuietHours: toBoolean(config.mentionsBypassQuietHours, true),
    maxLog: toInt(config.maxLog, 50, 0, 500),
    maxDedup: toInt(config.maxDedup, 200, 1, 5000),
    soundName: typeof config.soundName === 'string' && config.soundName ? config.soundName : 'default',
    persistLog: toBoolean(config.persistLog, true),
    logKey: typeof config.logKey === 'string' && config.logKey ? config.logKey : NOTIFY_LOG_STORAGE_KEY
  };
}

function dedupeKey(notification: Record<string, any>): string {
  const parts = [
    notification.accountNumber ?? '',
    notification.peerId ?? '',
    notification.threadId ?? '',
    notification.mid ?? notification.messageId ?? '',
    notification.kind ?? 'message'
  ];
  return parts.join(':');
}

function isInQuietHours(timestamp: number, start: number, end: number): boolean {
  if(start < 0 || end < 0 || start === end) return false;
  const hour = new Date(timestamp).getHours();
  if(start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function summarizeNotification(notification: Record<string, any>) {
  return {
    accountNumber: notification?.accountNumber,
    peerId: notification?.peerId,
    threadId: notification?.threadId,
    mid: notification?.mid ?? notification?.messageId,
    kind: notification?.kind ?? 'message',
    mention: !!notification?.mention
  };
}

export function createNotificationsDomain(deps: DomainDeps): NotifyCoreService & {dispose(): void} {
  const config = normalizeNotificationsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  const settings = {
    sound: config.sound,
    desktop: config.desktop,
    badge: config.badge,
    suppressOpenChat: config.suppressOpenChat,
    throttleMs: config.throttleMs,
    quietHoursStart: config.quietHoursStart,
    quietHoursEnd: config.quietHoursEnd,
    mentionsBypassQuietHours: config.mentionsBypassQuietHours,
    soundName: config.soundName
  };
  const dedupe = new Map<string, number>();
  let dedupeOrder: string[] = [];
  let log: any[] = [];
  let logLoaded = false;
  let delivered = 0;
  let suppressed = 0;
  let throttled = 0;
  let errors = 0;
  let lastError: string | undefined;

  const getNotificationsManager = () => getManager(deps.getRootScope, 'appNotificationsManager');

  const loadLog = () => {
    if(logLoaded) return;
    logLoaded = true;
    if(!config.persistLog || config.maxLog <= 0) return;
    log = readPersistedList<any>(storageApi, config.logKey, config.maxLog)
    .filter((entry) => entry && typeof entry === 'object');
  };

  const saveLog = () => {
    if(!config.persistLog) return;
    writePersistedList(storageApi, config.logKey, log, config.maxLog);
  };

  const rememberDedupe = (key: string, at: number) => {
    if(dedupe.has(key)) dedupeOrder = dedupeOrder.filter((item) => item !== key);
    dedupe.set(key, at);
    dedupeOrder.push(key);
    while(dedupeOrder.length > config.maxDedup) {
      const oldest = dedupeOrder.shift();
      if(oldest !== undefined) dedupe.delete(oldest);
    }
  };

  const evaluate = (notification: Record<string, any>, context: Record<string, any> = {}) => {
    const n = notification && typeof notification === 'object' ? notification : {};
    const timestamp = typeof context.now === 'number' ? context.now :
      (typeof n.timestamp === 'number' ? n.timestamp : now());
    const mention = !!n.mention || !!context.mention;
    const decision = {
      deliver: true,
      reason: 'deliver',
      sound: false,
      desktop: false,
      badge: false,
      muted: false,
      soundName: settings.soundName
    };
    const deny = (reason: string) => {
      decision.deliver = false;
      decision.reason = reason;
      decision.sound = false;
      decision.desktop = false;
      decision.badge = false;
      return decision;
    };

    if(n.muted === true || context.muted === true) {
      decision.muted = true;
      return deny('muted');
    }

    if(settings.suppressOpenChat && context.openChat) {
      try {
        if(isNotificationOfOpenChat(n as any, context.openChat as any)) {
          return deny('open-chat');
        }
      } catch {
        // malformed open-chat context: do not suppress
      }
    }

    if(isInQuietHours(timestamp, settings.quietHoursStart, settings.quietHoursEnd)) {
      if(!(mention && settings.mentionsBypassQuietHours)) {
        return deny('quiet-hours');
      }
    }

    if(settings.throttleMs > 0) {
      const key = dedupeKey(n);
      const previous = dedupe.get(key);
      if(previous !== undefined && timestamp - previous < settings.throttleMs) {
        throttled++;
        return deny('throttled');
      }
    }

    decision.sound = settings.sound && n.silent !== true && context.silent !== true;
    decision.desktop = settings.desktop && n.silent !== true && context.silent !== true;
    decision.badge = settings.badge && n.badge !== false;
    return decision;
  };

  const record = (notification: Record<string, any>, decision: Record<string, any>) => {
    loadLog();
    const timestamp = typeof notification?.timestamp === 'number' ? notification.timestamp : now();
    if(decision.deliver) {
      delivered++;
      rememberDedupe(dedupeKey(notification || {}), timestamp);
    } else {
      suppressed++;
    }
    const entry = {
      at: timestamp,
      notification: summarizeNotification(notification || {}),
      deliver: !!decision.deliver,
      reason: decision.reason,
      sound: !!decision.sound,
      desktop: !!decision.desktop,
      badge: !!decision.badge
    };
    if(config.maxLog > 0) {
      log = [entry, ...log].slice(0, config.maxLog);
      saveLog();
    }
    safeEmit(deps.emit, 'session/notification-decision', entry);
    return entry;
  };

  const notify = async (notification: Record<string, any>, context: Record<string, any> = {}) => {
    const decision = evaluate(notification, context);
    const entry = record(notification, decision);
    let routed = false;
    let error: string | undefined;
    if(decision.deliver) {
      const manager = getNotificationsManager();
      if(manager && typeof manager.routeNotification === 'function') {
        try {
          const payload = notification?.payload ?? notification;
          await manager.routeNotification(notification?.peerId, payload, context.isInitialSync);
          routed = true;
        } catch(caught) {
          errors++;
          error = caught instanceof Error ? caught.message : String(caught);
          lastError = error;
        }
      } else {
        error = 'manager-unavailable';
      }
    }
    return {...decision, ...entry, routed, ...(error ? {error} : {})};
  };

  const service: NotifyCoreService & {dispose(): void} = {
    evaluate,
    notify,
    record,
    isMuted(peerNotifySettings: any) {
      const manager = getNotificationsManager();
      if(manager && typeof manager.isMuted === 'function') {
        try {
          return !!safeCall(manager, 'isMuted', [peerNotifySettings]);
        } catch {}
      }
      if(!peerNotifySettings || typeof peerNotifySettings !== 'object') return false;
      if(peerNotifySettings.silent) return true;
      return typeof peerNotifySettings.mute_until === 'number' &&
        peerNotifySettings.mute_until * 1000 > now();
    },
    async isPeerLocalMuted(options: Record<string, any>) {
      const manager = getNotificationsManager();
      if(manager && typeof manager.isPeerLocalMuted === 'function') {
        try {
          return !!(await safeCall(manager, 'isPeerLocalMuted', [options]));
        } catch(error) {
          errors++;
          lastError = error instanceof Error ? error.message : String(error);
        }
      }
      return false;
    },
    async getSettings(peer?: any) {
      const manager = getNotificationsManager();
      if(!manager) return undefined;
      try {
        if(peer !== undefined && typeof manager.getNotifySettings === 'function') {
          return await safeCall(manager, 'getNotifySettings', [peer]);
        }
        if(typeof manager.getNotifyPeerTypeSettings === 'function') {
          return await safeCall(manager, 'getNotifyPeerTypeSettings', []);
        }
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
      return undefined;
    },
    getLog(limit?: number) {
      loadLog();
      const max = typeof limit === 'number' ? Math.max(0, Math.floor(limit)) : log.length;
      return log.slice(0, max).map((entry) => ({...entry}));
    },
    clearLog() {
      log = [];
      logLoaded = true;
      if(config.persistLog) writePersistedList(storageApi, config.logKey, [], config.maxLog);
      return true;
    },
    resetDedupe() {
      dedupe.clear();
      dedupeOrder = [];
    },
    updateSettings(patch: Record<string, any> = {}) {
      if(typeof patch.sound === 'boolean') settings.sound = patch.sound;
      if(typeof patch.desktop === 'boolean') settings.desktop = patch.desktop;
      if(typeof patch.badge === 'boolean') settings.badge = patch.badge;
      if(typeof patch.suppressOpenChat === 'boolean') settings.suppressOpenChat = patch.suppressOpenChat;
      if(typeof patch.mentionsBypassQuietHours === 'boolean') settings.mentionsBypassQuietHours = patch.mentionsBypassQuietHours;
      if(patch.throttleMs !== undefined) settings.throttleMs = toInt(patch.throttleMs, settings.throttleMs, 0, 60 * 60 * 1000);
      if(patch.quietHoursStart !== undefined) settings.quietHoursStart = toInt(patch.quietHoursStart, settings.quietHoursStart, -1, 23);
      if(patch.quietHoursEnd !== undefined) settings.quietHoursEnd = toInt(patch.quietHoursEnd, settings.quietHoursEnd, -1, 23);
      if(typeof patch.soundName === 'string' && patch.soundName) settings.soundName = patch.soundName;
      return {...settings};
    },
    getStats() {
      loadLog();
      return {
        delivered,
        suppressed,
        throttled,
        errors,
        lastError,
        dedupeSize: dedupe.size,
        logCount: log.length,
        maxLog: config.maxLog,
        maxDedup: config.maxDedup,
        settings: {...settings},
        available: !!getNotificationsManager()
      };
    },
    getManager() {
      return getNotificationsManager();
    },
    isAvailable() {
      return !!getNotificationsManager();
    },
    dispose() {
      if(config.persistLog) saveLog();
    }
  };

  return service;
}
