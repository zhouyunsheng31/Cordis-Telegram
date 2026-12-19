/*
 * Provider plugin: calls (`calls.core`).
 */

import type {BuiltinPlugin} from '../../types';
import {callsServiceDefinition} from '../../services/defs/calls';
import {createCallsDomain, normalizeCallsConfig} from '../../domains/calls';
import {defineDomainServicePlugin} from './plugin';

export const callsPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: callsServiceDefinition,
  name: 'Calls 域',
  description: '通话状态机（calling/active/ended）、时长统计、静音/扬声器默认值、最近通话持久化与 appCallsManager 桥接（服务 calls.core）。',
  order: 44,
  tags: ['calls'],
  defaultConfig: normalizeCallsConfig(),
  create: (deps) => createCallsDomain(deps)
});

export const manifest = callsPlugin.manifest;
export const apply = callsPlugin.component as any;
export const defaultConfig = callsPlugin.defaultConfig;
