/*
 * Provider plugin: files (`app.files`).
 */

import type {Context} from 'cordis';
import type {BuiltinPlugin, GetRootScope} from '../../types';
import {APP_FILES, filesServiceDefinition} from '../../services/defs';
import {createFilesService} from '../../services/domainServices';
import {defaultGetRootScope} from '../../services/serviceUtils';

export const manifest = {
  id: filesServiceDefinition.pluginId,
  name: 'Files 领域服务',
  version: '0.2.0',
  description: '上传/下载与文档查询（download/downloadMedia/upload/getDoc 等），懒代理 apiFileManager + appDocsManager。',
  inject: filesServiceDefinition.inject,
  order: 9,
  tags: ['service', 'app-service', 'domain', 'files'],
  visibility: 'trusted' as const,
  provides: [APP_FILES],
  defaultConfig: {}
};

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  const getRootScope: GetRootScope = config.getRootScope ?? defaultGetRootScope;
  ctx.provide(APP_FILES, createFilesService(getRootScope) as any);
}

export const filesServicePlugin: BuiltinPlugin = {
  manifest,
  component: {name: manifest.id, inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
