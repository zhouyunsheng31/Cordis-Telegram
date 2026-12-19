/*
 * Provider plugins: P5a fine-grained domain services (28 plugins).
 *
 * Each plugin follows the P3a pattern: trusted `app-service` provider, injects
 * its declared core `app.*` services, constructs the real domain service from
 * `src/plugin/domains/fine/*`, registers `dispose()` on its fiber and provides
 * the Service Definition token.
 */

import type {BuiltinPlugin} from '../../types';
import {APP_FILES} from '../../services/defs';
import {FINE_DOMAIN_DEFINITIONS, type FineDomainDefinition} from '../../services/defs/fine';
import {
  createDocsDomain, normalizeDocsConfig,
  createPhotosDomain, normalizePhotosConfig,
  createWebFilesDomain, normalizeWebFilesConfig,
  createDownloadsDomain, normalizeDownloadsConfig,
  createUploadsDomain, normalizeUploadsConfig
} from '../../domains/fine/files';
import {
  createChatRightsDomain, normalizeChatRightsConfig,
  createCommunitiesDomain, normalizeCommunitiesConfig,
  createPeersDomain, normalizePeersConfig,
  createDialogsDomain, normalizeDialogsConfig,
  createUsersUtilDomain, normalizeUsersUtilConfig
} from '../../domains/fine/chats';
import {
  createMsgUtilsDomain, normalizeMsgUtilsConfig,
  createReactionsDomain, normalizeReactionsConfig,
  createPollsDomain, normalizePollsConfig,
  createRichMessageDomain, normalizeRichMessageConfig,
  createTranslationDomain, normalizeTranslationConfig
} from '../../domains/fine/messages';
import {
  createPrivacyDomain, normalizePrivacyConfig,
  createGiftsDomain, normalizeGiftsConfig,
  createBotsDomain, normalizeBotsConfig,
  createInlineBotsDomain, normalizeInlineBotsConfig,
  createAttachMenuDomain, normalizeAttachMenuConfig,
  createNewsDomain, normalizeNewsConfig,
  createPayDomain, normalizePayConfig,
  createTextUtilsDomain, normalizeTextUtilsConfig,
  createEmojiTextDomain, normalizeEmojiTextConfig,
  createThemeUtilsDomain, normalizeThemeUtilsConfig,
  createShortcutsDomain, normalizeShortcutsConfig,
  createSettingsSearchDomain, normalizeSettingsSearchConfig,
  createSearchIndexDomain, normalizeSearchIndexConfig
} from '../../domains/fine/misc';
import {defineDomainServicePlugin, getInjected} from './plugin';

type Spec = {
  id: string;
  name: string;
  description: string;
  tags: string[];
  defaultConfig: Record<string, any>;
  create: (deps: any) => any;
  needsFiles?: boolean;
};

