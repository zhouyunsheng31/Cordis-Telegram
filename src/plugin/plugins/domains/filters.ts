/*
 * Provider plugin: folders / filters (`dialog.folders`).
 */

import type {BuiltinPlugin} from '../../types';
import {APP_CHATS, APP_STATE, APP_USERS} from '../../services/defs';
import {filtersServiceDefinition} from '../../services/defs/filters';
import {createFiltersDomain, normalizeFoldersConfig} from '../../domains/filters';
import {defineDomainServicePlugin, getInjected} from './plugin';

export const filtersPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: filtersServiceDefinition,
  name: 'Folders / Filters 域',
  description: '文件夹标签排序（getFolderTabsOrder）、归档判断、置顶限制类型、会话归属匹配与持久化离线缓存（服务 dialog.folders）。',
  order: 47,
  tags: ['filters', 'folders'],
  defaultConfig: normalizeFoldersConfig(),
  create: (deps) => createFiltersDomain({
    ...deps,
    chats: getInjected(deps.ctx, APP_CHATS),
    state: getInjected(deps.ctx, APP_STATE),
    users: getInjected(deps.ctx, APP_USERS)
  })
});

export const manifest = filtersPlugin.manifest;
export const apply = filtersPlugin.component as any;
export const defaultConfig = filtersPlugin.defaultConfig;
