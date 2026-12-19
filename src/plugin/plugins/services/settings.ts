/*
 * Provider plugin: settings (`app.settings`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_SETTINGS, settingsServiceDefinition} from '../../services/defs';
import {createSettingsService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: settingsServiceDefinition.pluginId,
  name: 'Settings 领域服务',
  version: '0.2.0',
  description: '应用设置读写（getAll/getSettings/getState/setByKey），底层复用 appStateManager。',
  inject: settingsServiceDefinition.inject,
  order: 4,
  tags: ['service', 'app-service', 'domain', 'settings'],
  visibility: 'trusted' as const,
  provides: [APP_SETTINGS],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_SETTINGS, createSettingsService(getRootScope) as any);
}

export const settingsServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
