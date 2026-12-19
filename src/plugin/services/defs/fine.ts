/*
 * P5a fine-grained business-domain service definitions.
 *
 * P3a shipped the first nine high-value domain services (`DOMAIN_SERVICE_DEFINITIONS`).
 * P5a (P5.1) continues the blueprint split (§3.3 of docs/plugin-architecture.md)
 * with a second batch of smaller, single-responsibility domain services built
 * from tweb's existing pure helpers under `src/lib/appManagers/utils/*` and
 * `src/helpers/*`.
 *
 * Kept separate from the P3a aggregate so the P3a catalog/ids/tests stay
 * stable; consumers and visibility follow the exact same Service
 * Definition / Provider / Consumer pattern (trusted tier).
 */

import type {ServiceVisibility} from '../../types';
import type {MaybePromise} from './common';

export type FineDomainDefinition = {
  token: string;
  pluginId: string;
  inject: string[];
  methods: readonly string[];
  visibility: ServiceVisibility;
};

/* -------------------------------------------------------------------------- */
/* files: docs / photos / web / downloads / uploads                            */
/* -------------------------------------------------------------------------- */

export const FILE_DOCS = 'file.docs' as const;
export interface FileDocsService {
  getDocumentDownloadOptions(doc: any, options?: any): any;
  getDocumentInput(doc: any): any;
  getDocumentInputFileName(doc: any, thumbSize?: string): string | undefined;
  getDocumentNameToCopy(doc: any): string | undefined;
  getDocumentURL(doc: any, ...args: any[]): any;
  isPlayableDocument(doc: any): boolean;
  canVideoBeAnimated(args: any): boolean;
  getAudioAttribute(doc: any): any;
  getAudioTitles(doc: any): any;
  getCachedUrl(key: any): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const FILE_PHOTOS = 'file.photos' as const;
export interface FilePhotosService {
  choosePhotoSize(photo: any, boxWidth?: number, boxHeight?: number, useBytes?: boolean, pushDocumentSize?: boolean): any;
  chooseProfileVideoSize(photo: any, ...args: any[]): any;
  getPhotoDownloadOptions(photo: any, photoSize: any, queueId?: number, onlyCache?: boolean): any;
  getPhotoInput(photo: any): any;
  getPhotoMediaInput(photo: any): any;
  generatePhotoForExtendedMediaPreview(media: any): any;
  getStats(): Record<string, any>;
  clearCache(): void;
  isAvailable(): boolean;
}

export const FILE_WEB = 'file.web' as const;
export interface FileWebService {
  getWebFileDownloadOptions(location: any): any;
  isWebFileLocation(location: any): boolean;
  getWebDocumentDownloadOptions(webDocument: any): any;
  isWebDocument(webDocument: any): boolean;
  resolveDownloadOptions(target: any): any;
  getStats(): Record<string, any>;
  clearCache(): void;
  isAvailable(): boolean;
}

export const FILE_DOWNLOADS = 'file.downloads' as const;
export interface FileDownloadsService {
  download(media: any, options?: Record<string, any>): MaybePromise<any>;
  enqueue(media: any, options?: Record<string, any>): any;
  downloadToDisc(options: Record<string, any>): MaybePromise<any>;
  cancel(key: any): boolean;
  isDownloading(key: any): boolean;
  getActive(): any[];
  getHistory(limit?: number): any[];
  clearHistory(): boolean;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const FILE_UPLOADS = 'file.uploads' as const;
export interface FileUploadsService {
  upload(options: Record<string, any>): MaybePromise<any>;
  enqueue(options: Record<string, any>): any;
  cancel(key: any): boolean;
  retry(key: any): MaybePromise<any>;
  getActive(): any[];
  getHistory(limit?: number): any[];
  clearHistory(): boolean;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

/* -------------------------------------------------------------------------- */
/* chats / communities / messages / reactions / polls / rich / translation    */
/* -------------------------------------------------------------------------- */

export const CHAT_RIGHTS = 'chat.rights' as const;
export interface ChatRightsService {
  hasRights(chat: any, action: any, rights?: any, isThread?: boolean, defaultBansLifted?: boolean): boolean;
  isParticipantAdmin(participant: any): boolean;
  isParticipantCreator(participant: any): boolean;
  isBannedParticipant(participant: any): boolean;
  isMemberParticipant(participant: any): boolean;
  getParticipantRank(participant: any): any;
  getParticipantPeerId(participant: any): any;
  canEditAdmin(chat: any, participant: any, myId: any): boolean;
  canOpenAdminEditor(...args: any[]): boolean;
  getChatMembershipAction(...args: any[]): any;
  combineParticipantBannedRights(chat: any, rights: any): any;
  removeChatBannedRightsFromParticipant(chat: any, rights: any): any;
  filterParticipantsByQuery(participants: any[], query: string, ...rest: any[]): any[];
  getParticipantsCount(chatFull: any): number;
  getGroupStickerSet(chatFull: any, isEmoji?: boolean): any;
  canClearHistory(peer: any): boolean;
  getMemberTagRole(participant: any): any;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const CHAT_COMMUNITIES = 'chat.communities' as const;
export interface ChatCommunitiesService {
  isCommunity(peer: any): boolean;
  isCollapsedCommunity(peer: any): boolean;
  getLinkedCommunityId(peer: any): any;
  canRemoveCommunityPeer(...args: any[]): boolean;
  getCommunityAddMode(...args: any[]): any;
  isCommunityLinkedPeerJoined(...args: any[]): boolean;
  isCommunityAdminCandidate(...args: any[]): boolean;
  getCachedClassification(peer: any): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const MSG_UTILS = 'msg.utils' as const;
export interface MsgUtilsService {
  canReplyToMessage(message: any): boolean;
  canSaveMessageMedia(...args: any[]): boolean;
  canSaveMessageMediaWithNoForwards(message: any): boolean;
  canSeeMessageMedia(message: any): boolean;
  canMessageHaveFactCheck(message: any): boolean;
  getMediaFromMessage(message: any, onlyInner?: boolean, index?: number): any;
  getMediaDurationFromMessage(message: any): any;
  getMessageThreadId(message: any, options?: any): any;
  getPeerIdsFromMessage(message: any): any;
  getPeerThreadKey(peerId: any, threadId?: number): any;
  getPinnedMessagesKey(peerId: any, threadId?: number): any;
  isForwardOfForward(message: any): boolean;
  isMentionUnread(message: any): boolean;
  isMessageRestricted(message: any): boolean;
  getMessageRestrictionReason(message: any): any;
  isOwnMessage(message: any, myId: any): boolean;
  isTempId(id: number): boolean;
  isLocalMessage(message: any): boolean;
  repliesAreEqual(reply1: any, reply2: any): boolean;
  makeFullMid(peerId: any, mid?: number): any;
  splitFullMid(fullMid: any): any;
  getFwdFromName(fwdFrom: any): any;
  isForceReplyMarkup(replyMarkup: any): boolean;
  describe(message: any): Record<string, any>;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const MSG_REACTIONS = 'msg.reactions' as const;
export interface MsgReactionsService {
  createEmojiReaction(emoticon: string): any;
  availableReactionToReaction(availableReaction: any): any;
  docIdToReaction(...args: any[]): any;
  getReactionDocId(reaction: any, getStandardDocId: (emoticon: string) => any): any;
  reactionsEqual(a: any, b: any): boolean;
  filterReactionsAtUniqCap(reactions: any[], messageResults?: any, uniqMax?: number): any[];
  resolveReactionsUniqMax(chatLimit?: number, configMax?: number): number;
  keepChosenReactions(previous: any, next: any): any;
  overlayChosenReactions(server: any, own: any): any;
  getChosenReactions(reactions: any): any[];
  getChatReactionsSummary(options: any): any;
  getPaidReactionSendAsPeerId(...args: any[]): any;
  rememberChosen(key: string, reaction: any): any[];
  getChosen(key: string): any[];
  clearChosen(key?: string): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const MSG_POLLS = 'msg.polls' as const;
export interface MsgPollsService {
  canDeletePollAnswer(options: any): boolean;
  getActivePollVoteRestriction(options: any): any;
  isExpiringPollVoteRestriction(restriction: string): boolean;
  classifyPollVoteError(errorType: string): any;
  precheckPollVote(args: any): any;
  rememberRestriction(mid: any, restriction: string): any;
  getRestriction(mid: any): any;
  clearRestrictions(): void;
  getPollCountryName(iso2: string): any;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const MSG_RICH = 'msg.rich' as const;
export interface MsgRichService {
  validateRichMessage(richMessage: any, options?: any): any;
  toInputRichMessage(richMessage: any, ...args: any[]): any;
  getRichMessageMedia(richMessage: any): any;
  findRichMessageDocument(richMessage: any, id: any): any;
  collectInputRichMessageReferences(richMessage: any, ...args: any[]): any;
  hasRichMessageChecklist(richMessage: any): boolean;
  toggleRichMessageChecklist(richMessage: any, ...args: any[]): any;
  resolveRichMessageMapAvailability(...args: any[]): any;
  getLimits(): any;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const MSG_TRANSLATION = 'msg.translation' as const;
export interface MsgTranslationService {
  detectLanguageForTranslation(text: string): Promise<any>;
  areTranslationsAvailable(appConfig: any, manual?: boolean): boolean;
  getDoNotTranslateLanguages(picked: any[]): any[];
  addDoNotTranslateLanguage(picked: any[], language: any): any[];
  wrapDoNotTranslateLanguages(languages: any[]): any;
  rememberDetectedLanguage(text: string, language: string): void;
  getDetectedLanguage(text: string): string | undefined;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

/* -------------------------------------------------------------------------- */
/* privacy / gifts / bots / inline bots / attach menu / news / payments        */
/* -------------------------------------------------------------------------- */

export const PRIVACY_RULES = 'privacy.rules' as const;
export interface PrivacyRulesService {
  getPrivacyRulesToKeep(rules: any[], type: any, edited?: any[]): any[];
  getPrivacyRulesDetails(rules: any[], ...args: any[]): any;
  privacyType: any;
  normalizeType(value: any): any;
  summarize(rules: any[]): Record<string, any>;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const GIFT_UTILS = 'gift.utils' as const;
export interface GiftUtilsService {
  getCollectibleName(gift: any): string;
  getStarGiftChannelPeerId(action: any): any;
  getStarGiftMessageTextDetails(...args: any[]): any;
  getStarGiftSendPolicy(...args: any[]): any;
  getUniqueGiftAttributes(gift: any): any;
  getWornGiftSlug(emojiStatus: any): any;
  inputStarGiftEquals(a: any, b: any): boolean;
  updateStarGift(gift: any, update: any): Promise<any> | any;
  getCachedName(gift: any): string;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const BOTS_UTIL = 'bots.util' as const;
export interface BotsUtilService {
  canReportBot(peerId: any, user: any): boolean;
  hasBotAdminRights(rights?: any): boolean;
  parseBotAdminRights(value?: string): any;
  splitBotLinkList(value: string): string[];
  mergeBotAdminRights(...args: any[]): any;
  limitBotAdminRights(...args: any[]): any;
  getBotAdminRightsForChat(...args: any[]): any;
  getBotExistingAdminRights(...args: any[]): any;
  getBotAddToChatScope(...args: any[]): any;
  getAddBotToChatAction(...args: any[]): any;
  resolveEphemeralCommand(...args: any[]): any;
  botAdminRights: readonly string[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const INLINE_BOTS = 'inline.bots' as const;
export interface InlineBotsService {
  canSharePreparedMessageTo(...args: any[]): boolean;
  generateQId(queryId: any, resultId: string): string;
  parseQId(qid: string): {queryId: string; resultId: string} | undefined;
  rememberQuery(queryId: any, query: string): void;
  getQuery(queryId: any): string | undefined;
  clearQueries(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const ATTACH_MENU = 'attach.menu' as const;
export interface AttachMenuService {
  attachMenuBotMatchesPeer(attachMenuBot: any, chat: any): boolean;
  getAttachMenuBotIcon(attachMenuBot: any): any;
  filterBotsForPeer(bots: any[], chat: any): any[];
  getCachedIcon(botId: any): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const NEWS_CORE = 'news.core' as const;
export interface NewsCoreService {
  groupNewsItems(options: any): any;
  isChannelInNews(chat: any): boolean;
  getNewsAlbumKey(messageOrPeerId: any, groupedId?: any): any;
  group(items: any[][], options?: Record<string, any>): {groups: any[]; byMessage: Record<string, number>; byAlbum: Record<string, number>};
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const PAY_UTIL = 'pay.util' as const;
export interface PayUtilService {
  formatStarsAmount(amount: any, ton?: boolean): any;
  starsAmountNanounits(amount: any): any;
  getStarsSubscriptionPresentation(subscription: any, now: number, business?: boolean): any;
  getStarsTransactionPresentation(transaction: any): any;
  providers: Record<string, any>;
  getCachedPresentation(key: any): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

/* -------------------------------------------------------------------------- */
/* text / emoji / theme / shortcuts / settings search                          */
/* -------------------------------------------------------------------------- */

export const TEXT_UTILS = 'text.utils' as const;
export interface TextUtilsService {
  cleanUsername(username: string): string;
  clearBadCharsAndTrim(text: string): string;
  fixCyrillic(text: string): string;
  latinizeString(text: string): string;
  formatPhoneNumber(phone: string, options?: any): any;
  parseVcard(text: string): any;
  makeGoogleMapsUrl(geo: any): string;
  getPollCountryName(iso2: string): any;
  prepareTextWithEntitiesForCopying(...args: any[]): Promise<any> | any;
  getCopiedTextWithEntities(root: any): Promise<any> | any;
  sliceMessageEntities(entities: any[], offset: number, length: number): any[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const EMOJI_TEXT = 'emoji.text' as const;
export interface EmojiTextService {
  getEmojiSkinToneVariants(emoji: string): any;
  getEmojiSkinToneBase(emoji: string): string;
  getEmojiSkinTone(emoji: string): any;
  isEmojiWithSkinTone(emoji: string): boolean;
  stripSkinTone(emoji: string): string;
  getCachedVariants(emoji: string): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const THEME_UTILS = 'theme.utils' as const;
export interface ThemeUtilsService {
  makeColorWallPaper(color: number): any;
  computeLockColor(source: any, dpr?: number): any;
  averageColorFromImageSource(source: any, width: number, height: number): any;
  getRowIconBackgroundColor(icon: any): any;
  getRowIconBackground(color: string): any;
  rgbToHsv(r: number, g: number, b: number): any;
  freeformGradient(...args: any[]): any;
  gradientPhases(): number;
  getCachedColor(key: any): any;
  clearCache(): void;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const UI_SHORTCUTS = 'ui.shortcuts' as const;
export interface UiShortcutsService {
  addShortcutListener(combos: string[], callback: (combo: string, event: KeyboardEvent) => void, preventByDefault?: boolean): () => void;
  normalizeCombo(combo: string): string;
  parseCombo(combo: string): string[];
  matchesCombo(event: KeyboardEvent, combo: string): boolean;
  findConflict(combo: string, registered: string[]): string | undefined;
  register(combo: string, callback: (event: KeyboardEvent) => void): () => void;
  listRegistered(): string[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const SETTINGS_SEARCH = 'settings.search' as const;
export interface SettingsSearchService {
  search(query: string, limit?: number): Promise<any[]> | any[];
  getSections(): Promise<any[]> | any[];
  getEntries(): Promise<any[]> | any[];
  getRecent(limit?: number): string[];
  bumpRecent(id: string): string[];
  getPathKeys(sectionId: string): Promise<string[]> | string[];
  getDepth(sectionId: string): Promise<number> | number;
  clearRecent(): boolean;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

/* -------------------------------------------------------------------------- */
/* peers / dialogs / users / search index                                     */
/* -------------------------------------------------------------------------- */

export const PEER_UTILS = 'peer.utils' as const;
export interface PeerUtilsService {
  getPeerId(peer: any): any;
  getPeerIdWithSelf(peer: any, myId: any): any;
  getPeerChannelId(peer: any): any;
  getPeerActiveUsernames(peer: any): string[];
  getPeerEditableUsername(peer: any): any;
  getPeerPhoto(peer: any, ignored?: any): any;
  isAnyChat(peerId: any): boolean;
  isUser(peerId: any): boolean;
  isCollectibleUsername(peer: any, username: string): boolean;
  isPeerRestricted(peer: any, skipSensitive: boolean, ignored?: any): boolean;
  isSuspiciousPeer(peerId: any, peerSettings?: any): boolean;
  getChatMigratedTo(chat: any): any;
  getPeerColorIndexById(peerId: any): number;
  getFakeUserIdForJustName(name: string): any;
  getAutoDeleteUnavailablePeerIds(): any[];
  dialogColors: readonly string[];
  describe(peerId: any): Record<string, any>;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const DIALOG_UTILS = 'dialog.utils' as const;
export interface DialogUtilsService {
  getDialogKey(dialog: any): any;
  getDialogIndex(dialog: any, indexKey?: any): any;
  getDialogIndexKey(dialog: any): any;
  getDialogThreadId(dialog: any): any;
  isDialog(dialog: any): boolean;
  isArchivedDialog(dialog: any): boolean;
  getFolderTabsOrder(order: any): any[];
  getFolderPinLimitType(limit: any): any;
  movePinnedKey(order: any, key: any, above: any, below: any): any;
  sortEntries(entries: any[], keyOf: (entry: any) => any): any[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const USER_UTILS = 'user.utils' as const;
export interface UserUtilsService {
  canSendToUser(user: any): boolean;
  getUserStatusForSort(status: any): any;
  sortContacts(contacts: any[], mode?: any): any[];
  getContactSection(contact: any): string;
  filterContacts(contacts: any[], query: string): any[];
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

export const SEARCH_INDEX = 'search.index' as const;
export interface SearchIndexService {
  index(id: any, text: string): boolean;
  indexArray(id: any, texts: string[]): boolean;
  remove(id: any): boolean;
  search(query: string): any[];
  clear(): void;
  size(): number;
  getStats(): Record<string, any>;
  isAvailable(): boolean;
}

/* -------------------------------------------------------------------------- */
/* catalog                                                                     */
/* -------------------------------------------------------------------------- */

export const FINE_DOMAIN_DEFINITIONS: FineDomainDefinition[] = [
  {
    token: FILE_DOCS,
    pluginId: 'svc.docs',
    visibility: 'trusted',
    inject: ['app.files', 'app.storage'],
    methods: [
      'getDocumentDownloadOptions', 'getDocumentInput', 'getDocumentInputFileName', 'getDocumentNameToCopy',
      'getDocumentURL', 'isPlayableDocument', 'canVideoBeAnimated', 'getAudioAttribute', 'getAudioTitles',
      'getCachedUrl', 'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: FILE_PHOTOS,
    pluginId: 'svc.photos',
    visibility: 'trusted',
    inject: ['app.files', 'app.storage'],
    methods: [
      'choosePhotoSize', 'chooseProfileVideoSize', 'getPhotoDownloadOptions', 'getPhotoInput',
      'getPhotoMediaInput', 'generatePhotoForExtendedMediaPreview', 'getStats', 'clearCache', 'isAvailable'
    ]
  },
  {
    token: FILE_WEB,
    pluginId: 'svc.web-files',
    visibility: 'trusted',
    inject: ['app.files', 'app.storage'],
    methods: [
      'getWebFileDownloadOptions', 'isWebFileLocation', 'getWebDocumentDownloadOptions', 'isWebDocument',
      'resolveDownloadOptions', 'getStats', 'clearCache', 'isAvailable'
    ]
  },
  {
    token: FILE_DOWNLOADS,
    pluginId: 'svc.downloads',
    visibility: 'trusted',
    inject: ['app.files', 'app.storage'],
    methods: [
      'download', 'enqueue', 'downloadToDisc', 'cancel', 'isDownloading', 'getActive', 'getHistory',
      'clearHistory', 'getStats', 'isAvailable'
    ]
  },
  {
    token: FILE_UPLOADS,
    pluginId: 'svc.uploads',
    visibility: 'trusted',
    inject: ['app.files', 'app.storage'],
    methods: [
      'upload', 'enqueue', 'cancel', 'retry', 'getActive', 'getHistory', 'clearHistory', 'getStats', 'isAvailable'
    ]
  },
  {
    token: CHAT_RIGHTS,
    pluginId: 'svc.chat-rights',
    visibility: 'trusted',
    inject: ['app.chats', 'app.storage'],
    methods: [
      'hasRights', 'isParticipantAdmin', 'isParticipantCreator', 'isBannedParticipant', 'isMemberParticipant',
      'getParticipantRank', 'getParticipantPeerId', 'canEditAdmin', 'canOpenAdminEditor', 'getChatMembershipAction',
      'combineParticipantBannedRights', 'removeChatBannedRightsFromParticipant', 'filterParticipantsByQuery',
      'getParticipantsCount', 'getGroupStickerSet', 'canClearHistory', 'getMemberTagRole', 'getStats', 'isAvailable'
    ]
  },
  {
    token: CHAT_COMMUNITIES,
    pluginId: 'svc.communities',
    visibility: 'trusted',
    inject: ['app.chats', 'app.storage'],
    methods: [
      'isCommunity', 'isCollapsedCommunity', 'getLinkedCommunityId', 'canRemoveCommunityPeer',
      'getCommunityAddMode', 'isCommunityLinkedPeerJoined', 'isCommunityAdminCandidate',
      'getCachedClassification', 'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: MSG_UTILS,
    pluginId: 'svc.message-utils',
    visibility: 'trusted',
    inject: ['app.messages', 'app.storage'],
    methods: [
      'canReplyToMessage', 'canSaveMessageMedia', 'canSaveMessageMediaWithNoForwards', 'canSeeMessageMedia',
      'canMessageHaveFactCheck', 'getMediaFromMessage', 'getMediaDurationFromMessage', 'getMessageThreadId',
      'getPeerIdsFromMessage', 'getPeerThreadKey', 'getPinnedMessagesKey', 'isForwardOfForward',
      'isMentionUnread', 'isMessageRestricted', 'getMessageRestrictionReason', 'isOwnMessage', 'isTempId',
      'isLocalMessage', 'repliesAreEqual', 'makeFullMid', 'splitFullMid', 'getFwdFromName',
      'isForceReplyMarkup', 'describe', 'getStats', 'isAvailable'
    ]
  },
  {
    token: MSG_REACTIONS,
    pluginId: 'svc.reactions',
    visibility: 'trusted',
    inject: ['app.messages', 'app.storage'],
    methods: [
      'createEmojiReaction', 'availableReactionToReaction', 'docIdToReaction', 'getReactionDocId',
      'reactionsEqual', 'filterReactionsAtUniqCap', 'resolveReactionsUniqMax', 'keepChosenReactions',
      'overlayChosenReactions', 'getChosenReactions', 'getChatReactionsSummary', 'getPaidReactionSendAsPeerId',
      'rememberChosen', 'getChosen', 'clearChosen', 'getStats', 'isAvailable'
    ]
  },
  {
    token: MSG_POLLS,
    pluginId: 'svc.polls',
    visibility: 'trusted',
    inject: ['app.messages', 'app.storage'],
    methods: [
      'canDeletePollAnswer', 'getActivePollVoteRestriction', 'isExpiringPollVoteRestriction',
      'classifyPollVoteError', 'precheckPollVote', 'rememberRestriction', 'getRestriction',
      'clearRestrictions', 'getPollCountryName', 'getStats', 'isAvailable'
    ]
  },
  {
    token: MSG_RICH,
    pluginId: 'svc.rich-message',
    visibility: 'trusted',
    inject: ['app.messages', 'app.storage'],
    methods: [
      'validateRichMessage', 'toInputRichMessage', 'getRichMessageMedia', 'findRichMessageDocument',
      'collectInputRichMessageReferences', 'hasRichMessageChecklist', 'toggleRichMessageChecklist',
      'resolveRichMessageMapAvailability', 'getLimits', 'getStats', 'isAvailable'
    ]
  },
  {
    token: MSG_TRANSLATION,
    pluginId: 'svc.translation',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'detectLanguageForTranslation', 'areTranslationsAvailable', 'getDoNotTranslateLanguages',
      'addDoNotTranslateLanguage', 'wrapDoNotTranslateLanguages', 'rememberDetectedLanguage',
      'getDetectedLanguage', 'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: PRIVACY_RULES,
    pluginId: 'svc.privacy',
    visibility: 'trusted',
    inject: ['app.settings', 'app.storage'],
    methods: [
      'getPrivacyRulesToKeep', 'getPrivacyRulesDetails', 'normalizeType', 'summarize', 'getStats', 'isAvailable'
    ]
  },
  {
    token: GIFT_UTILS,
    pluginId: 'svc.gifts',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'getCollectibleName', 'getStarGiftChannelPeerId', 'getStarGiftMessageTextDetails',
      'getStarGiftSendPolicy', 'getUniqueGiftAttributes', 'getWornGiftSlug', 'inputStarGiftEquals',
      'updateStarGift', 'getCachedName', 'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: BOTS_UTIL,
    pluginId: 'svc.bots',
    visibility: 'trusted',
    inject: ['app.chats', 'app.storage'],
    methods: [
      'canReportBot', 'hasBotAdminRights', 'parseBotAdminRights', 'splitBotLinkList', 'mergeBotAdminRights',
      'limitBotAdminRights', 'getBotAdminRightsForChat', 'getBotExistingAdminRights', 'getBotAddToChatScope',
      'getAddBotToChatAction', 'resolveEphemeralCommand', 'getStats', 'isAvailable'
    ]
  },
  {
    token: INLINE_BOTS,
    pluginId: 'svc.inline-bots',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'canSharePreparedMessageTo', 'generateQId', 'parseQId', 'rememberQuery', 'getQuery',
      'clearQueries', 'getStats', 'isAvailable'
    ]
  },
  {
    token: ATTACH_MENU,
    pluginId: 'svc.attach-menu',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'attachMenuBotMatchesPeer', 'getAttachMenuBotIcon', 'filterBotsForPeer', 'getCachedIcon',
      'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: NEWS_CORE,
    pluginId: 'svc.news',
    visibility: 'trusted',
    inject: ['app.chats', 'app.storage'],
    methods: [
      'groupNewsItems', 'isChannelInNews', 'getNewsAlbumKey', 'group', 'getStats', 'isAvailable'
    ]
  },
  {
    token: PAY_UTIL,
    pluginId: 'svc.payments',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'formatStarsAmount', 'starsAmountNanounits', 'getStarsSubscriptionPresentation',
      'getStarsTransactionPresentation', 'getCachedPresentation', 'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: TEXT_UTILS,
    pluginId: 'svc.text-utils',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'cleanUsername', 'clearBadCharsAndTrim', 'fixCyrillic', 'latinizeString', 'formatPhoneNumber',
      'parseVcard', 'makeGoogleMapsUrl', 'getPollCountryName', 'prepareTextWithEntitiesForCopying',
      'getCopiedTextWithEntities', 'sliceMessageEntities', 'getStats', 'isAvailable'
    ]
  },
  {
    token: EMOJI_TEXT,
    pluginId: 'svc.emoji-text',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'getEmojiSkinToneVariants', 'getEmojiSkinToneBase', 'getEmojiSkinTone', 'isEmojiWithSkinTone',
      'stripSkinTone', 'getCachedVariants', 'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: THEME_UTILS,
    pluginId: 'svc.theme-utils',
    visibility: 'trusted',
    inject: ['app.settings', 'app.storage'],
    methods: [
      'makeColorWallPaper', 'computeLockColor', 'averageColorFromImageSource', 'getRowIconBackgroundColor',
      'getRowIconBackground', 'rgbToHsv', 'freeformGradient', 'gradientPhases', 'getCachedColor',
      'clearCache', 'getStats', 'isAvailable'
    ]
  },
  {
    token: UI_SHORTCUTS,
    pluginId: 'svc.shortcuts',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'addShortcutListener', 'normalizeCombo', 'parseCombo', 'matchesCombo', 'findConflict',
      'register', 'listRegistered', 'getStats', 'isAvailable'
    ]
  },
  {
    token: SETTINGS_SEARCH,
    pluginId: 'svc.settings-search',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'search', 'getSections', 'getEntries', 'getRecent', 'bumpRecent', 'getPathKeys',
      'getDepth', 'clearRecent', 'getStats', 'isAvailable'
    ]
  },
  {
    token: PEER_UTILS,
    pluginId: 'svc.peers',
    visibility: 'trusted',
    inject: ['app.chats', 'app.storage'],
    methods: [
      'getPeerId', 'getPeerIdWithSelf', 'getPeerChannelId', 'getPeerActiveUsernames', 'getPeerEditableUsername',
      'getPeerPhoto', 'isAnyChat', 'isUser', 'isCollectibleUsername', 'isPeerRestricted', 'isSuspiciousPeer',
      'getChatMigratedTo', 'getPeerColorIndexById', 'getFakeUserIdForJustName', 'getAutoDeleteUnavailablePeerIds',
      'describe', 'getStats', 'isAvailable'
    ]
  },
  {
    token: DIALOG_UTILS,
    pluginId: 'svc.dialogs',
    visibility: 'trusted',
    inject: ['app.chats', 'app.storage'],
    methods: [
      'getDialogKey', 'getDialogIndex', 'getDialogIndexKey', 'getDialogThreadId', 'isDialog',
      'isArchivedDialog', 'getFolderTabsOrder', 'getFolderPinLimitType', 'movePinnedKey',
      'sortEntries', 'getStats', 'isAvailable'
    ]
  },
  {
    token: USER_UTILS,
    pluginId: 'svc.users-util',
    visibility: 'trusted',
    inject: ['app.users', 'app.storage'],
    methods: [
      'canSendToUser', 'getUserStatusForSort', 'sortContacts', 'getContactSection',
      'filterContacts', 'getStats', 'isAvailable'
    ]
  },
  {
    token: SEARCH_INDEX,
    pluginId: 'svc.search-index',
    visibility: 'trusted',
    inject: ['app.storage'],
    methods: [
      'index', 'indexArray', 'remove', 'search', 'clear', 'size', 'getStats', 'isAvailable'
    ]
  }
];

export const FINE_DOMAIN_TOKENS: string[] = FINE_DOMAIN_DEFINITIONS.map((definition) => definition.token);
export const FINE_DOMAIN_SERVICE_PLUGIN_IDS: string[] = FINE_DOMAIN_DEFINITIONS.map((definition) => definition.pluginId);

export type FineServiceMap = {
  [FILE_DOCS]: FileDocsService;
  [FILE_PHOTOS]: FilePhotosService;
  [FILE_WEB]: FileWebService;
  [FILE_DOWNLOADS]: FileDownloadsService;
  [FILE_UPLOADS]: FileUploadsService;
  [CHAT_RIGHTS]: ChatRightsService;
  [CHAT_COMMUNITIES]: ChatCommunitiesService;
  [MSG_UTILS]: MsgUtilsService;
  [MSG_REACTIONS]: MsgReactionsService;
  [MSG_POLLS]: MsgPollsService;
  [MSG_RICH]: MsgRichService;
  [MSG_TRANSLATION]: MsgTranslationService;
  [PRIVACY_RULES]: PrivacyRulesService;
  [GIFT_UTILS]: GiftUtilsService;
  [BOTS_UTIL]: BotsUtilService;
  [INLINE_BOTS]: InlineBotsService;
  [ATTACH_MENU]: AttachMenuService;
  [NEWS_CORE]: NewsCoreService;
  [PAY_UTIL]: PayUtilService;
  [TEXT_UTILS]: TextUtilsService;
  [EMOJI_TEXT]: EmojiTextService;
  [THEME_UTILS]: ThemeUtilsService;
  [UI_SHORTCUTS]: UiShortcutsService;
  [SETTINGS_SEARCH]: SettingsSearchService;
  [PEER_UTILS]: PeerUtilsService;
  [DIALOG_UTILS]: DialogUtilsService;
  [USER_UTILS]: UserUtilsService;
  [SEARCH_INDEX]: SearchIndexService;
};

export type FineServiceToken = keyof FineServiceMap;
export type FineServiceOf<K extends FineServiceToken> = FineServiceMap[K];

declare module 'cordis' {
  interface Context {
    'file.docs': FileDocsService;
    'file.photos': FilePhotosService;
    'file.web': FileWebService;
    'file.downloads': FileDownloadsService;
    'file.uploads': FileUploadsService;
    'chat.rights': ChatRightsService;
    'chat.communities': ChatCommunitiesService;
    'msg.utils': MsgUtilsService;
    'msg.reactions': MsgReactionsService;
    'msg.polls': MsgPollsService;
    'msg.rich': MsgRichService;
    'msg.translation': MsgTranslationService;
    'privacy.rules': PrivacyRulesService;
    'gift.utils': GiftUtilsService;
    'bots.util': BotsUtilService;
    'inline.bots': InlineBotsService;
    'attach.menu': AttachMenuService;
    'news.core': NewsCoreService;
    'pay.util': PayUtilService;
    'text.utils': TextUtilsService;
    'emoji.text': EmojiTextService;
    'theme.utils': ThemeUtilsService;
    'ui.shortcuts': UiShortcutsService;
    'settings.search': SettingsSearchService;
    'peer.utils': PeerUtilsService;
    'dialog.utils': DialogUtilsService;
    'user.utils': UserUtilsService;
    'search.index': SearchIndexService;
  }
}
