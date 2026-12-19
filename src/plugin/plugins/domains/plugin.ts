/*
 * Shared factory for P3a domain provider plugins.
 *
 * Each domain plugin is a trusted `app-service` provider: it injects its
 * declared core services via Cordis, gets `getRootScope` from the host
 * config, constructs the real domain service from `src/plugin/domains/*`
 * with the injected services, registers dispose on its fiber and provides
 * its Service Definition token.
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import type {DomainServiceDefinition} from '../../services/defs/domains';
import {APP_STORAGE} from '../../services/defs/storage';
import {defaultGetRootScope} from '../../services/serviceUtils';
import type {DomainDeps} from '../../domains/shared';

export function getInjected<T = any>(ctx: any, token: string): T | undefined {
  try {
    return ctx.get(token) as T;
  } catch {
    return undefined;
  }
}

export function emitSessionEvent(ctx: any, event: string, payload?: any): void {
  try {
    if(ctx && typeof ctx.emit === 'function') ctx.emit(event, payload);
  } catch {}
}

export type DomainPluginSpec = {
  definition: DomainServiceDefinition;
  name: string;
  description: string;
  order: number;
  defaultConfig: Record<string, any>;
  tags: string[];
  create: (deps: DomainDeps & {ctx: any}) => any;
};

export function defineDomainServicePlugin(spec: DomainPluginSpec): BuiltinPlugin {
  const {definition} = spec;
  const manifest = {
    id: definition.pluginId,
    name: spec.name,
    version: '0.1.0',
    description: spec.description,
    inject: [...definition.inject],
    order: spec.order,
    tags: ['service', 'app-service', 'domain', ...spec.tags],
    visibility: 'trusted' as const,
    provides: [definition.token],
    defaultConfig: {...spec.defaultConfig}
  };

  function apply(ctx: Context, config: Record<string, any> = {}): void {
    const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
    const storage = getInjected(ctx, APP_STORAGE);
    const service = spec.create({
      ctx,
      getRootScope,
      storage,
      config,
      emit: (event, payload) => emitSessionEvent(ctx, event, payload)
    });
    if(service && typeof service.dispose === 'function') {
      ctx.effect(() => () => service.dispose(), `${manifest.id}:dispose`);
    }
    ctx.provide(definition.token, service);
  }

  return {
    manifest,
    component: {name: manifest.id, inject: manifest.inject, apply},
    defaultConfig: manifest.defaultConfig
  };
}
