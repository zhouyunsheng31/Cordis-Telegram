/*
 * Provider plugin: media download/cache (`media.cache`).
 */

import type {BuiltinPlugin} from '../../types';
import {APP_FILES, APP_STORAGE} from '../../services/defs';
import {mediaServiceDefinition} from '../../services/defs/media';
import {createMediaDomain, normalizeMediaConfig} from '../../domains/media';
import {defineDomainServicePlugin, getInjected} from './plugin';

export const mediaPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: mediaServiceDefinition,
  name: 'Media 缓存与下载域',
  description: '媒体下载选项规划（文档/图片/URL helper）、LRU+TTL 缓存、并发限制、去重与最近下载持久化（服务 media.cache）。',
  order: 40,
  tags: ['media', 'cache'],
  defaultConfig: normalizeMediaConfig(),
  create: (deps) => createMediaDomain({
    ...deps,
    files: getInjected(deps.ctx, APP_FILES)
  })
});

export const manifest = mediaPlugin.manifest;
export const apply = mediaPlugin.component as any;
export const defaultConfig = mediaPlugin.defaultConfig;
