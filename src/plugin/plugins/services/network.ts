/*
 * Provider plugin: network (`app.network`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_NETWORK, networkServiceDefinition} from '../../services/defs';
import {createNetworkService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: networkServiceDefinition.pluginId,
  name: 'Network 领域服务',
  version: '0.2.0',
  description: '连接状态与 apiManager/MTProto 基础调用（getConnectionStatus/isOnline/invokeApi）。',
  inject: networkServiceDefinition.inject,
  order: 2,
  tags: ['service', 'app-service', 'domain', 'network'],
  visibility: 'trusted' as const,
  provides: [APP_NETWORK],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_NETWORK, createNetworkService(getRootScope) as any);
}

export const networkServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
