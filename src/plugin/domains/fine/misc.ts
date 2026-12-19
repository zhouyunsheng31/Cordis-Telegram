/*
 * P5a fine domain services: privacy, gifts, bots, inline bots, attach menu,
 * news, payments, text, emoji, theme, shortcuts, settings search, search index.
 *
 * Every service wraps existing pure helpers and adds a guarded, cacheable
 * layer with persisted state where it makes sense (settings-search recents,
 * inline query cache, translation/emoji caches). A missing helper argument
 * never throws into the caller.
 */

import PrivacyType from '@appManagers/utils/privacy/privacyType';
import getPrivacyRulesToKeep from '@appManagers/utils/privacy/getPrivacyRulesToKeep';
import getPrivacyRulesDetails from '@appManagers/utils/privacy/getPrivacyRulesDetails';

import {getCollectibleName} from '@appManagers/utils/gifts/getCollectibleName';
import getStarGiftChannelPeerId from '@appManagers/utils/gifts/getStarGiftChannelPeerId';
import getStarGiftMessageTextDetails from '@appManagers/utils/gifts/getStarGiftMessageTextDetails';
import getStarGiftSendPolicy from '@appManagers/utils/gifts/getStarGiftSendPolicy';
import getUniqueGiftAttributes from '@appManagers/utils/gifts/getUniqueGiftAttributes';
import getWornGiftSlug from '@appManagers/utils/gifts/getWornGiftSlug';
import {inputStarGiftEquals} from '@appManagers/utils/gifts/inputStarGiftEquals';

import canReportBot from '@appManagers/utils/bots/canReportBot';
import hasBotAdminRights from '@appManagers/utils/bots/hasBotAdminRights';
import parseBotAdminRights from '@appManagers/utils/bots/parseBotAdminRights';
import splitBotLinkList from '@appManagers/utils/bots/splitBotLinkList';
import mergeBotAdminRights from '@appManagers/utils/bots/mergeBotAdminRights';
import limitBotAdminRights from '@appManagers/utils/bots/limitBotAdminRights';
import getBotAdminRightsForChat from '@appManagers/utils/bots/getBotAdminRightsForChat';
import getBotExistingAdminRights from '@appManagers/utils/bots/getBotExistingAdminRights';
import getBotAddToChatScope from '@appManagers/utils/bots/getBotAddToChatScope';
import getAddBotToChatAction from '@appManagers/utils/bots/getAddBotToChatAction';
import resolveEphemeralCommand from '@appManagers/utils/bots/resolveEphemeralCommand';
import {BOT_ADMIN_RIGHTS} from '@appManagers/utils/bots/constants';

import canSharePreparedMessageTo from '@appManagers/utils/inlineBots/canSharePreparedMessageTo';
import generateQId from '@appManagers/utils/inlineBots/generateQId';

import attachMenuBotMatchesPeer from '@appManagers/utils/attachMenuBots/attachMenuBotMatchesPeer';
import getAttachMenuBotIcon from '@appManagers/utils/attachMenuBots/getAttachMenuBotIcon';

import groupNewsItems from '@appManagers/utils/news/groupNewsItems';
import isChannelInNews from '@appManagers/utils/chats/isChannelInNews';
import getNewsAlbumKey from '@appManagers/utils/messages/getNewsAlbumKey';

import formatStarsAmount, {starsAmountNanounits} from '@appManagers/utils/payments/formatStarsAmount';
import {getStarsSubscriptionPresentation} from '@appManagers/utils/payments/starsSubscription';
import {getStarsTransactionPresentation, starsTransactionProviders} from '@appManagers/utils/payments/starsTransaction';

import cleanSearchText, {clearBadCharsAndTrim, fixCyrillic, latinizeString} from '@helpers/cleanSearchText';
import cleanUsername from '@helpers/cleanUsername';
import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import parseVcard from '@helpers/parseVcard';
import makeGoogleMapsUrl from '@helpers/makeGoogleMapsUrl';
import getPollCountryName from '@helpers/getPollCountryName';
import sliceMessageEntities from '@helpers/sliceMessageEntities';

import {getEmojiSkinToneVariants, getEmojiSkinToneBase, getEmojiSkinTone} from '@helpers/emojiSkinTone';

import makeColorWallPaper from '@helpers/makeColorWallPaper';
import computeLockColor from '@helpers/computeLockColor';
import {averageColorFromImageSource} from '@helpers/averageColor';
import {getRowIconBackgroundColor, getRowIconBackground} from '@helpers/rowIconBackground';
import {rgbToHsv, hexToRgb, rgbaToHexa} from '@helpers/color';
import {getGradientPixels, GRADIENT_PHASES} from '@helpers/freeformGradient';

