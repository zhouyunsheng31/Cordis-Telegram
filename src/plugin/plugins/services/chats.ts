/*
 * Provider plugin: chats (`app.chats`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_CHATS, chatsServiceDefinition} from '../../services/defs';
import {createChatsService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: chatsServiceDefinition.pluginId,
  name: 'Chats 领域服务',
  version: '0.2.0',
  description: '聊天/频道元数据与生命周期（getChat/hasChat/isChannel/joinChannel/leaveChannel 等），懒代理 appChatsManager。',
  inject: chatsServiceDefinition.inject,
  order: 7,
  tags: ['service', 'app-service', 'domain', 'chats'],
  visibility: 'trusted' as const,
  provides: [APP_CHATS],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_CHATS, createChatsService(getRootScope) as any);
}

export const chatsServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
