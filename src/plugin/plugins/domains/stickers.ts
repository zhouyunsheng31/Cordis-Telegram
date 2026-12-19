/*
 * Provider plugin: stickers / emoji (`sticker.sets`).
 */

import type {BuiltinPlugin} from '../../types';
import {stickersServiceDefinition} from '../../services/defs/stickers';
import {createStickersDomain, normalizeStickersConfig} from '../../domains/stickers';
import {defineDomainServicePlugin} from './plugin';

export const stickersPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: stickersServiceDefinition,
  name: 'Stickers / Emoji 域',
  description: '贴纸集类型/添加状态/输入构造 helper、贴纸集缓存、最近/收藏持久化、emoji 与自定义 emoji 搜索（服务 sticker.sets）。',
  order: 41,
  tags: ['stickers', 'emoji'],
  defaultConfig: normalizeStickersConfig(),
  create: (deps) => createStickersDomain(deps)
});

export const manifest = stickersPlugin.manifest;
export const apply = stickersPlugin.component as any;
export const defaultConfig = stickersPlugin.defaultConfig;
