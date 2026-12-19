/*
 * Provider plugin: storage (`app.storage`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin} from '../../types';
import {APP_STORAGE, storageServiceDefinition} from '../../services/defs';
import {createStorageServiceProxy} from '../../services/domainServices';

export const manifest = {
  id: storageServiceDefinition.pluginId,
  name: 'Storage 领域服务',
  version: '0.2.0',
  description: '把 localStorage / sessionStorage 以 app.storage 懒服务暴露（get/set/getJSON/local/session）。',
  inject: storageServiceDefinition.inject,
  order: 1,
  tags: ['service', 'app-service', 'domain', 'storage'],
  visibility: 'trusted' as const,
  provides: [APP_STORAGE],
  defaultConfig: {}
};

export function apply(ctx: Context, _config: Record<string, any> = {}): void {
  ctx.provide(APP_STORAGE, createStorageServiceProxy() as any);
}

export const storageServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
