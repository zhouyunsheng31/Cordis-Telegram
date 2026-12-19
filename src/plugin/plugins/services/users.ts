/*
 * Provider plugin: users (`app.users`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_USERS, usersServiceDefinition} from '../../services/defs';
import {createUsersService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: usersServiceDefinition.pluginId,
  name: 'Users 领域服务',
  version: '0.2.0',
  description: '用户资料/联系人/用户名解析（getUser/getUsers/getSelf/resolveUsername 等），懒代理 appUsersManager。',
  inject: usersServiceDefinition.inject,
  order: 6,
  tags: ['service', 'app-service', 'domain', 'users'],
  visibility: 'trusted' as const,
  provides: [APP_USERS],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_USERS, createUsersService(getRootScope) as any);
}

export const usersServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
