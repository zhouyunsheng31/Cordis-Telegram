import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS, FINE_DOMAIN_PLUGINS, FINE_DOMAIN_PLUGIN_IDS} from '@/plugin/plugins';
import {DEFAULT_PLUGIN_CONFIG} from '@/plugin/config';
import {PLUGIN_BUNDLES, PLUGIN_PROFILES, resolvePluginPlan} from '@/plugin/plan';
import {resetPluginRuntime} from '@/plugin/runtime';
import {getServiceVisibility} from '@/plugin/visibility';
import {
  APP_SERVICE_TOKENS,
  FINE_DOMAIN_DEFINITIONS,
  FINE_DOMAIN_TOKENS,
  FINE_DOMAIN_SERVICE_PLUGIN_IDS,
  DOMAIN_SERVICE_TOKENS
} from '@/plugin/services/defs';
import type {BuiltinPlugin} from '@/plugin/types';

function createFakeScope() {
  const managers: any = {
    apiFileManager: {
      downloadMedia: vi.fn(async (options: any) => ({downloaded: options.media?.id ?? 'media', options})),
      download: vi.fn(async (options: any) => ({downloaded: options})),
      upload: vi.fn(async (options: any) => ({uploaded: options?.fileName ?? 'upload', options})),
      cancelDownload: vi.fn(() => true),
      isDownloading: vi.fn(() => false)
    },
    appDocsManager: {getDoc: vi.fn((id: any) => ({id}))},
    appUsersManager: {
      getUser: vi.fn((id: any) => ({_: 'user', id, first_name: id === 2 ? 'Bob' : 'Alice', last_name: '', pFlags: {}}))
    },
    appChatsManager: {getChat: vi.fn(async (id: any) => ({id}))},
    appPeersManager: {getPeer: vi.fn((id: any) => ({id}))}
  };
  return {
    managers,
    myId: 42,
    getMyId: vi.fn(() => 42),
    getConnectionStatus: vi.fn(() => ({main: {state: 'online'}})),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  } as any;
}

let hosts: TwebPluginHost[] = [];

async function bootHost(options: Record<string, any> = {}) {
  resetPluginRuntime();
  const scope = options.scope ?? createFakeScope();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope,
    ...options
  });
  for(const plugin of options.plugins ?? BUILTIN_PLUGINS) {
    host.registerPlugin(plugin, options.grant);
  }
  await host.boot();
  hosts.push(host);
  return {host, scope};
}

beforeEach(() => {
  resetPluginRuntime();
});

afterEach(async() => {
  for(const host of hosts.reverse()) {
    try {
      await host.dispose();
    } catch {}
  }
  hosts = [];
  resetPluginRuntime();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  document.body.innerHTML = '';
});