import {addShortcutListener} from '@helpers/shortcutListener';

import SearchIndex from '@lib/searchIndex';

import type {
  AttachMenuService,
  BotsUtilService,
  EmojiTextService,
  GiftUtilsService,
  InlineBotsService,
  NewsCoreService,
  PayUtilService,
  PrivacyRulesService,
  SearchIndexService,
  SettingsSearchService,
  TextUtilsService,
  ThemeUtilsService,
  UiShortcutsService
} from '../../services/defs/fine';
import {
  LruTtlCache,
  getLocalStorageApi,
  readPersistedList,
  safeEmit,
  toBoolean,
  toInt,
  writePersistedList,
  type DomainDeps
} from '../shared';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function makeTracker() {
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;
  return {
    track<T>(fn: () => T, fallback: T): T {
      calls++;
      try {
        return fn();
      } catch(error) {
        errors++;
        lastError = errorMessage(error);
        return fallback;
      }
    },
    stats() {
      return {calls, errors, lastError};
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.privacy — privacy.rules                                                 */
/* -------------------------------------------------------------------------- */

export type PrivacyConfig = {defaultType: number};

export function normalizePrivacyConfig(config: Record<string, any> = {}): PrivacyConfig {
  return {defaultType: toInt(config.defaultType, PrivacyType.Contacts, 0, 2)};
}

export function createPrivacyDomain(deps: DomainDeps): PrivacyRulesService & {dispose(): void} {
  const config = normalizePrivacyConfig(deps.config);
  const tracker = makeTracker();
  return {
    privacyType: PrivacyType,
    getPrivacyRulesToKeep(rules, type, edited) {
      return tracker.track(() => getPrivacyRulesToKeep(Array.isArray(rules) ? rules : [], type, edited), []);
    },
    getPrivacyRulesDetails(rules) {
      return tracker.track(() => getPrivacyRulesDetails(Array.isArray(rules) ? rules : []), {
        type: undefined,
        disallowPeers: {users: [], chats: []},
        allowPeers: {users: [], chats: []},
        allowMiniApps: false,
        disallowMiniApps: false,
        allowPremium: false
      });
    },
    normalizeType(value) {
      return tracker.track(() => {
        if(value === PrivacyType.Everybody || value === PrivacyType.Nobody || value === PrivacyType.Contacts) return value;
        if(typeof value === 'string') {
          const lower = value.toLowerCase();
          if(lower === 'everybody' || lower === 'all') return PrivacyType.Everybody;
          if(lower === 'nobody' || lower === 'none') return PrivacyType.Nobody;
          if(lower === 'contacts') return PrivacyType.Contacts;
        }
        return config.defaultType;
      }, config.defaultType);
    },
    summarize(rules) {
      const details = tracker.track(() => getPrivacyRulesDetails(Array.isArray(rules) ? rules : []), undefined);
      if(!details) return {type: undefined, allowCount: 0, disallowCount: 0};
      return {
        type: details.type,
        allowCount: (details.allowPeers?.users?.length ?? 0) + (details.allowPeers?.chats?.length ?? 0),
        disallowCount: (details.disallowPeers?.users?.length ?? 0) + (details.disallowPeers?.chats?.length ?? 0),
        allowMiniApps: !!details.allowMiniApps,
        disallowMiniApps: !!details.disallowMiniApps,
        allowPremium: !!details.allowPremium
      };
    },
    getStats() {
      return tracker.stats();
    },
    isAvailable() {
      return true;
    },
    dispose() {}
  };
}

/* -------------------------------------------------------------------------- */
/* svc.gifts — gift.utils                                                      */
/* -------------------------------------------------------------------------- */

export type GiftsConfig = {maxCacheEntries: number; cacheTtlMs: number};

export function normalizeGiftsConfig(config: Record<string, any> = {}): GiftsConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createGiftsDomain(deps: DomainDeps): GiftUtilsService & {dispose(): void} {
  const config = normalizeGiftsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, string>(config.maxCacheEntries, config.cacheTtlMs, now);
  const tracker = makeTracker();
  return {
    getCollectibleName(gift) {
      return tracker.track(() => getCollectibleName(gift), '') || '';
    },
    getStarGiftChannelPeerId(action) {
      return tracker.track(() => getStarGiftChannelPeerId(action), undefined);
    },
    getStarGiftMessageTextDetails(message, action, myId) {
      return tracker.track(() => getStarGiftMessageTextDetails(message, action, myId), {direction: 'incoming', fromId: undefined});
    },
    getStarGiftSendPolicy(gift, disallowedGifts) {
      return tracker.track(() => getStarGiftSendPolicy(gift, disallowedGifts), {allowed: false, forceUpgrade: false, upgradeAllowed: false});
    },
    getUniqueGiftAttributes(gift) {
      return tracker.track(() => getUniqueGiftAttributes(gift), undefined);
    },
    getWornGiftSlug(emojiStatus) {
      return tracker.track(() => getWornGiftSlug(emojiStatus), undefined);
    },
    inputStarGiftEquals(a, b) {
      return !!tracker.track(() => inputStarGiftEquals(a, b), false);
    },
    updateStarGift(gift, update) {
      return import('@appManagers/utils/gifts/updateStarGift')
      .then((mod) => tracker.track(() => mod.updateStarGift(gift, update), gift))
      .catch((error) => {
        tracker.track(() => { throw error; }, gift);
        return gift;
      });
    },
    getCachedName(gift) {
      const key = `${gift?.id ?? gift?.gift?.id ?? ''}:${gift?.num ?? ''}`;
      const hit = cache.get(key);
      if(hit !== undefined) return hit;
      const name = tracker.track(() => getCollectibleName(gift), '') || '';
      if(name && config.cacheTtlMs > 0) cache.set(key, name);
      return name;
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.bots — bots.util                                                        */
/* -------------------------------------------------------------------------- */

export type BotsConfig = {defaultScope: 'all' | 'groupAdmin' | 'channelAdmin'};

export function normalizeBotsConfig(config: Record<string, any> = {}): BotsConfig {
  return {defaultScope: config.defaultScope === 'groupAdmin' || config.defaultScope === 'channelAdmin' ? config.defaultScope : 'all'};
}

export function createBotsDomain(deps: DomainDeps): BotsUtilService & {dispose(): void} {
  const config = normalizeBotsConfig(deps.config);
  const tracker = makeTracker();
  return {
    canReportBot(peerId, user) {
      return !!tracker.track(() => canReportBot(peerId, user), false);
    },
    hasBotAdminRights(rights) {
      return !!tracker.track(() => hasBotAdminRights(rights), false);
    },
    parseBotAdminRights(value) {
      return tracker.track(() => parseBotAdminRights(value), {_: 'chatAdminRights', pFlags: {}});
    },
    splitBotLinkList(value) {
      return tracker.track(() => splitBotLinkList(String(value ?? '')), []) || [];
    },
    mergeBotAdminRights(a, b) {
      return tracker.track(() => mergeBotAdminRights(a, b), a ?? b);
    },
    limitBotAdminRights(rights, limit) {
      return tracker.track(() => limitBotAdminRights(rights, limit), rights);
    },
    getBotAdminRightsForChat(args) {
      return tracker.track(() => getBotAdminRightsForChat({...args, scope: args?.scope ?? config.defaultScope}), undefined);
    },
    getBotExistingAdminRights(args) {
      return tracker.track(() => (getBotExistingAdminRights as any)(args), undefined);
    },
    getBotAddToChatScope(link, requestedRights) {
      return tracker.track(() => getBotAddToChatScope(link, requestedRights), 'all');
    },
    getAddBotToChatAction(user, userFull) {
      return tracker.track(() => getAddBotToChatAction(user, userFull), undefined);
    },
    resolveEphemeralCommand(text, candidates) {
      return tracker.track(() => resolveEphemeralCommand(text, candidates || []), {state: 'none'});
    },
    botAdminRights: BOT_ADMIN_RIGHTS,
    getStats() {
      return tracker.stats();
    },
    isAvailable() {
      return true;
    },
    dispose() {}
  };
}

/* -------------------------------------------------------------------------- */
/* svc.inline-bots — inline.bots                                               */
/* -------------------------------------------------------------------------- */

export type InlineBotsConfig = {maxQueries: number; persistQueries: boolean; queriesKey: string};

export function normalizeInlineBotsConfig(config: Record<string, any> = {}): InlineBotsConfig {
  return {
    maxQueries: toInt(config.maxQueries, 32, 0, 512),
    persistQueries: toBoolean(config.persistQueries, true),
    queriesKey: typeof config.queriesKey === 'string' && config.queriesKey ? config.queriesKey : 'tweb.domain.inlinebots.queries'
  };
}

export function createInlineBotsDomain(deps: DomainDeps): InlineBotsService & {dispose(): void} {
  const config = normalizeInlineBotsConfig(deps.config);
  const storageApi = getLocalStorageApi(deps.storage);
  const queries = new Map<string, string>();
  const order: string[] = [];
  let loaded = false;
  const tracker = makeTracker();

  const load = () => {
    if(loaded) return;
    loaded = true;
    if(!config.persistQueries) return;
    const list = readPersistedList<any>(storageApi, config.queriesKey, config.maxQueries);
    for(const entry of list) {
      if(entry && typeof entry.qid === 'string' && typeof entry.query === 'string') {
        queries.set(entry.qid, entry.query);
        order.push(entry.qid);
      }
    }
  };

  const save = () => {
    if(!config.persistQueries) return;
    writePersistedList(storageApi, config.queriesKey, order.map((qid) => ({qid, query: queries.get(qid)})), config.maxQueries);
  };

  return {
    canSharePreparedMessageTo(peer, botId, available) {
      return !!tracker.track(() => canSharePreparedMessageTo(peer, botId, available), false);
    },
    generateQId(queryId, resultId) {
      return tracker.track(() => String(generateQId(queryId, resultId)), `${String(queryId)}:${String(resultId)}`);
    },
    parseQId(qid) {
      return tracker.track(() => {
        const raw = String(qid ?? '');
        const index = raw.lastIndexOf('_');
        if(index === -1) return undefined;
        return {queryId: raw.slice(0, index), resultId: raw.slice(index + 1)};
      }, undefined);
    },
    rememberQuery(queryId, query) {
      load();
      const key = String(queryId);
      if(!queries.has(key)) order.unshift(key);
      queries.set(key, String(query ?? ''));
      while(order.length > config.maxQueries) {
        const removed = order.pop();
        if(removed !== undefined) queries.delete(removed);
      }
      save();
      safeEmit(deps.emit, 'session/inline-query', {queryId: key});
    },
    getQuery(queryId) {
      load();
      return queries.get(String(queryId));
    },
    clearQueries() {
      queries.clear();
      order.length = 0;
      loaded = true;
      if(config.persistQueries) storageApi.remove(config.queriesKey);
    },
    getStats() {
      return {...tracker.stats(), queries: queries.size};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      if(config.persistQueries) save();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.attach-menu — attach.menu                                               */
/* -------------------------------------------------------------------------- */

export type AttachMenuConfig = {cacheTtlMs: number; maxCacheEntries: number};

export function normalizeAttachMenuConfig(config: Record<string, any> = {}): AttachMenuConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 512)
  };
}

export function createAttachMenuDomain(deps: DomainDeps): AttachMenuService & {dispose(): void} {
  const config = normalizeAttachMenuConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const tracker = makeTracker();

  const iconFor = (attachMenuBot: any) => {
    const key = String(attachMenuBot?.bot_id ?? '');
    const hit = cache.get(key);
    if(hit !== undefined) return hit;
    const icon = tracker.track(() => getAttachMenuBotIcon(attachMenuBot), undefined);
    if(icon !== undefined && config.cacheTtlMs > 0) cache.set(key, icon);
    return icon;
  };

  return {
    attachMenuBotMatchesPeer(attachMenuBot, chat) {
      return !!tracker.track(() => attachMenuBotMatchesPeer(attachMenuBot, chat), false);
    },
    getAttachMenuBotIcon(attachMenuBot) {
      return iconFor(attachMenuBot);
    },
    filterBotsForPeer(bots, chat) {
      if(!Array.isArray(bots)) return [];
      return tracker.track(() => bots.filter((bot) => attachMenuBotMatchesPeer(bot, chat)), []);
    },
    getCachedIcon(botId) {
      return cache.get(String(botId));
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.news — news.core                                                        */
/* -------------------------------------------------------------------------- */

export type NewsConfig = {maxGroups: number};

export function normalizeNewsConfig(config: Record<string, any> = {}): NewsConfig {
  return {maxGroups: toInt(config.maxGroups, 200, 1, 5000)};
}

export function createNewsDomain(deps: DomainDeps): NewsCoreService & {dispose(): void} {
  const config = normalizeNewsConfig(deps.config);
  const tracker = makeTracker();
  return {
    groupNewsItems(options) {
      return tracker.track(() => groupNewsItems(options), undefined);
    },
    isChannelInNews(chat) {
      return !!tracker.track(() => isChannelInNews(chat), false);
    },
    getNewsAlbumKey(messageOrPeerId, groupedId) {
      if(typeof messageOrPeerId === 'object' && messageOrPeerId !== null) {
        return tracker.track(() => getNewsAlbumKey(messageOrPeerId.peerId, messageOrPeerId.grouped_id), undefined);
      }
      return tracker.track(() => getNewsAlbumKey(messageOrPeerId, groupedId), undefined);
    },
    group(items, options = {}) {
      const keyOf = options.keyOf ?? ((message: any) => String(message?.mid ?? message?.id ?? message));
      const albumOf = options.albumOf ?? ((message: any) => message?.grouped_id !== undefined ? String(message.grouped_id) : undefined);
      const byMessage = new Map<string, number>();
      const byAlbum = new Map<string, number>();
      const groups: any[][] = [];
      const add = (groupIndex: number, message: any) => {
        if(!groups[groupIndex]) groups[groupIndex] = [];
        groups[groupIndex].push(message);
      };
      tracker.track(() => groupNewsItems<any[], number>({
        items: Array.isArray(items) ? items.slice(0, config.maxGroups) : [],
        grouping: {byMessage, byAlbum},
        keyOf,
        albumOf,
        make: (index) => {
          groups[index] = [];
          return index;
        },
        add
      }), undefined);
      const byMessageRecord: Record<string, number> = {};
      for(const [key, value] of byMessage) byMessageRecord[key] = value;
      const byAlbumRecord: Record<string, number> = {};
      for(const [key, value] of byAlbum) byAlbumRecord[key] = value;
      return {groups, byMessage: byMessageRecord, byAlbum: byAlbumRecord};
    },
    getStats() {
      return tracker.stats();
    },
    isAvailable() {
      return true;
    },
    dispose() {}
  };
}

/* -------------------------------------------------------------------------- */
/* svc.payments — pay.util                                                     */
/* -------------------------------------------------------------------------- */

export type PayConfig = {maxCacheEntries: number; cacheTtlMs: number};

export function normalizePayConfig(config: Record<string, any> = {}): PayConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 60 * 60 * 1000)
  };
}

export function createPayDomain(deps: DomainDeps): PayUtilService & {dispose(): void} {
  const config = normalizePayConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const tracker = makeTracker();
  return {
    formatStarsAmount(amount, ton = false) {
      return tracker.track(() => formatStarsAmount(amount, ton as boolean), undefined);
    },
    starsAmountNanounits(amount) {
      return tracker.track(() => starsAmountNanounits(amount), undefined);
    },
    getStarsSubscriptionPresentation(subscription, at, business) {
      const key = `sub:${subscription?.id ?? subscription?.until_date ?? ''}:${at}:${business ? 1 : 0}`;
      const hit = cache.get(key);
      if(hit !== undefined) return hit;
      const value = tracker.track(() => getStarsSubscriptionPresentation(subscription, at, business), undefined);
      if(value && config.cacheTtlMs > 0) cache.set(key, value);
      return value;
    },
    getStarsTransactionPresentation(transaction) {
      return tracker.track(() => getStarsTransactionPresentation(transaction), undefined);
    },
    providers: starsTransactionProviders,
    getCachedPresentation(key) {
      return cache.get(String(key));
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.text-utils — text.utils                                                 */
/* -------------------------------------------------------------------------- */

export type TextUtilsConfig = {latinizeSearch: boolean; defaultPhoneCountry: string};

export function normalizeTextUtilsConfig(config: Record<string, any> = {}): TextUtilsConfig {
  return {
    latinizeSearch: toBoolean(config.latinizeSearch, true),
    defaultPhoneCountry: typeof config.defaultPhoneCountry === 'string' ? config.defaultPhoneCountry : ''
  };
}

export function createTextUtilsDomain(deps: DomainDeps): TextUtilsService & {dispose(): void} {
  const config = normalizeTextUtilsConfig(deps.config);
  const tracker = makeTracker();
  return {
    cleanUsername(username) {
      return tracker.track(() => cleanUsername(String(username ?? '')), '') || '';
    },
    clearBadCharsAndTrim(text) {
      return tracker.track(() => clearBadCharsAndTrim(String(text ?? '')), '') || '';
    },
    fixCyrillic(text) {
      return tracker.track(() => fixCyrillic(String(text ?? '')), String(text ?? '')) || '';
    },
    latinizeString(text) {
      return tracker.track(() => latinizeString(String(text ?? '')), String(text ?? '')) || '';
    },
    formatPhoneNumber(phone, options) {
      return tracker.track(() => formatPhoneNumber(String(phone ?? ''), options), {formatted: String(phone ?? ''), country: undefined, code: undefined, leftPattern: ''});
    },
    parseVcard(text) {
      return tracker.track(() => parseVcard(String(text ?? '')), []) || [];
    },
    makeGoogleMapsUrl(geo) {
      return tracker.track(() => makeGoogleMapsUrl(geo), '') || '';
    },
    getPollCountryName(iso2) {
      return tracker.track(() => getPollCountryName(String(iso2 ?? '')), undefined);
    },
    prepareTextWithEntitiesForCopying(...args) {
      return import('@helpers/prepareTextWithEntitiesForCopying')
      .then((mod: any): any => tracker.track(() => (mod.default as any)(...args), undefined))
      .catch((): any => undefined);
    },
    getCopiedTextWithEntities(root) {
      return import('@helpers/prepareTextWithEntitiesForCopying')
      .then((mod: any): any => tracker.track(() => mod.getCopiedTextWithEntities(root), undefined))
      .catch((): any => undefined);
    },
    sliceMessageEntities(entities, offset, length) {
      return tracker.track(() => sliceMessageEntities(entities || [], offset, length), []) || [];
    },
    getStats() {
      return {...tracker.stats(), searchText: typeof cleanSearchText === 'function', latinizeSearch: config.latinizeSearch};
    },
    isAvailable() {
      return true;
    },
    dispose() {}
  };
}

/* -------------------------------------------------------------------------- */
/* svc.emoji-text — emoji.text                                                 */
/* -------------------------------------------------------------------------- */

export type EmojiTextConfig = {maxCacheEntries: number; cacheTtlMs: number};

export function normalizeEmojiTextConfig(config: Record<string, any> = {}): EmojiTextConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 128, 0, 2048),
    cacheTtlMs: toInt(config.cacheTtlMs, 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createEmojiTextDomain(deps: DomainDeps): EmojiTextService & {dispose(): void} {
  const config = normalizeEmojiTextConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const tracker = makeTracker();

  const variantsFor = (emoji: string) => {
    const key = String(emoji ?? '');
    const hit = cache.get(key);
    if(hit !== undefined || cache.has(key)) return hit;
    const value = tracker.track(() => getEmojiSkinToneVariants(key), undefined);
    if(config.cacheTtlMs > 0) cache.set(key, value ?? null);
    return value;
  };

  return {
    getEmojiSkinToneVariants(emoji) {
      return variantsFor(emoji);
    },
    getEmojiSkinToneBase(emoji) {
      return tracker.track(() => getEmojiSkinToneBase(String(emoji ?? '')), String(emoji ?? '')) || '';
    },
    getEmojiSkinTone(emoji) {
      return tracker.track(() => getEmojiSkinTone(String(emoji ?? '')), 0) ?? 0;
    },
    isEmojiWithSkinTone(emoji) {
      return !!tracker.track(() => getEmojiSkinTone(String(emoji ?? '')) !== 0, false);
    },
    stripSkinTone(emoji) {
      return tracker.track(() => getEmojiSkinToneBase(String(emoji ?? '')), String(emoji ?? '')) || '';
    },
    getCachedVariants(emoji) {
      return cache.get(String(emoji ?? ''));
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.theme-utils — theme.utils                                               */
/* -------------------------------------------------------------------------- */

export type ThemeUtilsConfig = {maxCacheEntries: number; cacheTtlMs: number};

export function normalizeThemeUtilsConfig(config: Record<string, any> = {}): ThemeUtilsConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 5 * 60 * 1000, 0, 24 * 60 * 60 * 1000)
  };
}

export function createThemeUtilsDomain(deps: DomainDeps): ThemeUtilsService & {dispose(): void} {
  const config = normalizeThemeUtilsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  const tracker = makeTracker();
  return {
    makeColorWallPaper(color) {
      return tracker.track(() => makeColorWallPaper(color), undefined);
    },
    computeLockColor(source, dpr) {
      return tracker.track(() => computeLockColor(source, dpr), undefined);
    },
    averageColorFromImageSource(source, width, height) {
      return tracker.track(() => averageColorFromImageSource(source, width, height), undefined);
    },
    getRowIconBackgroundColor(icon) {
      return tracker.track(() => getRowIconBackgroundColor(icon), undefined);
    },
    getRowIconBackground(color) {
      return tracker.track(() => getRowIconBackground(color), undefined);
    },
    rgbToHsv(r, g, b) {
      return tracker.track(() => rgbToHsv(r, g, b), [0, 0, 0]);
    },
    freeformGradient(seed, size) {
      return tracker.track(() => getGradientPixels(seed, size), undefined);
    },
    gradientPhases() {
      return tracker.track(() => GRADIENT_PHASES, 0);
    },
    getCachedColor(key) {
      return cache.get(String(key));
    },
    clearCache() {
      cache.clear();
    },
    getStats() {
      return {...tracker.stats(), cache: cache.stats(), hexHelpers: typeof hexToRgb === 'function' && typeof rgbaToHexa === 'function'};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      cache.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.shortcuts — ui.shortcuts                                                */
/* -------------------------------------------------------------------------- */

export type ShortcutsConfig = {enableGlobal: boolean; preventByDefault: boolean};

export function normalizeShortcutsConfig(config: Record<string, any> = {}): ShortcutsConfig {
  return {
    enableGlobal: toBoolean(config.enableGlobal, true),
    preventByDefault: toBoolean(config.preventByDefault, true)
  };
}

function normalizeKeyName(key: string): string {
  return String(key ?? '').trim().toLowerCase();
}

export function createShortcutsDomain(deps: DomainDeps): UiShortcutsService & {dispose(): void} {
  const config = normalizeShortcutsConfig(deps.config);
  const registered = new Map<string, {callback: (event: KeyboardEvent) => void; dispose: () => void}>();
  const tracker = makeTracker();

  const parseCombo = (combo: string) => String(combo ?? '').toLowerCase().split('+').map((part) => part.trim()).filter(Boolean);

  const matchesCombo = (event: KeyboardEvent, combo: string) => {
    const keys = parseCombo(combo);
    if(!keys.length) return false;
    for(const key of keys) {
      let matched = false;
      if(key === 'mod') matched = event.ctrlKey || event.metaKey;
      else if(key === 'ctrl') matched = event.ctrlKey;
      else if(key === 'shift') matched = event.shiftKey;
      else if(key === 'alt') matched = event.altKey;
      else if(key === 'meta') matched = event.metaKey;
      else if(key === 'anymeta') matched = event.ctrlKey || event.shiftKey || event.altKey || event.metaKey;
      else matched = (event.key || '').toLowerCase() === key || (event.code || '').toLowerCase() === key;
      if(!matched) return false;
    }
    return true;
  };

  return {
    addShortcutListener(combos, callback, preventByDefault) {
      return tracker.track(
        () => addShortcutListener(combos, callback, preventByDefault ?? config.preventByDefault),
        () => {}
      ) || (() => {});
    },
    normalizeCombo(combo) {
      return tracker.track(() => {
        const parts = parseCombo(combo);
        const mods = parts.filter((part) => ['ctrl', 'shift', 'alt', 'meta', 'mod', 'anymeta'].includes(part));
        const keys = parts.filter((part) => !mods.includes(part));
        const ordered = ['ctrl', 'shift', 'alt', 'meta', 'mod', 'anymeta'].filter((mod) => mods.includes(mod));
        return [...ordered, ...keys.sort()].join('+');
      }, normalizeKeyName(combo));
    },
    parseCombo,
    matchesCombo(event, combo) {
      return !!tracker.track(() => matchesCombo(event, combo), false);
    },
    findConflict(combo, existing) {
      const normalized = tracker.track(() => {
        const parts = parseCombo(combo).sort();
        return parts.join('+');
      }, '');
      if(!normalized) return undefined;
      const list = Array.isArray(existing) ? existing : [];
      for(const item of list) {
        const parts = parseCombo(item).sort().join('+');
        if(parts === normalized) return item;
      }
      return undefined;
    },
    register(combo, callback) {
      if(registered.has(combo)) return () => {};
      const dispose = config.enableGlobal && typeof document !== 'undefined' ?
        tracker.track(() => addShortcutListener([combo], (matched, event) => callback(event), config.preventByDefault), () => {}) || (() => {}) :
        () => {};
      const entry = {
        callback,
        dispose: () => {
          try {
            dispose();
          } catch {}
        }
      };
      registered.set(combo, entry);
      return () => {
        const current = registered.get(combo);
        if(current === entry) {
          registered.delete(combo);
          entry.dispose();
        }
      };
    },
    listRegistered() {
      return [...registered.keys()];
    },
    getStats() {
      return {...tracker.stats(), registered: registered.size};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      for(const entry of registered.values()) entry.dispose();
      registered.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.settings-search — settings.search                                       */
/* -------------------------------------------------------------------------- */

export type SettingsSearchConfig = {maxRecent: number; persistRecent: boolean; recentKey: string; maxResults: number};

export function normalizeSettingsSearchConfig(config: Record<string, any> = {}): SettingsSearchConfig {
  return {
    maxRecent: toInt(config.maxRecent, 8, 0, 50),
    persistRecent: toBoolean(config.persistRecent, true),
    recentKey: typeof config.recentKey === 'string' && config.recentKey ? config.recentKey : 'tweb.domain.settingsSearch.recent',
    maxResults: toInt(config.maxResults, 30, 1, 200)
  };
}

export function createSettingsSearchDomain(deps: DomainDeps): SettingsSearchService & {dispose(): void} {
  const config = normalizeSettingsSearchConfig(deps.config);
  const storageApi = getLocalStorageApi(deps.storage);
  const tracker = makeTracker();
  let recent: string[] | undefined;

  const loadRecent = () => {
    if(recent) return recent;
    recent = config.persistRecent ? readPersistedList<string>(storageApi, config.recentKey, config.maxRecent).filter((id) => typeof id === 'string') : [];
    return recent;
  };

  const saveRecent = () => {
    if(config.persistRecent) writePersistedList(storageApi, config.recentKey, recent ?? [], config.maxRecent);
  };

  return {
    search(query, limit) {
      return import('@lib/settingsSearch')
      .then((mod: any): any[] => tracker.track(() => mod.searchSettings(String(query ?? '')).slice(0, limit ?? config.maxResults), []) || [])
      .catch((): any[] => []);
    },
    getSections() {
      return import('@lib/settingsSearch/registry')
      .then((mod: any): any[] => tracker.track(() => [...mod.getSections().values()], []) || [])
      .catch((): any[] => []);
    },
    getEntries() {
      return import('@lib/settingsSearch/registry')
      .then((mod: any): any[] => tracker.track(() => [...mod.getEntries().values()], []) || [])
      .catch((): any[] => []);
    },
    getRecent(limit) {
      const list = loadRecent();
      return typeof limit === 'number' ? list.slice(0, limit) : [...list];
    },
    bumpRecent(id) {
      const current = loadRecent();
      const next = [String(id), ...current.filter((item) => item !== id)].slice(0, config.maxRecent);
      recent = next;
      saveRecent();
      safeEmit(deps.emit, 'session/settings-search-recent', {id: String(id)});
      return [...next];
    },
    getPathKeys(sectionId) {
      return import('@lib/settingsSearch/registry')
      .then((mod: any): any[] => tracker.track(() => mod.getSectionPathKeys(sectionId), []) || [])
      .catch((): any[] => []);
    },
    getDepth(sectionId) {
      return import('@lib/settingsSearch/registry')
      .then((mod: any): number => tracker.track(() => mod.getSectionDepth(sectionId), 0) || 0)
      .catch((): number => 0);
    },
    clearRecent() {
      recent = [];
      if(config.persistRecent) storageApi.remove(config.recentKey);
      return true;
    },
    getStats() {
      return {...tracker.stats(), recent: loadRecent().length, rootSectionId: 'AppSettingsTab'};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      if(config.persistRecent) saveRecent();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.search-index — search.index                                             */
/* -------------------------------------------------------------------------- */

export type SearchIndexConfig = {minChars: number; fullWords: boolean; maxObjects: number};

export function normalizeSearchIndexConfig(config: Record<string, any> = {}): SearchIndexConfig {
  return {
    minChars: toInt(config.minChars, 0, 0, 10),
    fullWords: toBoolean(config.fullWords, false),
    maxObjects: toInt(config.maxObjects, 5000, 1, 100000)
  };
}

export function createSearchIndexDomain(deps: DomainDeps): SearchIndexService & {dispose(): void} {
  const config = normalizeSearchIndexConfig(deps.config);
  const tracker = makeTracker();
  let index: any;
  let indexed: Set<any> = new Set();
  let lastQuery = '';

  const getIndex = () => {
    if(!index) {
      index = tracker.track(() => new SearchIndex({minChars: config.minChars, fullWords: config.fullWords, clearBadChars: true, latinize: true, ignoreCase: true}), undefined);
    }
    return index;
  };

  return {
    index(id, text) {
      const target = getIndex();
      if(!target) return false;
      const ok = tracker.track(() => target.indexObject(id, String(text ?? '')), false);
      if(ok !== false) indexed.add(id);
      return !!ok;
    },
    indexArray(id, texts) {
      const target = getIndex();
      if(!target) return false;
      const ok = tracker.track(() => target.indexObjectArray(id, Array.isArray(texts) ? texts.map(String) : []), false);
      if(ok !== false) indexed.add(id);
      return !!ok;
    },
    remove(id) {
      indexed.delete(id);
      const target = getIndex();
      if(!target) return false;
      tracker.track(() => target.indexObject(id, ''), false);
      return true;
    },
    search(query) {
      lastQuery = String(query ?? '');
      const target = getIndex();
      if(!target) return [];
      const raw = tracker.track(() => target.search(lastQuery), []);
      const results = raw instanceof Set ? [...raw] : Array.isArray(raw) ? raw : [];
      return results.slice(0, config.maxObjects);
    },
    clear() {
      index = tracker.track(() => new SearchIndex({minChars: config.minChars, fullWords: config.fullWords, clearBadChars: true, latinize: true, ignoreCase: true}), undefined);
      indexed.clear();
    },
    size() {
      return indexed.size;
    },
    getStats() {
      return {...tracker.stats(), indexed: indexed.size, lastQuery};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      index = undefined;
      indexed.clear();
    }
  };
}
