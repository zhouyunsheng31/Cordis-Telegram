/*
 * P5a fine domain services: messages / reactions / polls / rich messages /
 * translation.
 *
 * Each service wraps the corresponding pure helpers from
 * `src/lib/appManagers/utils/messages|reactions|richMessage/*` and
 * `src/helpers/*` and adds a cached, guarded, independently toggleable layer
 * with persisted per-plugin state (chosen reactions, poll restrictions,
 * translation detections).
 */

import canReplyToMessage from '@appManagers/utils/messages/canReplyToMessage';
import canSaveMessageMedia, {canSaveMessageMediaWithNoForwards} from '@appManagers/utils/messages/canSaveMessageMedia';
import canSeeMessageMedia from '@appManagers/utils/messages/canSeeMessageMedia';
import canMessageHaveFactCheck from '@appManagers/utils/messages/canMessageHaveFactCheck';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import getMediaDurationFromMessage from '@appManagers/utils/messages/getMediaDurationFromMessage';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import getPeerIdsFromMessage from '@appManagers/utils/messages/getPeerIdsFromMessage';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';
import getPinnedMessagesKey from '@appManagers/utils/messages/getPinnedMessagesKey';
import isForwardOfForward from '@appManagers/utils/messages/isForwardOfForward';
import isMentionUnread from '@appManagers/utils/messages/isMentionUnread';
import isMessageRestricted, {getMessageRestrictionReason} from '@appManagers/utils/messages/isMessageRestricted';
import isOwnMessage from '@appManagers/utils/messages/isOwnMessage';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';
import repliesAreEqual from '@appManagers/utils/messages/repliesAreEqual';
import {makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import getFwdFromName from '@appManagers/utils/messages/getFwdFromName';
import isForceReplyMarkup from '@appManagers/utils/messages/isForceReplyMarkup';

import createEmojiReaction from '@appManagers/utils/reactions/createEmojiReaction';
import availableReactionToReaction from '@appManagers/utils/reactions/availableReactionToReaction';
import docIdToReaction from '@appManagers/utils/reactions/docIdToReaction';
import getReactionDocId from '@appManagers/utils/reactions/getReactionDocId';
import reactionsEqual from '@appManagers/utils/reactions/reactionsEqual';
import filterReactionsAtUniqCap, {
  DEFAULT_REACTIONS_UNIQ_MAX,
  resolveReactionsUniqMax
} from '@appManagers/utils/reactions/filterReactionsAtUniqCap';
import keepChosenReactions from '@appManagers/utils/reactions/keepChosenReactions';
import overlayChosenReactions, {getChosenReactions} from '@appManagers/utils/reactions/overlayChosenReactions';
import getChatReactionsSummary from '@appManagers/utils/reactions/getChatReactionsSummary';
import getPaidReactionSendAsPeerId from '@appManagers/utils/reactions/getPaidReactionSendAsPeerId';
import removeParticipantReactions from '@appManagers/utils/reactions/removeParticipantReactions';

import canDeletePollAnswer from '@appManagers/utils/polls/canDeletePollAnswer';
import {
  getActivePollVoteRestriction,
  isExpiringPollVoteRestriction,
  isPollVoteRestrictionActive,
  getPollVotePrecheckRestriction,
  parsePollVoteRestrictionError,
  POLL_VOTE_RESTRICTION_EXPIRY
} from '@appManagers/utils/polls/pollVoteRestriction';
import getPollCountryNameHelper from '@helpers/getPollCountryName';

import {
  validateRichMessage,
  measureRichMessage,
  resolveRichMessageLimits,
  DEFAULT_RICH_MESSAGE_LIMITS
} from '@appManagers/utils/richMessage/validateRichMessage';
import toInputRichMessage from '@appManagers/utils/richMessage/toInputRichMessage';
import getRichMessageMedia, {findRichMessageDocument} from '@appManagers/utils/richMessage/getRichMessageMedia';
import collectInputRichMessageReferences from '@appManagers/utils/richMessage/collectInputRichMessageReferences';
import toggleRichMessageChecklist, {hasRichMessageChecklist} from '@appManagers/utils/richMessage/toggleChecklist';
import resolveRichMessageMapAvailability from '@appManagers/utils/richMessage/resolveMapAvailability';

import detectLanguageForTranslation from '@helpers/detectLanguageForTranslation';
import areTranslationsAvailable from '@helpers/areTranslationsAvailable';
import getDoNotTranslateLanguages, {
  addDoNotTranslateLanguage,
  wrapDoNotTranslateLanguages
} from '@helpers/getDoNotTranslateLanguages';

import type {
  MsgPollsService,
  MsgReactionsService,
  MsgRichService,
  MsgTranslationService,
  MsgUtilsService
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

/* -------------------------------------------------------------------------- */
/* svc.message-utils — msg.utils                                               */
/* -------------------------------------------------------------------------- */

export type MsgUtilsConfig = {cacheTtlMs: number; maxCacheEntries: number; enableDescribe: boolean};

export function normalizeMsgUtilsConfig(config: Record<string, any> = {}): MsgUtilsConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 60 * 60 * 1000),
    maxCacheEntries: toInt(config.maxCacheEntries, 128, 0, 2048),
    enableDescribe: toBoolean(config.enableDescribe, true)
  };
}