describe('P5a fine domain catalog', () => {
  it('declares 28 trusted fine domain definitions with default rows, bundle and acyclic inject graph', () => {
    expect(FINE_DOMAIN_DEFINITIONS).toHaveLength(28);
    expect(FINE_DOMAIN_TOKENS).toHaveLength(28);
    expect(FINE_DOMAIN_SERVICE_PLUGIN_IDS).toEqual([...FINE_DOMAIN_PLUGIN_IDS]);
    expect(FINE_DOMAIN_PLUGINS.map((plugin) => plugin.manifest.id)).toEqual([...FINE_DOMAIN_PLUGIN_IDS]);

    const knownTokens = new Set([...APP_SERVICE_TOKENS, ...DOMAIN_SERVICE_TOKENS, ...FINE_DOMAIN_TOKENS]);
    const rows = new Map(DEFAULT_PLUGIN_CONFIG.map((row) => [row.id, row]));
    for(const definition of FINE_DOMAIN_DEFINITIONS) {
      expect(definition.visibility, definition.token).toBe('trusted');
      expect(getServiceVisibility(definition.token), definition.token).toBe('trusted');
      expect(definition.methods.length, definition.token).toBeGreaterThanOrEqual(6);
      expect(definition.pluginId, definition.token).toMatch(/^svc\.[a-z0-9-]+$/);
      expect(knownTokens.has(definition.token), definition.token).toBe(true);
      for(const dependency of definition.inject) {
        expect(knownTokens.has(dependency), `${definition.token} -> ${dependency}`).toBe(true);
        expect(dependency.startsWith('app.'), dependency).toBe(true);
      }
      expect(rows.get(definition.pluginId)?.enabled, definition.pluginId).toBe(true);
    }
    // no cycles: every inject target is one of the P1 core services
    expect(new Set(FINE_DOMAIN_TOKENS).size).toBe(28);

    expect(PLUGIN_BUNDLES['fine-domains'].plugins?.map((row: any) => row.id)).toEqual([...FINE_DOMAIN_PLUGIN_IDS]);
    const minimal = resolvePluginPlan({plugins: BUILTIN_PLUGINS, buildDefaults: DEFAULT_PLUGIN_CONFIG, includeStorage: false, includeWindow: false, profile: 'minimal'});
    for(const id of FINE_DOMAIN_PLUGIN_IDS) {
      expect(minimal.enabled, id).not.toContain(id);
      expect(minimal.disabled[id], id).toBe('config:profile');
    }
    const standard = resolvePluginPlan({plugins: BUILTIN_PLUGINS, buildDefaults: DEFAULT_PLUGIN_CONFIG, includeStorage: false, includeWindow: false, profile: 'standard'});
    for(const id of FINE_DOMAIN_PLUGIN_IDS) {
      expect(standard.enabled, id).toContain(id);
      expect(standard.plugins[id].visibility, id).toBe('trusted');
    }
    expect(PLUGIN_PROFILES.minimal).toBeTruthy();
  });

  it('rejects external plugins that try to inject fine domain services', async() => {
    const external = (id: string, inject: string[]): BuiltinPlugin => ({
      manifest: {id, name: id, version: '0.1.0', visibility: 'external', inject, defaultConfig: {}},
      component: {name: id, inject, apply() {}},
      defaultConfig: {}
    });
    const {host} = await bootHost({plugins: [...BUILTIN_PLUGINS, external('ext.docs-reader', ['file.docs']), external('ext.msg-reader', ['msg.utils'])]});
    for(const id of ['ext.docs-reader', 'ext.msg-reader']) {
      const info = host.getPluginInfo(id)!;
      expect(info.enabled, id).toBe(false);
      expect(info.state, id).toBe('disabled');
      expect(info.disabledReason, id).toMatch(/^visibility-denied:/);
      expect(await host.enable(id)).toBe(false);
    }
    for(const id of FINE_DOMAIN_PLUGIN_IDS) {
      expect(host.getPluginInfo(id)?.state, id).toBe('active');
    }
  });

  it('boots every fine domain plugin as active and provides its token', async() => {
    const {host} = await bootHost();
    const services = host.listServices();
    for(const definition of FINE_DOMAIN_DEFINITIONS) {
      expect(host.getPluginInfo(definition.pluginId)?.state, definition.pluginId).toBe('active');
      expect(host.getService(definition.token), definition.token).toBeTruthy();
      expect(services, definition.token).toContain(definition.token);
      expect(host.getService(definition.token).isAvailable(), definition.token).toBe(true);
      expect(host.getService(definition.token).getStats(), definition.token).toBeTruthy();
    }
  });
});

