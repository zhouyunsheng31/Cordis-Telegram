/*
 * Service Definition: notifications (`notify.core`).
 *
 * P3a domain service over `appNotificationsManager`: delivery decisions
 * (open-chat suppression through tweb's isNotificationOfOpenChat helper,
 * quiet hours, duplicate throttling, sound/desktop/badge policy), routing
 * and an inspectable decision log.
 */

import type {MaybePromise} from './common';

export const NOTIFY_CORE = 'notify.core' as const;

export interface NotifyCoreService {
  evaluate(notification: Record<string, any>, context?: Record<string, any>): Record<string, any>;
  notify(notification: Record<string, any>, context?: Record<string, any>): MaybePromise<Record<string, any>>;
  record(notification: Record<string, any>, decision: Record<string, any>): Record<string, any>;
  isMuted(peerNotifySettings: any): boolean;
  isPeerLocalMuted(options: Record<string, any>): MaybePromise<boolean>;
  getSettings(peer?: any): MaybePromise<any>;
  getLog(limit?: number): any[];
  clearLog(): boolean;
  resetDedupe(): void;
  updateSettings(patch: Record<string, any>): Record<string, any>;
  getStats(): Record<string, any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const notificationsServiceDefinition = {
  token: NOTIFY_CORE,
  pluginId: 'svc.notifications',
  visibility: 'trusted' as const,
  inject: ['app.settings', 'app.storage'] as string[],
  methods: [
    'evaluate', 'notify', 'record', 'isMuted', 'isPeerLocalMuted', 'getSettings',
    'getLog', 'clearLog', 'resetDedupe', 'updateSettings', 'getStats', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'notify.core': NotifyCoreService;
  }
}
