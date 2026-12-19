/*
 * Provider plugin: notifications (`notify.core`).
 */

import type {BuiltinPlugin} from '../../types';
import {notificationsServiceDefinition} from '../../services/defs/notifications';
import {createNotificationsDomain, normalizeNotificationsConfig} from '../../domains/notifications';
import {defineDomainServicePlugin} from './plugin';

export const notificationsPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: notificationsServiceDefinition,
  name: 'Notifications 域',
  description: '通知投递决策：当前聊天抑制（isNotificationOfOpenChat）、免打扰时段、重复节流、声音/桌面/角标开关、日志持久化与路由（服务 notify.core）。',
  order: 45,
  tags: ['notifications'],
  defaultConfig: normalizeNotificationsConfig(),
  create: (deps) => createNotificationsDomain(deps)
});

export const manifest = notificationsPlugin.manifest;
export const apply = notificationsPlugin.component as any;
export const defaultConfig = notificationsPlugin.defaultConfig;
