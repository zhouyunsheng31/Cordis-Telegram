/*
 * Provider plugin: contacts (`user.contacts`).
 */

import type {BuiltinPlugin} from '../../types';
import {contactsServiceDefinition} from '../../services/defs/contacts';
import {createContactsDomain, normalizeContactsConfig} from '../../domains/contacts';
import {defineDomainServicePlugin} from './plugin';

export const contactsPlugin: BuiltinPlugin = defineDomainServicePlugin({
  definition: contactsServiceDefinition,
  name: 'Contacts 域',
  description: '联系人标识解析（@username/t.me/手机号）、缓存+去重解析、联系人搜索与最近联系人持久化（服务 user.contacts）。',
  order: 48,
  tags: ['contacts', 'users'],
  defaultConfig: normalizeContactsConfig(),
  create: (deps) => createContactsDomain(deps)
});

export const manifest = contactsPlugin.manifest;
export const apply = contactsPlugin.component as any;
export const defaultConfig = contactsPlugin.defaultConfig;