const SPECS: Spec[] = [
  {
    id: 'svc.docs',
    name: '文档域（file.docs）',
    description: '文档下载选项、输入、文件名/复制名、文档 URL 缓存、音频属性与可播放判定（file.docs）。',
    tags: ['files', 'docs'],
    defaultConfig: normalizeDocsConfig(),
    create: (deps) => createDocsDomain(deps),
    needsFiles: true
  },
  {
    id: 'svc.photos',
    name: '图片域（file.photos）',
    description: '图片尺寸选择与缓存、资料视频尺寸、图片下载选项/输入构造（file.photos）。',
    tags: ['files', 'photos'],
    defaultConfig: normalizePhotosConfig(),
    create: (deps) => createPhotosDomain(deps),
    needsFiles: true
  },
  {
    id: 'svc.web-files',
    name: '网页文件域（file.web）',
    description: 'WebFile/WebDocument 下载选项与类型判定、统一下载选项解析及缓存（file.web）。',
    tags: ['files', 'web'],
    defaultConfig: normalizeWebFilesConfig(),
    create: (deps) => createWebFilesDomain(deps),
    needsFiles: true
  },
  {
    id: 'svc.downloads',
    name: '下载队列域（file.downloads）',
    description: '并发限制的下载队列、按媒体去重、取消、历史持久化与 session 事件（file.downloads）。',
    tags: ['files', 'downloads', 'queue'],
    defaultConfig: normalizeDownloadsConfig(),
    create: (deps) => createDownloadsDomain(deps),
    needsFiles: true
  },
  {
    id: 'svc.uploads',
    name: '上传队列域（file.uploads）',
    description: '并发限制的上传队列、取消、失败重试、历史持久化与 session 事件（file.uploads）。',
    tags: ['files', 'uploads', 'queue'],
    defaultConfig: normalizeUploadsConfig(),
    create: (deps) => createUploadsDomain(deps),
    needsFiles: true
  },
  {
    id: 'svc.chat-rights',
    name: '群组权限域（chat.rights）',
    description: 'hasRights 缓存判定、参与者管理员/黑名单/成员谓词、管理员编辑与入群动作、参与者过滤（chat.rights）。',
    tags: ['chats', 'rights'],
    defaultConfig: normalizeChatRightsConfig(),
    create: (deps) => createChatRightsDomain(deps)
  },
  {
    id: 'svc.communities',
    name: '社群域（chat.communities）',
    description: '社群分类缓存（isCommunity/isCollapsed）、关联社群 id、添加模式与移除/管理员候选判定（chat.communities）。',
    tags: ['chats', 'communities'],
    defaultConfig: normalizeCommunitiesConfig(),
    create: (deps) => createCommunitiesDomain(deps)
  },
  {
    id: 'svc.message-utils',
    name: '消息工具域（msg.utils）',
    description: '消息回复/保存/可见性判定、媒体提取、线程/会话 key、回复相等、fullMid 拆分与描述缓存（msg.utils）。',
    tags: ['messages', 'utils'],
    defaultConfig: normalizeMsgUtilsConfig(),
    create: (deps) => createMsgUtilsDomain(deps)
  },
  {
    id: 'svc.reactions',
    name: '回应域（msg.reactions）',
    description: '回应创建/转换/相等/上限过滤/保留选中/覆盖选中、回应摘要与已选回应持久化（msg.reactions）。',
    tags: ['messages', 'reactions'],
    defaultConfig: normalizeReactionsConfig(),
    create: (deps) => createReactionsDomain(deps)
  },
  {
    id: 'svc.polls',
    name: '投票域（msg.polls）',
    description: '投票答案删除判定、投票限制分类/预检/过期、限制记录持久化与国家名（msg.polls）。',
    tags: ['messages', 'polls'],
    defaultConfig: normalizePollsConfig(),
    create: (deps) => createPollsDomain(deps)
  },
  {
    id: 'svc.rich-message',
    name: '富消息域（msg.rich）',
    description: '富消息校验/度量缓存、转 InputRichMessage、媒体/引用提取、清单切换与地图可用性（msg.rich）。',
    tags: ['messages', 'rich'],
    defaultConfig: normalizeRichMessageConfig(),
    create: (deps) => createRichMessageDomain(deps)
  },
  {
    id: 'svc.translation',
    name: '翻译域（msg.translation）',
    description: '语言检测缓存与持久化、翻译可用性、免翻译语言列表与包装（msg.translation）。',
    tags: ['messages', 'translation'],
    defaultConfig: normalizeTranslationConfig(),
    create: (deps) => createTranslationDomain(deps)
  },
  {
    id: 'svc.privacy',
    name: '隐私规则域（privacy.rules）',
    description: '隐私类型归一化、保留规则计算、隐私规则详情与摘要（privacy.rules）。',
    tags: ['privacy'],
    defaultConfig: normalizePrivacyConfig(),
    create: (deps) => createPrivacyDomain(deps)
  },
  {
    id: 'svc.gifts',
    name: '礼物工具域（gift.utils）',
    description: '收藏礼物命名缓存、频道 peer 解析、礼物消息方向、发送策略、属性/佩戴 slug 与更新（gift.utils）。',
    tags: ['gifts'],
    defaultConfig: normalizeGiftsConfig(),
    create: (deps) => createGiftsDomain(deps)
  },
  {
    id: 'svc.bots',
    name: 'Bot 工具域（bots.util）',
    description: 'Bot 管理员权限解析/合并/限制、加群动作与范围、举报判定、临时命令解析（bots.util）。',
    tags: ['bots'],
    defaultConfig: normalizeBotsConfig(),
    create: (deps) => createBotsDomain(deps)
  },
  {
    id: 'svc.inline-bots',
    name: '内联 Bot 域（inline.bots）',
    description: '预制消息分享判定、qid 生成/解析、内联查询缓存持久化（inline.bots）。',
    tags: ['bots', 'inline'],
    defaultConfig: normalizeInlineBotsConfig(),
    create: (deps) => createInlineBotsDomain(deps)
  },
  {
    id: 'svc.attach-menu',
    name: '附件菜单域（attach.menu）',
    description: '附件菜单 Bot 匹配会话、图标解析缓存与按会话过滤（attach.menu）。',
    tags: ['bots', 'attach-menu'],
    defaultConfig: normalizeAttachMenuConfig(),
    create: (deps) => createAttachMenuDomain(deps)
  },
  {
    id: 'svc.news',
    name: '新闻流域（news.core）',
    description: '新闻条目分组（消息/相册）、频道新闻状态与相册 key（news.core）。',
    tags: ['news'],
    defaultConfig: normalizeNewsConfig(),
    create: (deps) => createNewsDomain(deps)
  },
  {
    id: 'svc.payments',
    name: '支付工具域（pay.util）',
    description: 'Stars 金额格式化与纳单位换算、订阅/交易展示缓存（pay.util）。',
    tags: ['payments', 'stars'],
    defaultConfig: normalizePayConfig(),
    create: (deps) => createPayDomain(deps)
  },
  {
    id: 'svc.text-utils',
    name: '文本工具域（text.utils）',
    description: '用户名清洗、搜索文本清理/拉丁化、手机号格式化、vCard 解析、地图 URL、实体切片（text.utils）。',
    tags: ['text'],
    defaultConfig: normalizeTextUtilsConfig(),
    create: (deps) => createTextUtilsDomain(deps)
  },
  {
    id: 'svc.emoji-text',
    name: 'Emoji 文本域（emoji.text）',
    description: 'Emoji 肤色变体缓存、基础形状、肤色检测与去除（emoji.text）。',
    tags: ['emoji'],
    defaultConfig: normalizeEmojiTextConfig(),
    create: (deps) => createEmojiTextDomain(deps)
  },
  {
    id: 'svc.theme-utils',
    name: '主题工具域（theme.utils）',
    description: '纯色壁纸、锁屏取色、图片平均色、行图标背景色、RGB/HSV 转换与自由渐变（theme.utils）。',
    tags: ['theme'],
    defaultConfig: normalizeThemeUtilsConfig(),
    create: (deps) => createThemeUtilsDomain(deps)
  },
  {
    id: 'svc.shortcuts',
    name: '快捷键域（ui.shortcuts）',
    description: '快捷键组合解析/归一化/匹配/冲突检测、监听注册与释放（ui.shortcuts）。',
    tags: ['ui', 'shortcuts'],
    defaultConfig: normalizeShortcutsConfig(),
    create: (deps) => createShortcutsDomain(deps)
  },
  {
    id: 'svc.settings-search',
    name: '设置搜索域（settings.search）',
    description: '设置搜索（searchSettings）、分区/条目/路径/深度与最近搜索持久化（settings.search）。',
    tags: ['settings', 'search'],
    defaultConfig: normalizeSettingsSearchConfig(),
    create: (deps) => createSettingsSearchDomain(deps)
  },
  {
    id: 'svc.peers',
    name: 'Peer 工具域（peer.utils）',
    description: 'peer id/channel 解析、活跃用户名、限制/可疑判定、迁移、颜色索引与 describe 缓存（peer.utils）。',
    tags: ['peers'],
    defaultConfig: normalizePeersConfig(),
    create: (deps) => createPeersDomain(deps)
  },
  {
    id: 'svc.dialogs',
    name: '会话结构域（dialog.utils）',
    description: '会话 key/index/thread、归档判定、文件夹排序/置顶限制/移动与条目排序（dialog.utils）。',
    tags: ['dialogs'],
    defaultConfig: normalizeDialogsConfig(),
    create: (deps) => createDialogsDomain(deps)
  },
  {
    id: 'svc.users-util',
    name: '用户工具域（user.utils）',
    description: '可发送判定、在线排序权重、联系人排序/分区/过滤（user.utils）。',
    tags: ['users'],
    defaultConfig: normalizeUsersUtilConfig(),
    create: (deps) => createUsersUtilDomain(deps)
  },
  {
    id: 'svc.search-index',
    name: '搜索索引域（search.index）',
    description: '通用搜索索引：对象索引/数组索引/移除/检索/清空与统计（search.index）。',
    tags: ['search'],
    defaultConfig: normalizeSearchIndexConfig(),
    create: (deps) => createSearchIndexDomain(deps)
  }
];

const DEFINITION_BY_PLUGIN_ID = new Map<string, FineDomainDefinition>(
  FINE_DOMAIN_DEFINITIONS.map((definition) => [definition.pluginId, definition])
);

export const FINE_DOMAIN_PLUGINS: BuiltinPlugin[] = SPECS.map((spec, index) => {
  const definition = DEFINITION_BY_PLUGIN_ID.get(spec.id);
  if(!definition) throw new Error(`P5a domain plugin "${spec.id}" has no service definition`);
  return defineDomainServicePlugin({
    definition,
    name: spec.name,
    description: spec.description,
    order: 60 + index,
    tags: spec.tags,
    defaultConfig: spec.defaultConfig,
    create: (deps) => spec.create({
      ...deps,
      files: spec.needsFiles ? getInjected(deps.ctx, APP_FILES) : undefined
    })
  });
});

export const FINE_DOMAIN_PLUGIN_LIST_IDS: string[] = FINE_DOMAIN_PLUGINS.map((plugin) => plugin.manifest.id);
