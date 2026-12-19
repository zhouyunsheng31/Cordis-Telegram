/*
 * P3a business-domain service definitions (aggregate catalog).
 *
 * Kept separate from the P1 nine core services in `APP_SERVICE_DEFINITIONS`
 * so existing P1 consumers/tests keep their stable catalog while P3a domains
 * follow the same Service Definition / Provider / Consumer pattern.
 */

import type {ServiceVisibility} from '../../types';
import {mediaServiceDefinition, MEDIA_CACHE, type MediaCacheService} from './media';
import {stickersServiceDefinition, STICKER_SETS, type StickerSetsService} from './stickers';
import {searchServiceDefinition, SEARCH_GLOBAL, type SearchGlobalService} from './search';
import {storiesServiceDefinition, STORIES_CORE, type StoriesCoreService} from './stories';
import {callsServiceDefinition, CALLS_CORE, type CallsCoreService} from './calls';
import {notificationsServiceDefinition, NOTIFY_CORE, type NotifyCoreService} from './notifications';
import {draftsServiceDefinition, MSG_DRAFTS, type DraftsService} from './drafts';
import {filtersServiceDefinition, DIALOG_FOLDERS, type DialogFoldersService} from './filters';
import {contactsServiceDefinition, USER_CONTACTS, type ContactsService} from './contacts';

export type DomainServiceDefinition = {
  token: string;
  pluginId: string;
  inject: string[];
  methods: readonly string[];
  visibility: ServiceVisibility;
};

/** All P3a domain service definitions in dependency-friendly order. */
export const DOMAIN_SERVICE_DEFINITIONS: DomainServiceDefinition[] = [
  mediaServiceDefinition,
  stickersServiceDefinition,
  searchServiceDefinition,
  storiesServiceDefinition,
  callsServiceDefinition,
  notificationsServiceDefinition,
  draftsServiceDefinition,
  filtersServiceDefinition,
  contactsServiceDefinition
];

export const DOMAIN_SERVICE_TOKENS: string[] = DOMAIN_SERVICE_DEFINITIONS.map((definition) => definition.token);

export const DOMAIN_SERVICE_PLUGIN_IDS: string[] = DOMAIN_SERVICE_DEFINITIONS.map((definition) => definition.pluginId);

export type DomainServiceMap = {
  [MEDIA_CACHE]: MediaCacheService;
  [STICKER_SETS]: StickerSetsService;
  [SEARCH_GLOBAL]: SearchGlobalService;
  [STORIES_CORE]: StoriesCoreService;
  [CALLS_CORE]: CallsCoreService;
  [NOTIFY_CORE]: NotifyCoreService;
  [MSG_DRAFTS]: DraftsService;
  [DIALOG_FOLDERS]: DialogFoldersService;
  [USER_CONTACTS]: ContactsService;
};

export type DomainServiceToken = keyof DomainServiceMap;
export type DomainServiceOf<K extends DomainServiceToken> = DomainServiceMap[K];

