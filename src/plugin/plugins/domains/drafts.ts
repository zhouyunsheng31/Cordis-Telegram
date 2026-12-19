/*
 * Provider plugin: drafts (`msg.drafts`).
 */

import type {BuiltinPlugin} from '../../types';
import {draftsServiceDefinition} from '../../services/defs/drafts';
import {createDraftsDomain, normalizeDraftsConfig} from '../../domains/drafts';
import {defineDomainServicePlugin} from './plugin';

export const draftsPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: draftsServiceDefinition,
  name: 'Drafts 域',
  description: '草稿本地缓存、draftsAreEqual 变更检测、长度限制、防抖自动保存、appDraftsManager 同步与持久化（服务 msg.drafts）。',
  order: 46,
  tags: ['drafts'],
  defaultConfig: normalizeDraftsConfig(),
  create: (deps) => createDraftsDomain(deps)
});

export const manifest = draftsPlugin.manifest;
export const apply = draftsPlugin.component as any;
export const defaultConfig = draftsPlugin.defaultConfig;