export function createMsgUtilsDomain(deps: DomainDeps): MsgUtilsService & {dispose(): void} {
  const config = normalizeMsgUtilsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxCacheEntries, config.cacheTtlMs, now);
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const describe = (message: any) => {
    if(!config.enableDescribe) return undefined;
    const key = `${message?.peerId ?? 'p'}_${message?.mid ?? message?.id ?? 'm'}`;
    const hit = cache.get(key);
    if(hit !== undefined) return hit;
    const value = {
      fullMid: track(() => makeFullMid(message), undefined),
      isOwn: track(() => !!isOwnMessage(message, message?.myId ?? message?.pFlags?.out), false),
      canReply: track(() => !!canReplyToMessage(message), false),
      restricted: track(() => !!isMessageRestricted(message), false),
      hasMedia: !!track(() => getMediaFromMessage(message as any), undefined)
    };
    if(config.cacheTtlMs > 0) cache.set(key, value);
    return value;
  };

  return {
    canReplyToMessage(message) {
      return !!track(() => canReplyToMessage(message), false);
    },
    canSaveMessageMedia(message, noForwards) {
      return !!track(() => canSaveMessageMedia(message, noForwards), false);
    },
    canSaveMessageMediaWithNoForwards(message) {
      return !!track(() => canSaveMessageMediaWithNoForwards(message), false);
    },
    canSeeMessageMedia(message) {
      return !!track(() => canSeeMessageMedia(message), false);
    },
    canMessageHaveFactCheck(message) {
      return !!track(() => canMessageHaveFactCheck(message), false);
    },
    getMediaFromMessage(message, onlyInner = false, index) {
      return track(() => (getMediaFromMessage as any)(message, onlyInner, index), undefined);
    },
    getMediaDurationFromMessage(message) {
      return track(() => getMediaDurationFromMessage(message), undefined);
    },
    getMessageThreadId(message, options) {
      return track(() => getMessageThreadId(message, options), undefined);
    },
    getPeerIdsFromMessage(message) {
      const value = track(() => getPeerIdsFromMessage(message), undefined);
      if(value instanceof Set) return [...value];
      return Array.isArray(value) ? value : [];
    },
    getPeerThreadKey(peerId, threadId) {
      return track(() => getPeerThreadKey(peerId, threadId), String(peerId));
    },
    getPinnedMessagesKey(peerId, threadId) {
      return track(() => getPinnedMessagesKey(peerId, threadId), String(peerId));
    },
    isForwardOfForward(message) {
      return !!track(() => isForwardOfForward(message), false);
    },
    isMentionUnread(message) {
      return !!track(() => isMentionUnread(message), false);
    },
    isMessageRestricted(message) {
      return !!track(() => isMessageRestricted(message), false);
    },
    getMessageRestrictionReason(message) {
      return track(() => getMessageRestrictionReason(message), undefined);
    },
    isOwnMessage(message, myId) {
      return !!track(() => isOwnMessage(message, myId), false);
    },
    isTempId(id) {
      return !!track(() => isTempId(id), false);
    },
    isLocalMessage(message) {
      return !!track(() => isLocalMessage(message), false);
    },
    repliesAreEqual(reply1, reply2) {
      return !!track(() => repliesAreEqual(reply1, reply2), false);
    },
    makeFullMid(peerId, mid) {
      return track(() => makeFullMid(peerId, mid), undefined);
    },
    splitFullMid(fullMid) {
      const parsed = track(() => splitFullMid(fullMid), undefined);
      if(parsed) return parsed;
      const raw = String(fullMid ?? '');
      const index = raw.indexOf('_');
      if(index === -1) return undefined;
      return {peerId: Number(raw.slice(0, index)) as any, mid: +raw.slice(index + 1)};
    },
    getFwdFromName(fwdFrom) {
      return track(() => getFwdFromName(fwdFrom), undefined);
    },
    isForceReplyMarkup(replyMarkup) {
      return !!track(() => isForceReplyMarkup(replyMarkup), false);
    },
    describe,
    getStats() {
      return {calls, errors, lastError, cache: cache.stats()};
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
/* svc.reactions — msg.reactions                                               */
/* -------------------------------------------------------------------------- */

export type ReactionsConfig = {
  uniqMax: number;
  maxCacheEntries: number;
  cacheTtlMs: number;
  persistChosen: boolean;
  chosenKey: string;
  maxChosen: number;
};

export function normalizeReactionsConfig(config: Record<string, any> = {}): ReactionsConfig {
  return {
    uniqMax: toInt(config.uniqMax, DEFAULT_REACTIONS_UNIQ_MAX, 1, 64),
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 60 * 60 * 1000),
    persistChosen: toBoolean(config.persistChosen, true),
    chosenKey: typeof config.chosenKey === 'string' && config.chosenKey ? config.chosenKey : 'tweb.domain.reactions.chosen',
    maxChosen: toInt(config.maxChosen, 64, 0, 1000)
  };
}

export function createReactionsDomain(deps: DomainDeps): MsgReactionsService & {dispose(): void} {
  const config = normalizeReactionsConfig(deps.config);
  const storageApi = getLocalStorageApi(deps.storage);
  const chosen = new Map<string, any[]>();
  let chosenLoaded = false;
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const loadChosen = () => {
    if(chosenLoaded) return;
    chosenLoaded = true;
    if(!config.persistChosen) return;
    const persisted = storageApi.getJSON(config.chosenKey, {});
    if(persisted && typeof persisted === 'object') {
      for(const [key, list] of Object.entries(persisted)) {
        if(Array.isArray(list)) chosen.set(key, list);
      }
    }
  };

  const saveChosen = () => {
    if(!config.persistChosen) return;
    const obj: Record<string, any[]> = {};
    for(const [key, list] of chosen) obj[key] = list;
    storageApi.setJSON(config.chosenKey, obj);
  };

  return {
    createEmojiReaction(emoticon) {
      return track(() => createEmojiReaction(emoticon), {_: 'reactionEmoji', emoticon});
    },
    availableReactionToReaction(availableReaction) {
      return track(() => availableReactionToReaction(availableReaction), undefined);
    },
    docIdToReaction(docId, getStandardEmoticon) {
      return track(() => docIdToReaction(docId, getStandardEmoticon), undefined);
    },
    getReactionDocId(reaction, getStandardDocId) {
      return track(() => getReactionDocId(reaction, getStandardDocId), undefined);
    },
    reactionsEqual(a, b) {
      return !!track(() => reactionsEqual(a, b), false);
    },
    filterReactionsAtUniqCap(reactions, messageResults, uniqMax) {
      return track(() => filterReactionsAtUniqCap(reactions, messageResults, uniqMax ?? config.uniqMax), reactions) || [];
    },
    resolveReactionsUniqMax(chatLimit, configMax) {
      return track(() => resolveReactionsUniqMax(chatLimit, configMax ?? config.uniqMax), config.uniqMax);
    },
    keepChosenReactions(previous, next) {
      return track(() => keepChosenReactions(previous, next), next);
    },
    overlayChosenReactions(server, own) {
      return track(() => overlayChosenReactions(server, own), server);
    },
    getChosenReactions(reactions) {
      return track(() => getChosenReactions(reactions), []) || [];
    },
    getChatReactionsSummary(options) {
      return track(() => getChatReactionsSummary(options), {type: 'off'});
    },
    getPaidReactionSendAsPeerId(...args) {
      return track(() => (getPaidReactionSendAsPeerId as any)(...args), undefined);
    },
    rememberChosen(key, reaction) {
      loadChosen();
      const current = chosen.get(key) ?? [];
      const exists = current.some((item) => track(() => reactionsEqual(item, reaction), false));
      const next = exists ? current : [reaction, ...current].slice(0, Math.max(0, config.maxChosen));
      chosen.set(key, next);
      saveChosen();
      safeEmit(deps.emit, 'session/reaction-chosen', {key, count: next.length});
      return next;
    },
    getChosen(key) {
      loadChosen();
      return [...(chosen.get(key) ?? [])];
    },
    clearChosen(key) {
      if(key === undefined) {
        chosen.clear();
      } else {
        chosen.delete(key);
      }
      saveChosen();
    },
    getStats() {
      return {
        calls,
        errors,
        lastError,
        chosenKeys: chosen.size,
        removeParticipantReactions: typeof removeParticipantReactions === 'function',
        uniqMax: config.uniqMax
      };
    },
    isAvailable() {
      return true;
    },
    dispose() {
      if(config.persistChosen) saveChosen();
      chosen.clear();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.polls — msg.polls                                                       */
/* -------------------------------------------------------------------------- */

export type PollsConfig = {
  deletePeriodSeconds: number;
  restrictionTtlMs: number;
  persistRestrictions: boolean;
  restrictionsKey: string;
};

export function normalizePollsConfig(config: Record<string, any> = {}): PollsConfig {
  return {
    deletePeriodSeconds: toInt(config.deletePeriodSeconds, 300, 0, 86400),
    restrictionTtlMs: toInt(config.restrictionTtlMs, POLL_VOTE_RESTRICTION_EXPIRY, 0, 24 * 60 * 60 * 1000),
    persistRestrictions: toBoolean(config.persistRestrictions, true),
    restrictionsKey: typeof config.restrictionsKey === 'string' && config.restrictionsKey ? config.restrictionsKey : 'tweb.domain.polls.restrictions'
  };
}

export function createPollsDomain(deps: DomainDeps): MsgPollsService & {dispose(): void} {
  const config = normalizePollsConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  const restrictions = new Map<string, {restriction: string; updatedAt: number}>();
  let restrictionsLoaded = false;
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const loadRestrictions = () => {
    if(restrictionsLoaded) return;
    restrictionsLoaded = true;
    if(!config.persistRestrictions) return;
    const persisted = storageApi.getJSON(config.restrictionsKey, {});
    if(persisted && typeof persisted === 'object') {
      for(const [key, state] of Object.entries(persisted)) {
        if(state && typeof state === 'object' && typeof (state as any).restriction === 'string') {
          restrictions.set(key, {restriction: (state as any).restriction, updatedAt: +(state as any).updatedAt || now()});
        }
      }
    }
  };

  const saveRestrictions = () => {
    if(!config.persistRestrictions) return;
    const obj: Record<string, any> = {};
    for(const [key, state] of restrictions) obj[key] = state;
    storageApi.setJSON(config.restrictionsKey, obj);
  };

  return {
    canDeletePollAnswer(options) {
      return !!track(() => canDeletePollAnswer({
        ...options,
        deletePeriod: options?.deletePeriod ?? config.deletePeriodSeconds,
        now: options?.now ?? now()
      }), false);
    },
    getActivePollVoteRestriction(options) {
      return track(() => getActivePollVoteRestriction(options), undefined);
    },
    isExpiringPollVoteRestriction(restriction) {
      return !!track(() => isExpiringPollVoteRestriction(restriction as any), false);
    },
    classifyPollVoteError(errorType) {
      return track(() => parsePollVoteRestrictionError(errorType), undefined);
    },
    precheckPollVote(args) {
      return track(() => getPollVotePrecheckRestriction(args), undefined);
    },
    rememberRestriction(mid, restriction) {
      loadRestrictions();
      const key = String(mid);
      const state = {restriction, updatedAt: now()};
      restrictions.set(key, state);
      saveRestrictions();
      safeEmit(deps.emit, 'session/poll-restriction', {mid: key, restriction});
      return state;
    },
    getRestriction(mid) {
      loadRestrictions();
      const key = String(mid);
      const state = restrictions.get(key);
      if(!state) return undefined;
      if(config.restrictionTtlMs > 0 && isPollVoteRestrictionActive(state as any, now()) === false) {
        restrictions.delete(key);
        saveRestrictions();
        return undefined;
      }
      return state;
    },
    clearRestrictions() {
      restrictions.clear();
      restrictionsLoaded = true;
      if(config.persistRestrictions) storageApi.remove(config.restrictionsKey);
    },
    getPollCountryName(iso2) {
      return track(() => getPollCountryNameHelper(iso2), undefined);
    },
    getStats() {
      loadRestrictions();
      return {calls, errors, lastError, restrictions: restrictions.size, deletePeriodSeconds: config.deletePeriodSeconds};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      if(config.persistRestrictions) saveRestrictions();
    }
  };
}

/* -------------------------------------------------------------------------- */
/* svc.rich-message — msg.rich                                                 */
/* -------------------------------------------------------------------------- */

export type RichMessageConfig = {
  draftByDefault: boolean;
  maxMeasureCache: number;
  limits: Record<string, any>;
};

export function normalizeRichMessageConfig(config: Record<string, any> = {}): RichMessageConfig {
  return {
    draftByDefault: toBoolean(config.draftByDefault, false),
    maxMeasureCache: toInt(config.maxMeasureCache, 32, 0, 512),
    limits: config.limits && typeof config.limits === 'object' ? {...config.limits} : {}
  };
}

export function createRichMessageDomain(deps: DomainDeps): MsgRichService & {dispose(): void} {
  const config = normalizeRichMessageConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, any>(config.maxMeasureCache, 5 * 60 * 1000, now);
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const track = <T>(fn: () => T, fallback: T): T => {
    calls++;
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  };

  const limits = () => {
    try {
      return resolveRichMessageLimits(config.limits);
    } catch {
      return DEFAULT_RICH_MESSAGE_LIMITS;
    }
  };

  const validate = (richMessage: any, options: Record<string, any> = {}) => {
    const source = richMessage?.blocks ? richMessage : {blocks: richMessage};
    const key = `${source.blocks?.length ?? 0}|${JSON.stringify(options)}|${source.blocks?.[0]?._ ?? ''}`;
    const cached = cache.get(key);
    if(cached) return cached;
    const result = track(() => validateRichMessage(source, limits(), {draft: config.draftByDefault, ...options}), {valid: false, error: 'invalid', metrics: undefined, limits: limits()});
    if(config.maxMeasureCache > 0) cache.set(key, result);
    return result;
  };

  return {
    validateRichMessage(richMessage, options) {
      return validate(richMessage, options);
    },
    toInputRichMessage(richMessage) {
      return track(() => toInputRichMessage(richMessage), undefined);
    },
    getRichMessageMedia(richMessage) {
      return track(() => getRichMessageMedia(richMessage), undefined);
    },
    findRichMessageDocument(richMessage, id) {
      return track(() => findRichMessageDocument(richMessage, id), undefined);
    },
    collectInputRichMessageReferences(richMessage) {
      const input = richMessage?.blocks ? richMessage : track(() => toInputRichMessage(richMessage), richMessage);
      return track(() => collectInputRichMessageReferences(input), {userIds: [], documentIds: [], photoIds: []});
    },
    hasRichMessageChecklist(richMessage) {
      return !!track(() => hasRichMessageChecklist(richMessage), false);
    },
    toggleRichMessageChecklist(richMessage, path, checked) {
      return track(() => toggleRichMessageChecklist(richMessage, path, checked), undefined);
    },
    resolveRichMessageMapAvailability(configValue) {
      return !!track(() => resolveRichMessageMapAvailability(configValue), false);
    },
    getLimits() {
      return limits();
    },
    getStats() {
      return {calls, errors, lastError, cache: cache.stats(), measure: typeof measureRichMessage === 'function'};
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
/* svc.translation — msg.translation                                           */
/* -------------------------------------------------------------------------- */

export type TranslationConfig = {
  maxCacheEntries: number;
  cacheTtlMs: number;
  persistCache: boolean;
  cacheKey: string;
  manualAvailable: boolean;
};

export function normalizeTranslationConfig(config: Record<string, any> = {}): TranslationConfig {
  return {
    maxCacheEntries: toInt(config.maxCacheEntries, 64, 0, 1024),
    cacheTtlMs: toInt(config.cacheTtlMs, 10 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
    persistCache: toBoolean(config.persistCache, true),
    cacheKey: typeof config.cacheKey === 'string' && config.cacheKey ? config.cacheKey : 'tweb.domain.translation.cache',
    manualAvailable: toBoolean(config.manualAvailable, true)
  };
}

export function createTranslationDomain(deps: DomainDeps): MsgTranslationService & {dispose(): void} {
  const config = normalizeTranslationConfig(deps.config);
  const now = deps.now ?? Date.now;
  const cache = new LruTtlCache<string, string>(config.maxCacheEntries, config.cacheTtlMs, now);
  const storageApi = getLocalStorageApi(deps.storage);
  let loaded = false;
  let calls = 0;
  let errors = 0;
  let lastError: string | undefined;

  const load = () => {
    if(loaded) return;
    loaded = true;
    if(!config.persistCache) return;
    const persisted = storageApi.getJSON(config.cacheKey, {});
    if(persisted && typeof persisted === 'object') {
      for(const [text, lang] of Object.entries(persisted)) {
        if(typeof lang === 'string') cache.set(text, lang);
      }
    }
  };

  const save = () => {
    if(!config.persistCache) return;
    const obj: Record<string, string> = {};
    for(const key of cache.keys()) {
      const value = cache.peek(key);
      if(value !== undefined) obj[key] = value;
    }
    storageApi.setJSON(config.cacheKey, obj);
  };

  const textKey = (text: string) => String(text ?? '').trim().slice(0, 300);

  return {
    async detectLanguageForTranslation(text) {
      calls++;
      const key = textKey(text);
      if(!key) return undefined;
      load();
      const cached = cache.get(key);
      if(cached) return cached;
      try {
        const language = await detectLanguageForTranslation(text);
        if(language) {
          cache.set(key, language);
          save();
          safeEmit(deps.emit, 'session/translation-detected', {language});
        }
        return language;
      } catch(error) {
        errors++;
        lastError = errorMessage(error);
        return undefined;
      }
    },
    areTranslationsAvailable(appConfig, manual) {
      return !!track(() => areTranslationsAvailable(appConfig, manual ?? config.manualAvailable), false);
    },
    getDoNotTranslateLanguages(picked) {
      return track(() => getDoNotTranslateLanguages(picked || []), []) || [];
    },
    addDoNotTranslateLanguage(picked, language) {
      const list = Array.isArray(picked) ? picked.slice() : [];
      track(() => addDoNotTranslateLanguage(list, language), undefined);
      return list;
    },
    wrapDoNotTranslateLanguages(languages) {
      return track(() => wrapDoNotTranslateLanguages(languages || []), undefined);
    },
    rememberDetectedLanguage(text, language) {
      load();
      cache.set(textKey(text), String(language));
      save();
    },
    getDetectedLanguage(text) {
      load();
      return cache.get(textKey(text));
    },
    clearCache() {
      cache.clear();
      loaded = true;
      if(config.persistCache) storageApi.remove(config.cacheKey);
    },
    getStats() {
      return {calls, errors, lastError, cache: cache.stats()};
    },
    isAvailable() {
      return true;
    },
    dispose() {
      if(config.persistCache) save();
    }
  };

  function track<T>(fn: () => T, fallback: T): T {
    try {
      return fn();
    } catch(error) {
      errors++;
      lastError = errorMessage(error);
      return fallback;
    }
  }
}

// * keep the persisted list helpers referenced for type-only builds
export const __fineMessagesPersistHelpers = {readPersistedList, writePersistedList};
