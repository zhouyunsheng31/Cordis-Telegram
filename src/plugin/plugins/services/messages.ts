/*
 * Provider plugin: messages (`app.messages`).
 * Depends on network + storage service plugins via Cordis inject.
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_MESSAGES, messagesServiceDefinition} from '../../services/defs';
import {createMessagesService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: messagesServiceDefinition.pluginId,
  name: 'Messages 领域服务',
  version: '0.2.0',
  description: '消息发送/历史/编辑/删除/转发子集（sendText/getHistory/editMessage/deleteMessages 等），懒代理 appMessagesManager。',
  inject: messagesServiceDefinition.inject,
  order: 8,
  tags: ['service', 'app-service', 'domain', 'messages'],
  visibility: 'trusted' as const,
  provides: [APP_MESSAGES],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_MESSAGES, createMessagesService(getRootScope) as any);
}

export const messagesServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