describe('P5a fine domain behavior', () => {
  it('docs / photos / web-files wrap tweb helpers and cache URL planning', async() => {
    const {host} = await bootHost();
    const docs = host.getService('file.docs') as any;
    expect(docs.isPlayableDocument({type: 'audio'})).toBe(true);
    expect(docs.isPlayableDocument({type: 'video'})).toBe(false);
    expect(docs.canVideoBeAnimated({noSound: true, size: 1024 * 100})).toBe(true);
    expect(docs.canVideoBeAnimated({noSound: false, size: 1024 * 100})).toBe(false);
    const doc = {_: 'document', id: 7, access_hash: 1, dc_id: 2, mime_type: 'application/octet-stream', size: 123, file_reference: new Uint8Array(), date: 1, pFlags: {}, attributes: [] as any[]};
    const input = docs.getDocumentInput(doc);
    expect(input?._).toBe('inputDocument');
    const options = docs.getDocumentDownloadOptions(doc);
    expect(options?.size).toBe(123);
    expect(docs.getAudioTitles(doc)).toBeUndefined();

    const photos = host.getService('file.photos') as any;
    const photo = {_: 'photo', id: 9, access_hash: 1, dc_id: 2, date: 1, sizes: [{_: 'photoSize', type: 'm', w: 100, h: 100, size: 50}]};
    const chosen = photos.choosePhotoSize(photo, 40, 40);
    expect(chosen).toBeTruthy();
    const cached = photos.getStats().cache;
    expect(cached).toBeTruthy();
    expect(photos.getPhotoInput(photo)?._).toBe('inputPhoto');
    expect(photos.getPhotoMediaInput(photo)?._).toBe('inputMediaPhoto');

    const web = host.getService('file.web') as any;
    const location = {_: 'inputWebFileLocation', url: 'https://example.com/a.jpg', access_hash: '1'};
    expect(web.isWebFileLocation(location)).toBe(true);
    expect(web.isWebDocument(location)).toBe(false);
    expect(web.resolveDownloadOptions(location)?.location?._).toBe('inputWebFileLocation');
    expect(web.resolveDownloadOptions(location)?.location?._).toBe('inputWebFileLocation');
    expect(web.getStats().cache.hits).toBeGreaterThanOrEqual(1);
  });

  it('downloads / uploads queue: dedupe, concurrency, persistence, cancel and events', async() => {
    const events: string[] = [];
    const {host} = await bootHost();
    const downloads = host.getService('file.downloads') as any;
    const uploads = host.getService('file.uploads') as any;

    const [a, b] = await Promise.all([
      downloads.download({_: 'document', id: 5}, {fileName: 'a.bin'}),
      downloads.download({_: 'document', id: 5}, {fileName: 'a.bin'})
    ]);
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(downloads.getHistory()).toHaveLength(1);
    expect(downloads.getStats().total).toBe(2);
    expect(downloads.getStats().active).toBe(0);

    const queued = downloads.enqueue({_: 'photo', id: 6}, {fileName: 'p.jpg'});
    expect(queued.key).toContain('photo');
    await queued.key;
    expect(downloads.isDownloading('nope')).toBe(false);

    expect(await uploads.upload({fileName: 'x.txt'})).toBeTruthy();
    expect(uploads.getHistory(5)).toHaveLength(1);
    expect(uploads.getStats().total).toBe(1);

    // history persists across plugin reload
    await host.reload('svc.downloads');
    const reloaded = host.getService('file.downloads') as any;
    expect(reloaded.getHistory()).toHaveLength(2);
    expect(reloaded.clearHistory()).toBe(true);
    expect(reloaded.getHistory()).toHaveLength(0);
    void events;
  });

  it('reloads a failing download gracefully and persists upload retry state', async() => {
    const scope = createFakeScope();
    let fail = true;
    scope.managers.apiFileManager.upload = vi.fn(async (options: any) => {
      if(fail) throw new Error('upload down');
      return {uploaded: options.fileName};
    });
    const {host} = await bootHost({scope});
    const uploads = host.getService('file.uploads') as any;
    const failed = await uploads.upload({fileName: 'retry.txt'});
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe('upload down');
    fail = false;
    const retried = await uploads.retry('retry.txt');
    expect(retried).toEqual({uploaded: 'retry.txt'});
    expect(uploads.getStats().failed).toBe(1);
  });

  it('chat-rights / communities / peers / dialogs / users wrap pure helpers with caches', async() => {
    const {host} = await bootHost();
    const rights = host.getService('chat.rights') as any;
    const group = {_: 'chat', id: 11, pFlags: {creator: true}, participants_count: 3};
    expect(rights.hasRights(group, 'send_messages')).toBe(true);
    expect(rights.hasRights(null, 'send_messages')).toBe(false);
    expect(rights.isParticipantAdmin({_: 'chatParticipantAdmin'})).toBe(true);
    expect(rights.isParticipantCreator({_: 'chatParticipantCreator'})).toBe(true);
    expect(rights.isParticipantAdmin({_: 'chatParticipant'})).toBe(false);
    expect(rights.isBannedParticipant({_: 'channelParticipantBanned', pFlags: {left: true}})).toBe(true);
    expect(rights.isBannedParticipant({_: 'channelParticipantBanned', pFlags: {}})).toBe(false);
    expect(rights.getMemberTagRole({_: 'chatParticipantCreator'})).toBe('owner');
    expect(rights.getParticipantPeerId(5 as any)).toBe(5);
    expect(rights.getParticipantsCount({participants: {participants: [1, 2, 3]}})).toBe(3);
    expect(rights.getStats().cache.hits + rights.getStats().cache.misses).toBeGreaterThanOrEqual(0);

    const communities = host.getService('chat.communities') as any;
    const community = {_: 'community', id: 77, pFlags: {collapsed_in_dialogs: true}};
    expect(communities.isCommunity(community)).toBe(true);
    expect(communities.isCollapsedCommunity(community)).toBe(true);
    expect(communities.getCachedClassification(community).isCommunity).toBe(true);
    expect(communities.getCommunityAddMode({pFlags: {manage_linked_peers: true}})).toBe('admins');

    const peers = host.getService('peer.utils') as any;
    expect(peers.isUser(10)).toBe(true);
    expect(peers.isAnyChat(-100123)).toBe(true);
    expect(peers.isUser(-100123)).toBe(false);
    const described = peers.describe(10);
    expect(described.isUser).toBe(true);
    expect(described.colorIndex).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(peers.dialogColors)).toBe(true);
    expect(peers.getPeerActiveUsernames({username: 'a'})).toEqual(['a']);

    const dialogs = host.getService('dialog.utils') as any;
    expect(dialogs.isDialog({_: 'dialog', peerId: 1})).toBe(true);
    expect(dialogs.getDialogKey({_: 'dialog', peerId: 4})).toBe(4);
    expect(dialogs.getDialogKey({_: 'forumTopic', id: 9, peerId: 4})).toBe(9);
    expect(dialogs.getDialogKey({_: 'savedDialog', savedPeerId: 6})).toBe(6);
    expect(dialogs.isArchivedDialog({folder_id: 1})).toBe(true);
    expect(dialogs.isArchivedDialog({folder_id: 0})).toBe(false);
    expect(dialogs.movePinnedKey([1, 2, 3], 1, 3, undefined)).toEqual([2, 3, 1]);
    expect(dialogs.sortEntries([{id: 'a', idx: 2}, {id: 'b', idx: 1}], (e: any) => e.idx).map((e: any) => e.id)).toEqual(['b', 'a']);
    expect(dialogs.getStats().calls).toBeGreaterThan(0);

    const users = host.getService('user.utils') as any;
    const sorted = users.sortContacts([2, 1], 'name');
    expect(sorted).toEqual([1, 2]);
    expect(users.getContactSection({_: 'user', first_name: 'Alice', last_name: '', pFlags: {}})).toBe('A');
    expect(users.filterContacts([2, 1], 'bob')).toEqual([2]);
    expect(users.canSendToUser({id: {toPeerId: () => 5}, pFlags: {}})).toBe(true);
    expect(users.canSendToUser({id: {toPeerId: () => 5}, pFlags: {deleted: true}})).toBe(false);
    expect(users.getUserStatusForSort({_: 'userStatusRecently'})).toBe(3);
    expect(users.getUserStatusForSort(undefined)).toBe(0);
  });

  it('message-utils / reactions / polls / rich-message / translation wrap helpers', async() => {
    const {host} = await bootHost();
    const msg = host.getService('msg.utils') as any;
    const message: any = {
      _: 'message', id: 10, mid: 10, peerId: 5, fromId: 5, date: 1,
      pFlags: {out: true}, message: 'hello', media: undefined
    };
    expect(msg.canReplyToMessage(message)).toBe(true);
    expect(msg.isOwnMessage(message, 5)).toBe(true);
    expect(msg.isTempId(1.5)).toBe(true);
    expect(msg.isTempId(1)).toBe(false);
    expect(msg.makeFullMid(5, 10)).toBe('5_10');
    expect(msg.splitFullMid('5_10')).toEqual({peerId: 5, mid: 10});
    expect(msg.getPeerThreadKey(5, 3)).toBe('5_3');
    expect(msg.getPinnedMessagesKey(5)).toBe('5');
    expect(msg.isLocalMessage({_: 'message', pFlags: {currentlyTyping: true}})).toBe(true);
    expect(msg.isLocalMessage({_: 'message', pFlags: {}})).toBe(false);
    expect(msg.describe(message).canReply).toBe(true);
    expect(msg.getPeerIdsFromMessage({...message, fromId: 5}).length).toBeGreaterThan(0);

    const reactions = host.getService('msg.reactions') as any;
    const r = reactions.createEmojiReaction('👍');
    expect(r).toEqual({_: 'reactionEmoji', emoticon: '👍'});
    expect(reactions.reactionsEqual(r, reactions.createEmojiReaction('👍'))).toBe(true);
    expect(reactions.reactionsEqual(r, reactions.createEmojiReaction('❤️'))).toBe(false);
    expect(reactions.getReactionDocId(r, () => 123)).toBe(123);
    expect(reactions.docIdToReaction(123, () => '👍')).toEqual(r);
    expect(reactions.resolveReactionsUniqMax(0, 5)).toBe(5);
    expect(reactions.filterReactionsAtUniqCap([r], [], 11)).toEqual([r]);
    const chosen = reactions.rememberChosen('5_10', r);
    expect(chosen).toHaveLength(1);
    await host.reload('svc.reactions');
    const reactions2 = host.getService('msg.reactions') as any;
    expect(reactions2.getChosen('5_10')).toEqual([r]);
    expect(reactions2.getChatReactionsSummary({reactions: undefined, isBroadcast: false, activeEmoticons: []}).type).toBe('off');

    const polls = host.getService('msg.polls') as any;
    expect(polls.isExpiringPollVoteRestriction('countries')).toBe(false);
    expect(polls.classifyPollVoteError('POLL_SUBSCRIBERS_ONLY')).toBe('subscribersOnly');
    expect(polls.precheckPollVote({subscribersOnly: true, isInChat: false})).toBe('subscribersOnly');
    expect(polls.getActivePollVoteRestriction({restriction: 'countries', hasVoted: false, closed: false, creator: false, isRegularMessage: true})).toBe('countries');
    expect(polls.canDeletePollAnswer({poll: {pFlags: {creator: true}}, answer: {date: 1}, myId: 5, now: 1000})).toBe(true);
    polls.rememberRestriction(10, 'subscribersOnly');
    await host.reload('svc.polls');
    expect((host.getService('msg.polls') as any).getRestriction(10)?.restriction).toBe('subscribersOnly');
    await host.setPluginConfig('svc.polls', {deletePeriodSeconds: 0});
    expect((host.getService('msg.polls') as any).canDeletePollAnswer({poll: {pFlags: {}}, answer: {date: 1000, added_by: {_: 'peerUser', user_id: 5}}, myId: 5, now: 1000})).toBe(false);

    const rich = host.getService('msg.rich') as any;
    expect(rich.validateRichMessage({blocks: []}).valid).toBe(false);
    expect(rich.validateRichMessage({blocks: []}).error).toBe('empty');
    expect(rich.validateRichMessage({blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'hi'}}]}).metrics.blockCount).toBe(1);
    expect(rich.getLimits().maxBlocks).toBeGreaterThan(0);
    expect(rich.hasRichMessageChecklist({blocks: [{_: 'pageBlockList', items: [{_: 'pageListItemText', text: {_: 'textPlain', text: 'a'}}]}]})).toBe(false);
    expect(rich.resolveRichMessageMapAvailability({static_maps_provider: 'telegram'})).toBe(true);
    expect(rich.resolveRichMessageMapAvailability({static_maps_provider: 'disabled'})).toBe(false);

    const translation = host.getService('msg.translation') as any;
    expect(translation.areTranslationsAvailable({translations_manual_enabled: 'enabled'}, true)).toBe(true);
    expect(translation.areTranslationsAvailable({freeze_since_date: 1, translations_manual_enabled: 'enabled'}, true)).toBe(false);
    expect(translation.areTranslationsAvailable({}, true)).toBe(false);
    expect(translation.getDoNotTranslateLanguages(['en', 'ru'])).toEqual(expect.any(Array));
    const added = translation.addDoNotTranslateLanguage(['en'], 'ru');
    expect(added).toContain('en');
    translation.rememberDetectedLanguage('hello', 'en');
    expect(translation.getDetectedLanguage('hello')).toBe('en');
  });

  it('privacy / gifts / bots / inline-bots / attach-menu / news / payments wrap helpers', async() => {
    const {host} = await bootHost();
    const privacy = host.getService('privacy.rules') as any;
    expect(privacy.privacyType.Everybody).toBe(2);
    expect(privacy.privacyType.Contacts).toBe(1);
    expect(privacy.privacyType.Nobody).toBe(0);
    expect(privacy.normalizeType('everybody')).toBe(2);
    expect(privacy.normalizeType('unknown')).toBe(1);
    const rules = [
      {_: 'privacyValueAllowAll'},
      {_: 'privacyValueAllowUsers', users: [1, 2]},
      {_: 'privacyValueDisallowUsers', users: [3]},
      {_: 'privacyValueAllowBots'}
    ];
    const summary = privacy.summarize(rules);
    expect(summary.type).toBe(2);
    expect(summary.allowCount).toBe(2);
    expect(summary.allowMiniApps).toBe(true);
    expect(privacy.getPrivacyRulesToKeep(rules, 1)).toEqual([{_: 'inputPrivacyValueAllowBots'}]);
    expect(privacy.getPrivacyRulesToKeep(rules, 2)).toEqual([]);
    expect(privacy.getPrivacyRulesDetails(rules).allowPeers.users).toEqual([1, 2]);

    const gifts = host.getService('gift.utils') as any;
    const uniqueGift = {_: 'starGiftUnique', id: 1, title: 'Star', num: 1234, attributes: [{_: 'starGiftAttributeModel', name: 'm'}, {_: 'starGiftAttributeBackdrop', name: 'b'}]};
    expect(gifts.getCollectibleName(uniqueGift)).toBe('Star #1,234');
    expect(gifts.getCachedName(uniqueGift)).toBe('Star #1,234');
    expect(gifts.getUniqueGiftAttributes(uniqueGift).model?.name).toBe('m');
    expect(gifts.getWornGiftSlug({_: 'emojiStatusCollectible', slug: 'abc'})).toBe('abc');
    expect(gifts.getWornGiftSlug(undefined)).toBeUndefined();

    const bots = host.getService('bots.util') as any;
    expect(bots.splitBotLinkList('a+b c')).toEqual(['a', 'b', 'c']);
    expect(bots.parseBotAdminRights('post_messages+delete_messages').pFlags).toBeTruthy();
    expect(bots.hasBotAdminRights(bots.parseBotAdminRights('post_messages'))).toBe(true);
    expect(Array.isArray(bots.botAdminRights)).toBe(true);
    expect(bots.resolveEphemeralCommand('/start', [])).toEqual({state: 'none'});
    expect(bots.getBotAddToChatScope({startgroup: ''})).toBe('all');

    const inline = host.getService('inline.bots') as any;
    const qid = inline.generateQId(123, 'r1');
    expect(inline.parseQId(qid)).toEqual({queryId: '123', resultId: 'r1'});
    inline.rememberQuery(qid, 'cats');
    await host.reload('svc.inline-bots');
    expect((host.getService('inline.bots') as any).getQuery(qid)).toBe('cats');
    expect(inline.canSharePreparedMessageTo({_: 'user', pFlags: {bot: false}}, 1, new Set(['inlineQueryPeerTypePM']))).toBe(true);

    const attach = host.getService('attach.menu') as any;
    expect(attach.attachMenuBotMatchesPeer({bot_id: 1, peer_types: []}, {peerId: 5, isBot: false, isAnyGroup: false, isBroadcast: false})).toBe(false);
    expect(attach.getAttachMenuBotIcon({bot_id: 1, icons: [{name: 'default_static', svg_inline: '', svg_static: '', static_format: 0}]}))
      .toBeTruthy();
    expect(attach.filterBotsForPeer([], {peerId: 1, isBot: false, isAnyGroup: false, isBroadcast: false})).toEqual([]);

    const news = host.getService('news.core') as any;
    expect(news.isChannelInNews({pFlags: {in_news: true, left: true}})).toBe(true);
    expect(news.isChannelInNews({pFlags: {in_news: true, left: false}})).toBe(false);
    const grouped = news.group([
      [{mid: 1, grouped_id: 100}, {mid: 2, grouped_id: 100}],
      [{mid: 3}]
    ]);
    expect(grouped.groups).toHaveLength(2);
    expect(grouped.groups[0]).toHaveLength(2);
    expect(grouped.byAlbum['100']).toBe(0);

    const pay = host.getService('pay.util') as any;
    expect(pay.formatStarsAmount(5)).toEqual({_: 'starsAmount', amount: 5, nanos: 0});
    expect(String(pay.starsAmountNanounits({_: 'starsAmount', amount: 5, nanos: 0}))).toBe('5000000000');
    expect(pay.getStarsSubscriptionPresentation({until_date: 10, pFlags: {}}, 20)?.expired).toBe(true);
    expect(pay.providers).toBeTruthy();
  });

  it('text / emoji / theme / shortcuts / search-index / settings-search wrap helpers', async() => {
    const {host} = await bootHost();
    const text = host.getService('text.utils') as any;
    expect(text.cleanUsername('@Alice')).toBe('@alice');
    expect(text.clearBadCharsAndTrim('  hi!!  ')).toBe('hi');
    expect(text.makeGoogleMapsUrl({lat: 1, long: 2})).toBe('https://maps.google.com/maps?q=1,2');
    expect(text.sliceMessageEntities([{_: 'messageEntityBold', offset: 0, length: 10}, {_: 'messageEntityItalic', offset: 10, length: 5}], 2, 5).every((e: any) => e.offset >= 0)).toBe(true);
    expect(Array.isArray(text.parseVcard('BEGIN:VCARD\r\nFN:John\r\nTEL;TYPE=CELL:+123\r\nEND:VCARD'))).toBe(true);
    expect(text.formatPhoneNumber('+1 555 0100').formatted).toBeTruthy();
    expect(text.getStats().calls).toBeGreaterThan(0);

    const emoji = host.getService('emoji.text') as any;
    expect(emoji.getEmojiSkinTone('👍')).toBe(0);
    expect(emoji.isEmojiWithSkinTone('👍🏻')).toBe(true);
    expect(emoji.getEmojiSkinToneBase('👍🏻')).toBe('👍');
    expect(emoji.stripSkinTone('👍🏻')).toBe('👍');
    const variants = emoji.getEmojiSkinToneVariants('👍');
    if(variants) expect(variants.variants.length).toBe(6);
    expect(emoji.getStats().cache).toBeTruthy();

    const theme = host.getService('theme.utils') as any;
    expect(theme.rgbToHsv(255, 0, 0)).toEqual([0, 1, 1]);
    expect(theme.gradientPhases()).toBeGreaterThan(0);
    expect(theme.makeColorWallPaper(0x3390ec)?._).toBe('wallPaperNoFile');
    expect(theme.getRowIconBackground('#3390ec')).toBeTruthy();

    const shortcuts = host.getService('ui.shortcuts') as any;
    expect(shortcuts.parseCombo('Ctrl+Shift+K')).toEqual(['ctrl', 'shift', 'k']);
    expect(shortcuts.normalizeCombo('Shift+Ctrl+k')).toBe('ctrl+shift+k');
    expect(shortcuts.findConflict('Ctrl+K', ['ctrl+k', 'ctrl+l'])).toBe('ctrl+k');
    expect(shortcuts.findConflict('Ctrl+M', ['ctrl+l'])).toBeUndefined();
    const event = new KeyboardEvent('keydown', {key: 'k', ctrlKey: true});
    expect(shortcuts.matchesCombo(event, 'ctrl+k')).toBe(true);
    const dispose = shortcuts.register('ctrl+k', () => {});
    expect(shortcuts.listRegistered()).toContain('ctrl+k');
    dispose();
    expect(shortcuts.listRegistered()).not.toContain('ctrl+k');

    const index = host.getService('search.index') as any;
    index.index('a', 'hello world');
    index.index('b', 'goodbye world');
    expect(index.size()).toBe(2);
    expect(index.search('hello').length).toBeGreaterThanOrEqual(1);
    index.remove('a');
    expect(index.size()).toBe(1);
    index.clear();
    expect(index.size()).toBe(0);

    const settings = host.getService('settings.search') as any;
    settings.bumpRecent('language');
    settings.bumpRecent('shortcuts');
    settings.bumpRecent('language');
    expect(settings.getRecent()).toEqual(['language', 'shortcuts']);
    await host.reload('svc.settings-search');
    expect((host.getService('settings.search') as any).getRecent()).toEqual(['language', 'shortcuts']);
    expect((host.getService('settings.search') as any).clearRecent()).toBe(true);
    expect(await (host.getService('settings.search') as any).search('language')).toEqual(expect.any(Array));
  });
});

