/*
 * Provider plugin: global search (`search.global`).
 */

import type {BuiltinPlugin} from '../../types';
import {APP_CHATS, APP_MESSAGES, APP_USERS} from '../../services/defs';
import {searchServiceDefinition} from '../../services/defs/search';
import {createSearchDomain, normalizeSearchConfig} from '../../domains/search';
import {defineDomainServicePlugin, getInjected} from './plugin';

export const searchPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: searchServiceDefinition,
  name: 'Global Search 域',
  description: '全局搜索查询分类、getSearchType 缓存类型解析、消息/联系人/用户名扇出（局部失败降级）、结果 TTL 缓存与历史持久化（服务 search.global）。',
  order: 42,
  tags: ['search'],
  defaultConfig: normalizeSearchConfig(),
  create: (deps) => createSearchDomain({
    ...deps,
    messages: getInjected(deps.ctx, APP_MESSAGES),
    chats: getInjected(deps.ctx, APP_CHATS),
    users: getInjected(deps.ctx, APP_USERS)
  })
});

export const manifest = searchPlugin.manifest;
export const apply = searchPlugin.component as any;
export const defaultConfig = searchPlugin.defaultConfig;
