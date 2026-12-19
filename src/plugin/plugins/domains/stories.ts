/*
 * Provider plugin: stories (`stories.core`).
 */

import type {BuiltinPlugin} from '../../types';
import {storiesServiceDefinition} from '../../services/defs/stories';
import {createStoriesDomain, normalizeStoriesConfig} from '../../domains/stories';
import {defineDomainServicePlugin} from './plugin';

export const storiesPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: storiesServiceDefinition,
  name: 'Stories 域',
  description: '故事隐私类型/链接/轮询资格 helper、故事快照缓存、已读记录持久化与未读计算（服务 stories.core）。',
  order: 43,
  tags: ['stories'],
  defaultConfig: normalizeStoriesConfig(),
  create: (deps) => createStoriesDomain(deps)
});

export const manifest = storiesPlugin.manifest;
export const apply = storiesPlugin.component as any;
export const defaultConfig = storiesPlugin.defaultConfig;
