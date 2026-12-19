/*
 * App Service Definitions — the DSH-style Service Definition layer.
 *
 * Each module exports:
 *   - a token constant (e.g. `APP_MESSAGES = 'app.messages'`),
 *   - a typed capability interface consumed via Cordis `inject`,
 *   - a small definition descriptor (token, provider plugin id, dependencies,
 *     representative methods) used by tests and docs.
 *
 * These files are type + token only (no runtime manager/UI imports), so both
 * providers (`svc.*`) and consumers (`ui.*`, renderers, other services) can
 * depend on them without creating cycles.
 */

export * from './common';
export * from './storage';
export * from './network';
export * from './state';
export * from './settings';
export * from './account';
export * from './users';
export * from './chats';
export * from './messages';
export * from './files';
export * from './media';
export * from './stickers';
export * from './search';
export * from './stories';
export * from './calls';
export * from './notifications';
export * from './drafts';
export * from './filters';
export * from './contacts';
export * from './domains';

import type {ServiceVisibility} from '../../types';
import {storageServiceDefinition, APP_STORAGE, type StorageService} from './storage';
import {networkServiceDefinition, APP_NETWORK, type NetworkService} from './network';
import {stateServiceDefinition, APP_STATE, type StateService} from './state';
import {settingsServiceDefinition, APP_SETTINGS, type SettingsService} from './settings';
import {accountServiceDefinition, APP_ACCOUNT, type AccountService} from './account';
import {usersServiceDefinition, APP_USERS, type UsersService} from './users';
import {chatsServiceDefinition, APP_CHATS, type ChatsService} from './chats';
import {messagesServiceDefinition, APP_MESSAGES, type MessagesService} from './messages';
import {filesServiceDefinition, APP_FILES, type FilesService} from './files';

export type AppServiceDefinition = {
  token: string;
  pluginId: string;
  inject: string[];
  methods: readonly string[];
  visibility: ServiceVisibility;
};

/** All P1 domain service definitions in dependency-friendly order. */
export const APP_SERVICE_DEFINITIONS: AppServiceDefinition[] = [
  storageServiceDefinition,
  networkServiceDefinition,
  stateServiceDefinition,
  settingsServiceDefinition,
  accountServiceDefinition,
  usersServiceDefinition,
  chatsServiceDefinition,
  messagesServiceDefinition,
  filesServiceDefinition
];

export const APP_SERVICE_TOKENS: string[] = APP_SERVICE_DEFINITIONS.map((definition) => definition.token);

export const APP_SERVICE_PLUGIN_IDS: string[] = APP_SERVICE_DEFINITIONS.map((definition) => definition.pluginId);

export type AppServiceMap = {
  [APP_STORAGE]: StorageService;
  [APP_NETWORK]: NetworkService;
  [APP_STATE]: StateService;
  [APP_SETTINGS]: SettingsService;
  [APP_ACCOUNT]: AccountService;
  [APP_USERS]: UsersService;
  [APP_CHATS]: ChatsService;
  [APP_MESSAGES]: MessagesService;
  [APP_FILES]: FilesService;
};

export type AppServiceToken = keyof AppServiceMap;
export type AppServiceOf<K extends AppServiceToken> = AppServiceMap[K];

export * from './fine';
export * from './p5e';
