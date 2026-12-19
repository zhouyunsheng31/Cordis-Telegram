/*
 * Provider plugin: account/auth (`app.account`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_ACCOUNT, accountServiceDefinition} from '../../services/defs';
import {createAccountService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: accountServiceDefinition.pluginId,
  name: 'Account 领域服务',
  version: '0.2.0',
  description: '账号身份与授权管理（getMyId/getPremium/AccountTTL/Authorizations），桥接 rootScope + appAccountManager。',
  inject: accountServiceDefinition.inject,
  order: 5,
  tags: ['service', 'app-service', 'domain', 'account'],
  visibility: 'trusted' as const,
  provides: [APP_ACCOUNT],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_ACCOUNT, createAccountService(getRootScope) as any);
}

export const accountServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