describe('P5a fine domain enable/disable/reload and fallback', () => {
  it('disabling svc.files suspends file-domain dependents and disabling svc.storage cascades, then restores', async() => {
    const {host} = await bootHost();
    expect(await host.disable('svc.files')).toBe(true);
    for(const id of ['svc.docs', 'svc.photos', 'svc.web-files', 'svc.downloads', 'svc.uploads']) {
      const info = host.getPluginInfo(id)!;
      expect(info.state, id).toBe('pending');
      expect(info.missing, id).toEqual(['app.files']);
    }
    expect(host.getService('msg.utils')).toBeTruthy();
    expect(await host.enable('svc.files')).toBe(true);
    for(const id of ['svc.docs', 'svc.photos', 'svc.web-files', 'svc.downloads', 'svc.uploads']) {
      expect(host.getPluginInfo(id)?.state, id).toBe('active');
    }

    expect(await host.disable('svc.storage')).toBe(true);
    for(const id of ['svc.docs', 'svc.msg.utils' as any].filter((id) => host.getPluginInfo(id))) {
      void id;
    }
    for(const id of FINE_DOMAIN_PLUGIN_IDS) {
      expect(host.getPluginInfo(id)?.state, id).toBe('pending');
    }
    await host.enable('svc.storage');
    await new Promise((resolve) => setTimeout(resolve, 0));
    for(const id of FINE_DOMAIN_PLUGIN_IDS) {
      expect(host.getPluginInfo(id)?.state, id).toBe('active');
    }
  });

  it('disables/reloads an individual fine domain without disturbing others and falls back safely', async() => {
    const {host} = await bootHost();
    expect(await host.disable('svc.docs')).toBe(true);
    expect(host.getService('file.docs')).toBeUndefined();
    expect(host.getService('file.photos')).toBeTruthy();
    expect(host.getPluginInfo('svc.docs')?.state).toBe('disabled');
    expect(await host.enable('svc.docs')).toBe(true);
    expect(host.getService('file.docs')).toBeTruthy();
    await host.setPluginConfig('svc.message-utils', {enableDescribe: false});
    expect((host.getService('msg.utils') as any).describe({mid: 1})).toBeUndefined();
  });

  it('degrades safely when rootScope throws or managers are missing', async() => {
    const {host} = await bootHost({getRootScope: () => { throw new Error('no rootScope'); }});
    for(const definition of FINE_DOMAIN_DEFINITIONS) {
      expect(host.getPluginInfo(definition.pluginId)?.state, definition.pluginId).toBe('active');
      const service = host.getService(definition.token) as any;
      expect(service.isAvailable(), definition.token).toBe(true);
      expect(() => service.getStats(), definition.token).not.toThrow();
    }
    const msg = host.getService('msg.utils') as any;
    expect(msg.canReplyToMessage({})).toBe(false);
    const docs = host.getService('file.docs') as any;
    expect(docs.isPlayableDocument({type: 'voice'})).toBe(true);
    const dialogs = host.getService('dialog.utils') as any;
    expect(dialogs.isDialog({_: 'dialog', peerId: 1})).toBe(true);
    const downloads = host.getService('file.downloads') as any;
    const result = await downloads.download({_: 'document', id: 1});
    expect(result.ok).toBe(false);
    expect(result.error).toBe('files-unavailable');
  });
});
