/*
 * Provider plugin: app state (`app.state`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_STATE, stateServiceDefinition} from '../../services/defs';
import {createStateService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: stateServiceDefinition.pluginId,
  name: 'State 领域服务',
  version: '0.2.0',
  description: 'appStateManager 状态树懒代理（getState/setByKey/pushToState/updateLocalState）。',
  inject: stateServiceDefinition.inject,
  order: 3,
  tags: ['service', 'app-service', 'domain', 'state'],
  visibility: 'trusted' as const,
  provides: [APP_STATE],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_STATE, createStateService(getRootScope) as any);
}

export const stateServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
