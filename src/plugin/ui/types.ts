/*
 * P2a UI slot protocol.
 *
 * A slot is a named, typed extension point in tweb's interface. Plugins
 * contribute to slots either through their manifest (`manifest.contributes.ui`)
 * or programmatically through the plugin-scoped `uiContributions` API.
 *
 * Visibility rule (same rank rule as services/events):
 *  - slots default to `external`, so every tier may contribute to them;
 *  - `external` plugins may only contribute declarative schema/data
 *    (`UISlotDeclarativeNode` / config), never native render callbacks;
 *  - native render callbacks are reserved for `trusted` / `internal` plugins
 *    and for the host's own integration code.
 *
 * Declarative schema is a small, DOM-only, allowlisted tree that the host
 * renders with `renderDeclarativeNode` (no innerHTML, no arbitrary tags or
 * attributes, no event handler code). Named `host` components are resolved
 * from the slot context supplied by the host integration; a plugin can only
 * ask for components that the host exposes for that slot. This is the same
 * boundary an external (P2b) plugin runtime will speak over RPC.
 */

import type {PluginConfig, ServiceVisibility} from '../types';

export type UISlotKind = 'first' | 'list' | 'tokens';

export type UISlotDefinition = {
  name: string;
  description: string;
  kind: UISlotKind;
  /** Keyed slots resolve one winning contribution per `key` (e.g. toolbar button). */
  keyed?: boolean;
  /**
   * Required visibility tier of a contributing plugin, classified like a
   * service: `external` accepts every tier, `trusted` only trusted/internal,
   * `internal` only internal. Defaults to `external`.
   */
  visibility?: ServiceVisibility;
  /** Documentation only: context fields exposed to host components/native renderers. */
  contextFields?: string[];
};

export type UISlotDeclarativeNode =
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'element';
      /** Allowlisted tag; defaults to span. */
      tag?: string;
      className?: string;
      text?: string;
      title?: string;
      /** Allowlisted attributes only (class/title/role/aria-* and data-* etc). */
      attrs?: Record<string, string | number | boolean>;
      children?: UISlotDeclarativeNode[];
      /** Optional action id; clicking the element dispatches `session/ui-action`. */
      action?: string;
      payload?: any;
    }
  | {
      type: 'fragment';
      children?: UISlotDeclarativeNode[];
    }
  | {
      type: 'host';
      /** A host component exposed in the slot context's `hostComponents`. */
      component: string;
      props?: Record<string, any>;
    };

export type UISlotDeclarativeSchema = UISlotDeclarativeNode | null;

/** Declarative context predicate for contributions without a native `match`. */
export type UISlotWhen = {
  equals?: Record<string, any>;
  notEquals?: Record<string, any>;
  exists?: string[];
  truthy?: string[];
};

export type UISlotRenderOutput =
  | Node
  | string
  | number
  | null
  | undefined
  | {node?: Node | string | number | null; dispose?: () => void; cleanup?: () => void}
  | Record<string, any>;

export type UISlotHostComponent = (
  props: Record<string, any>,
  ctx: any,
  contribution: UISlotContribution
) => any;

export type UISlotContextBase = {
  /** Selector key for keyed slots (and optional scoping for unkeyed slots). */
  key?: string;
  /** Native components the host integration exposes to declarative `host` nodes. */
  hostComponents?: Record<string, UISlotHostComponent>;
  /** Optional action sink for declarative elements. */
  actions?: {
    trigger?: (action: string, payload?: any, contribution?: UISlotContribution) => void;
  };
  [extra: string]: any;
};

export type BubbleTimeSlotContext = UISlotContextBase & {
  date: Date;
  includeDate: boolean;
  editDate?: number;
  editedPrimary?: boolean;
  isHeader?: boolean;
};

export type BubbleEditedSlotContext = UISlotContextBase & {
  kind: 'edited' | 'updated' | 'imported';
};

export type BubbleViewsSlotContext = UISlotContextBase & {
  views: number;
  forwards?: number;
};

export type BubbleStatusSlotContext = UISlotContextBase & {
  status: 'sending' | 'sent' | 'read' | 'error';
};

export type BubbleRepliesSlotContext = UISlotContextBase & {
  count: number;
};

export type BubblePartSlotContext = UISlotContextBase & {
  messageId?: string;
  peerId?: any;
  mid?: number;
  isOut?: boolean;
  isChannelPost?: boolean;
  views?: number;
  chatType?: string;
};

export type ComposerToolbarSlotContext = UISlotContextBase & {
  key: string;
  buttons?: Record<string, HTMLElement>;
};

export type SidebarSectionSlotContext = UISlotContextBase & {
  key: string;
};

export type SettingsPageSlotContext = UISlotContextBase & {
  key: string;
};

export type SettingsSubtabSlotContext = UISlotContextBase & {
  key: string;
};

export type SettingsSectionSlotContext = UISlotContextBase & {
  key: string;
};

export type EmoticonsTabsSlotContext = UISlotContextBase & {
  key: string;
};

export type ChatTopbarToolsSlotContext = UISlotContextBase & {
  key: string;
};

export type SidebarMenuSlotContext = UISlotContextBase & {
  key: string;
};

export type ProfileActionsSlotContext = UISlotContextBase & {
  key: string;
};

export type PopupCloseButtonSlotContext = UISlotContextBase & {
  canGoBack?: boolean;
  hasBackClick?: boolean;
};

export type ThemeTokensSlotContext = UISlotContextBase & {
  themeName: string;
  isNight: boolean;
  baseColors: Record<string, string>;
};

export type DialogBadgesSlotContext = UISlotContextBase & {
  key: string;
  peerId?: any;
  threadId?: number;
  muted?: boolean;
  unread?: boolean;
};

export type SidebarHeaderActionsSlotContext = UISlotContextBase & {
  key: string;
};

export type ComposerActionButtonsSlotContext = UISlotContextBase & {
  key: string;
};

export type PopupTitleSlotContext = UISlotContextBase & {
  title?: any;
};

export type ProfileCloseButtonSlotContext = UISlotContextBase & {
  isFirst?: boolean;
};

export type SettingsVersionButtonSlotContext = UISlotContextBase & {
  experimentalOn?: boolean;
};

export type BubblePartDecisionSlotContext = UISlotContextBase & {
  message?: any;
  messageId?: string;
  peerId?: any;
  mid?: number;
  isOut?: boolean;
  chatType?: string;
  kind?: string;
  entities?: any[];
  media?: any;
  richMessage?: any;
  previewOnly?: boolean;
  chat?: any;
};

export type MessageShellSlotContext = UISlotContextBase & {
  message?: any;
  messageId?: string;
  peerId?: any;
  mid?: number;
  chatType?: string;
  previewOnly?: boolean;
};

export type DateSeparatorSlotContext = UISlotContextBase & {
  timestamp: number;
  date: Date;
  isScheduled?: boolean;
  label?: any;
  chatType?: string;
};

export type BubbleReplySlotContext = BubblePartDecisionSlotContext & {
  replyTo?: any;
  logId?: string | number;
  fromUpdate?: boolean;
  isStandaloneMedia?: boolean;
};

export type BubblePollSlotContext = BubblePartDecisionSlotContext & {
  poll?: any;
  results?: any;
};

export type BubbleWebpageSlotContext = BubblePartDecisionSlotContext & {
  webPage?: any;
  sponsored?: boolean;
};

export type BubbleServiceSlotContext = BubblePartDecisionSlotContext & {
  action?: string;
};

export type BubbleReactionsSlotContext = BubblePartDecisionSlotContext & {
  reactions?: any;
  changedResults?: any;
};

export type BubbleGiftSlotContext = BubblePartDecisionSlotContext & {
  action?: string;
  gift?: any;
};

export type BubbleMediaSlotContext = BubblePartDecisionSlotContext & {
  mediaKind?: string;
  groupedId?: string;
  groupedMids?: number[];
};

export type SidebarTabSlotContext = UISlotContextBase & {
  title?: string;
  tab?: any;
  payload?: any;
};

export type PopupBodySlotContext = UISlotContextBase & {
  popup?: string;
};

export type ComposerAttachMenuSlotContext = UISlotContextBase & {
  key: string;
  chat?: any;
  original?: any;
};

export type MediaViewerToolbarSlotContext = UISlotContextBase & {
  key: string;
  viewer?: string;
};

export type EmoticonsTabContentSlotContext = UISlotContextBase & {
  key: string;
  tab?: any;
};

export type ChatContextMenuItemSlotContext = UISlotContextBase & {
  key: string;
  chat?: any;
  message?: any;
  original?: any;
};

/**
 * Typed map of built-in slot contexts. Declaration merging can add custom
 * slots; `UISlotName` stays the union of built-in names for autocompletion.
 */
export interface UISlotContexts {
  'bubble.time': BubbleTimeSlotContext;
  'bubble.edited': BubbleEditedSlotContext;
  'bubble.views': BubbleViewsSlotContext;
  'bubble.status': BubbleStatusSlotContext;
  'bubble.replies': BubbleRepliesSlotContext;
  'bubble.parts': BubblePartSlotContext;
  'bubble.after': BubblePartSlotContext;
  'composer.toolbar': ComposerToolbarSlotContext;
  'composer.toolbar.extra': UISlotContextBase;
  'sidebar.section': SidebarSectionSlotContext;
  'sidebar.section.extra': UISlotContextBase;
  'settings.page': SettingsPageSlotContext;
  'settings.subtab': SettingsSubtabSlotContext;
  'settings.section': SettingsSectionSlotContext;
  'emoticons.tabs': EmoticonsTabsSlotContext;
  'chat.topbar.tools': ChatTopbarToolsSlotContext;
  'sidebar.menu': SidebarMenuSlotContext;
  'profile.actions': ProfileActionsSlotContext;
  'popup.closeButton': PopupCloseButtonSlotContext;
  'theme.tokens': ThemeTokensSlotContext;
  'dialog.badges': DialogBadgesSlotContext;
  'sidebar.header.actions': SidebarHeaderActionsSlotContext;
  'sidebar.newChatButton': UISlotContextBase;
  'settings.versionButton': SettingsVersionButtonSlotContext;
  'profile.closeButton': ProfileCloseButtonSlotContext;
  'popup.title': PopupTitleSlotContext;
  'composer.actionButtons': ComposerActionButtonsSlotContext;
  'bubble.reply': BubbleReplySlotContext;
  'bubble.forward': BubblePartDecisionSlotContext;
  'bubble.media': BubbleMediaSlotContext;
  'bubble.sticker': BubblePartDecisionSlotContext;
  'bubble.roundVideo': BubblePartDecisionSlotContext;
  'bubble.poll': BubblePollSlotContext;
  'bubble.botKeyboard': BubblePartDecisionSlotContext;
  'bubble.dice': BubblePartDecisionSlotContext;
  'bubble.geo': BubblePartDecisionSlotContext;
  'bubble.webpage': BubbleWebpageSlotContext;
  'bubble.service': BubbleServiceSlotContext;
  'bubble.reactions': BubbleReactionsSlotContext;
  'bubble.gift': BubbleGiftSlotContext;
  'bubble.richMessage': BubblePartDecisionSlotContext;
  'bubble.avatar': BubblePartDecisionSlotContext;
  'bubble.sender': BubblePartDecisionSlotContext;
  'date.separator': DateSeparatorSlotContext;
  'bubble.scheduledBadge': BubblePartDecisionSlotContext & {period?: number};
  'bubble.comments': BubblePartDecisionSlotContext & {repliesCount?: number};
  'bubble.pinnedBadge': BubblePartDecisionSlotContext & {pinned?: boolean};
  'message.parts': BubblePartDecisionSlotContext;
  'message.shell': MessageShellSlotContext;
  'sidebar.tab': SidebarTabSlotContext;
  'popup.body': PopupBodySlotContext;
  'composer.attachMenu': ComposerAttachMenuSlotContext;
  'mediaViewer.toolbar': MediaViewerToolbarSlotContext;
  'emoticons.tabContent': EmoticonsTabContentSlotContext;
  'chat.contextMenu.item': ChatContextMenuItemSlotContext;
}

export type UISlotName = keyof UISlotContexts;

export type UISlotContributionBase = {
  /** Unique within a slot. */
  id: string;
  slot: string;
  /** Required for keyed slots. */
  key?: string;
  pluginId?: string;
  /** Higher wins; ties keep `order` then registration order. Default 0. */
  priority?: number;
  /** Lower first within the same priority. Default 0. */
  order?: number;
  title?: string;
  when?: UISlotWhen;
  /**
   * Declarative schema (`null` = claim the slot and render nothing).
   * Manifest contributions can only use `schema`.
   */
  schema?: UISlotDeclarativeSchema;
  /** Resolved plugin config, supplied by the host for manifest contributions. */
  pluginConfig?: PluginConfig;
};

export type UISlotNativeContribution<Ctx = any> = UISlotContributionBase & {
  /** Native renderer; trusted/internal plugins only. */
  render: (ctx: Ctx) => UISlotRenderOutput;
  /** Optional native predicate; return falsy to skip. `undefined` counts as skip. */
  match?: (ctx: Ctx) => boolean | number | null | undefined;
};

export type UISlotDeclarativeContribution = UISlotContributionBase & {
  schema: UISlotDeclarativeSchema;
  render?: never;
};

export type UISlotContribution<Ctx = any> =
  | UISlotNativeContribution<Ctx>
  | UISlotDeclarativeContribution;

/** Manifest declaration: declarative only (no callbacks travel through JSON). */
export type UISlotManifestContribution = Omit<UISlotContributionBase, 'pluginConfig'> & {
  schema: UISlotDeclarativeSchema;
};

export type PluginContributes = {
  ui?: UISlotManifestContribution[];
};

/** Built-in plugin descriptors shipped with the host. */
export const BUILTIN_UI_SLOT_DEFINITIONS: readonly UISlotDefinition[] = [
  {
    name: 'bubble.time',
    description: '消息气泡尾部时间文本（first：命中即接管，未命中回落原 makeTimeOf）。',
    kind: 'first',
    contextFields: ['date', 'includeDate', 'editDate', 'editedPrimary', 'isHeader']
  },
  {
    name: 'bubble.edited',
    description: '气泡时间徽标：edited / updated / imported（first：按 kind 匹配）。',
    kind: 'first',
    contextFields: ['kind']
  },
  {
    name: 'bubble.views',
    description: '频道帖浏览数与图标（first：命中接管，未命中回落原 views 节点）。',
    kind: 'first',
    contextFields: ['views', 'forwards']
  },
  {
    name: 'bubble.status',
    description: '消息发送/已读/错误状态图标（first：命中接管，未命中回落 SendingStatusIcon）。',
    kind: 'first',
    contextFields: ['status']
  },
  {
    name: 'bubble.replies',
    description: '气泡时间内的回复数标记（first：命中接管，未命中回落原 time-replies）。',
    kind: 'first',
    contextFields: ['count']
  },
  {
    name: 'bubble.parts',
    description: '气泡内容容器内的额外部件列表（list：按优先级顺序全部追加）。',
    kind: 'list',
    contextFields: ['messageId', 'peerId', 'mid', 'isOut', 'isChannelPost', 'views', 'chatType']
  },
  {
    name: 'bubble.after',
    description: '气泡元素之后的额外部件列表（list）。',
    kind: 'list',
    contextFields: ['messageId', 'peerId', 'mid', 'isOut', 'isChannelPost', 'views', 'chatType']
  },
  {
    name: 'composer.toolbar',
    description: '富文本编辑器底部工具栏按钮（keyed first：ai/plus/list/table/link/code/math）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'buttons']
  },
  {
    name: 'composer.toolbar.extra',
    description: '工具栏额外按钮列表（list：追加在原按钮之后）。',
    kind: 'list',
    contextFields: ['buttons']
  },
  {
    name: 'sidebar.section',
    description: '侧栏设置分区（keyed first：help 等；禁用插件回落原分区）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'sidebar.section.extra',
    description: '侧栏额外分区列表（list）。',
    kind: 'list',
    contextFields: []
  },
  {
    name: 'settings.page',
    description: '设置页条目（keyed first：language/shortcuts 等；额外 key 追加显示）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'settings.subtab',
    description: '设置页分类条目（keyed first：notifications/data/privacy/general/folders/stickers/speakers；禁用插件回落原条目）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'settings.section',
    description: '设置页主分区（keyed first：wallet/premium；额外 key 追加显示；禁用插件回落原分区）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'emoticons.tabs',
    description: '表情/贴纸选择器标签按钮（keyed first：search/emoji/stickers/gifs/delete）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'chat.topbar.tools',
    description: '聊天顶栏操作按钮（keyed first：search/logFilters/more）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'sidebar.menu',
    description: '左侧栏工具菜单条目（keyed first：savedMessages/archive/news/stories/contacts/wallet/calls/settings）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'profile.actions',
    description: '右侧资料/聊天信息面板头部操作（keyed first：edit/menu）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'popup.closeButton',
    description: '弹窗容器关闭/返回按钮（first：命中接管，未命中回落原 popup-close 按钮）。',
    kind: 'first',
    contextFields: ['canGoBack', 'hasBackClick']
  },
  {
    name: 'theme.tokens',
    description: '主题 CSS 变量扩展（tokens：合并各贡献，高优先级覆盖低优先级）。',
    kind: 'tokens',
    contextFields: ['themeName', 'isNight', 'baseColors']
  },
  {
    name: 'dialog.badges',
    description: '会话列表项徽标（keyed first：unread/unreadAvatar/mentions/reactions/pollVotes/gram/botApp/muted/pinnedTime/pinnedSortable）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'peerId', 'threadId', 'muted', 'unread']
  },
  {
    name: 'sidebar.header.actions',
    description: '左侧栏头部操作（keyed first：tools/update/emojiStatus/lock/newsToggle）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'sidebar.newChatButton',
    description: '左侧栏新建会话菜单按钮（first：命中接管，未命中回落原按钮）。',
    kind: 'first',
    contextFields: []
  },
  {
    name: 'settings.versionButton',
    description: '设置页底部版本/实验功能按钮（first：命中接管，未命中回落原按钮）。',
    kind: 'first',
    contextFields: ['experimentalOn']
  },
  {
    name: 'profile.closeButton',
    description: '右侧资料/共享媒体面板关闭按钮（first：命中接管，未命中回落原按钮）。',
    kind: 'first',
    contextFields: ['isFirst']
  },
  {
    name: 'popup.title',
    description: '弹窗标题区域（first：命中接管，未命中回落原标题）。',
    kind: 'first',
    contextFields: ['title']
  },
  {
    name: 'composer.actionButtons',
    description: '输入栏侧边按钮（keyed first：emoji/gift/scheduled/replyMarkup）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'bubble.reply',
    description: '消息回复头/引用容器（first：默认 host 委托原 MessageRender.setReply；禁用回落原逻辑；show:false 隐藏回复头）。',
    kind: 'first',
    contextFields: ['message', 'replyTo', 'peerId', 'mid', 'isOut', 'chatType', 'fromUpdate', 'isStandaloneMedia']
  },
  {
    name: 'bubble.forward',
    description: '消息转发来源头部（first：默认 host 委托原转发头构建；禁用回落；show:false 隐藏转发头）。',
    kind: 'first',
    contextFields: ['message', 'fwdFrom', 'fwdFromId', 'isForward', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.media',
    description: '消息媒体内容：照片/视频/文档/专辑/付费媒体/发票（first：默认 host 委托原媒体分支；禁用回落；show:false 隐藏媒体）。',
    kind: 'first',
    contextFields: ['message', 'media', 'mediaKind', 'groupedId', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.sticker',
    description: '消息贴纸（first：默认 host 委托原 wrapSticker 分支；禁用回落；show:false 隐藏贴纸）。',
    kind: 'first',
    contextFields: ['message', 'media', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.roundVideo',
    description: '圆形视频消息（first：默认 host 委托原 wrapVideo/wrapRoundVideoBubble；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'media', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.poll',
    description: '投票消息内容（first：默认 host 委托原懒加载 PollMessageContent；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'media', 'poll', 'results', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.botKeyboard',
    description: '消息内联 Bot 键盘（first：默认 host 委托原 createInlineReplyMarkup；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'replyMarkup', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.dice',
    description: '骰子/老虎机消息内容（first：默认 host 委托原 wrapDice 与结果文本；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'media', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.geo',
    description: '地理位置/场所/实时位置消息（first：默认 host 委托原 wrapGeo；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'media', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.webpage',
    description: '网页预览/游戏/Instant View 卡片（first：默认 host 委托原 WebPageBox 分支；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'webPage', 'media', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.service',
    description: '服务消息气泡（first：默认 host 委托原 isDrawnAsService 分支；禁用回落；show:false 隐藏服务消息）。',
    kind: 'first',
    contextFields: ['message', 'action', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.reactions',
    description: '消息回应条（first：默认 host 委托原 ReactionsElement；禁用回落；show:false 隐藏回应条）。',
    kind: 'first',
    contextFields: ['message', 'reactions', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.gift',
    description: '星礼/高级礼物服务消息（first：默认 host 委托原 StarGiftBubble 等分支；禁用回落；show:false 隐藏礼物气泡）。',
    kind: 'first',
    contextFields: ['message', 'action', 'gift', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.richMessage',
    description: '富消息气泡（first：默认 host 委托原 RichMessageBubble；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'richMessage', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.avatar',
    description: '气泡内的发送者/转发头像（first：默认 host 委托原 avatarNew；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.sender',
    description: '气泡发送者标题（first：默认 host 委托原 createTitle；禁用回落；show:false 隐藏标题文本）。',
    kind: 'first',
    contextFields: ['message', 'peerId', 'mid', 'isOut', 'chatType', 'isForward']
  },
  {
    name: 'date.separator',
    description: '聊天日期分隔条（first：默认 host 委托原 createDateBubble；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['timestamp', 'date', 'isScheduled', 'label', 'chatType']
  },
  {
    name: 'bubble.scheduledBadge',
    description: '定时消息重复周期徽标（first：默认 host 委托原 makeScheduleRepeatPeriod；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'period', 'chatType', 'isOut']
  },
  {
    name: 'bubble.comments',
    description: '消息评论/回复页脚条（first：默认 host 委托原 MessageRender.renderReplies；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'repliesCount', 'peerId', 'mid', 'isOut', 'chatType']
  },
  {
    name: 'bubble.pinnedBadge',
    description: '气泡置顶标记（first：默认 host 委托原 time-pinned 图标；禁用回落；show:false 隐藏）。',
    kind: 'first',
    contextFields: ['message', 'pinned', 'isOut', 'chatType']
  },
  {
    name: 'message.parts',
    description: '消息渲染完成后的富上下文部件列表（list：携带 entities/media/richMessage/peer/mid，按顺序追加到 .bubble-content）。',
    kind: 'list',
    contextFields: ['message', 'messageId', 'peerId', 'mid', 'isOut', 'chatType', 'entities', 'media', 'richMessage']
  },
  {
    name: 'message.shell',
    description: '消息外壳接管入口（first：命中即接管整条消息气泡外壳；默认无内置插件，未命中回落原 renderMessage）。',
    kind: 'first',
    contextFields: ['message', 'messageId', 'peerId', 'mid', 'chatType', 'previewOnly']
  },
  {
    name: 'sidebar.tab',
    description: '侧栏/设置子页内容宿主（keyed first：按 tab 标题 LangPackKey 命中；默认 host 委托原 scaffold 标签组件；禁用回落；show:false 隐藏内容）。',
    kind: 'first',
    keyed: true,
    contextFields: ['title', 'tab', 'payload']
  },
  {
    name: 'popup.body',
    description: '弹窗主体内容区域（keyed first：按 popupKey 命中；默认 host 委托原弹窗 children；禁用回落；show:false 隐藏主体）。',
    kind: 'first',
    keyed: true,
    contextFields: ['popup']
  },
  {
    name: 'composer.attachMenu',
    description: '输入栏附件菜单项（keyed first：media/audio/document/music/location/article/collage/slideshow/editMedia/giftPremium/sendMoney/poll/checklist；host 返回菜单选项对象）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'chat']
  },
  {
    name: 'mediaViewer.toolbar',
    description: '媒体查看器工具栏按钮（keyed first：edit/delete/forward/copy/download/rotate/zoomin/close；默认 host 委托原 ButtonIcon；禁用回落；show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'viewer']
  },
  {
    name: 'emoticons.tabContent',
    description: '表情/贴纸/GIF 面板内容区（keyed first：emoji/stickers/gifs；默认 host 委托原 tab.container；禁用回落；show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'tab']
  },
  {
    name: 'chat.contextMenu.item',
    description: '消息上下文菜单操作项（keyed first：reply/quote/edit/copy/save/translate/pin/unpin/download/forward/report/delete/select；host 返回菜单选项对象）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'chat', 'message']
  },
  {
    name: 'mediaEditor.tabs',
    description: '媒体编辑器标签栏入口（keyed first：adjustments/crop/text/brush/stickers；默认 host 返回原标签 DOM，禁用回落，show:false 隐藏标签）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'editorState']
  },
  {
    name: 'mediaEditor.topbar',
    description: '媒体编辑器顶栏操作（keyed first：close/undo/redo/done；默认 host 委托原按钮，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'editorState', 'mediaState']
  },
  {
    name: 'pdfViewer.toolbar',
    description: 'PDF 查看器工具（keyed first：download/findPrev/findNext/zoom；host 返回原按钮/菜单项，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'viewer']
  },
  {
    name: 'stories.viewer.action',
    description: '故事查看器菜单操作（keyed first：album/speed/settings/pin/unpin/delete；host 返回原菜单项对象，禁用回落，show:false 移除）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'story', 'peerId']
  },
  {
    name: 'call.control',
    description: '通话面板控件（keyed first：camera/screen/mute/hangup/accept/settings；默认 host 委托原按钮，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'call']
  },
  {
    name: 'groupCall.control',
    description: '群通话控制栏控件（keyed first：camera/mute/settings/leave；默认 host 委托原按钮，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'call']
  },
  {
    name: 'wallet.menu',
    description: '钱包主屏菜单项（keyed first：currency/keys/apps/passcode/whatIsWallet；host 返回原菜单项对象，禁用回落，show:false 移除）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'store', 'wallet']
  },
  {
    name: 'wallet.section',
    description: '钱包主屏内部区块（keyed first：actions/parked/earnings；默认 host 委托原区块，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'store', 'wallet']
  },
  {
    name: 'mediaPeek.kind',
    description: '按住预览媒体类型开关（keyed first：sticker/gif/photo/video；host 返回布尔值，默认 true，禁用回落，show:false 关闭该类型预览）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'media']
  },
  {
    name: 'passcodeLock.action',
    description: '密码锁屏操作（keyed first：submit/logout；默认 host 委托原按钮，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'memberTag.field',
    description: '成员标签编辑器部件（keyed first：preview/input；默认 host 委托原部件，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'chatPeerId', 'peerId']
  },
  {
    name: 'folderTags.tag',
    description: '会话行内文件夹标签（keyed first：list/more；默认 host 委托原标签列表/更多徽标，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'filterId']
  },
  {
    name: 'chatTips.card',
    description: '空聊天页提示卡片（keyed first：appearance/stickers/chats；host 返回原卡片组件，禁用回落，show:false 移除卡片）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'forumTab.menu',
    description: '论坛/社群页头部菜单项（keyed first：edit/mute/unmute/newTopic；host 返回原菜单项对象，禁用回落，show:false 移除）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'peerId']
  },
  {
    name: 'news.action',
    description: '新闻入口与帖子菜单操作（keyed first：headerToggle/interesting/notInterested/translate/share；默认 host 委托原实现，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'item']
  },
  {
    name: 'premium.section',
    description: 'Premium 页面内部区块（keyed first：optionsForm/sponsoredToggle；默认 host 委托原组件，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'data']
  },
  {
    name: 'profile.field',
    description: '资料页主区块字段开关（keyed first：phone/username/bio；host 返回布尔值，默认 true，禁用回落，show:false 隐藏字段）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'peerId']
  },
  {
    name: 'richMessageInput.topbar',
    description: '富消息编辑器顶栏按钮（keyed first：undo/redo/expand；默认 host 委托原按钮，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key']
  },
  {
    name: 'rtmp.action',
    description: 'RTMP 推流信息操作行（keyed first：copyUrl/copyKey/revoke；默认 host 委托原行，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'loading', 'url', 'streamKey']
  },
  {
    name: 'wallet.header.button',
    description: '钱包各子屏头部返回/关闭按钮（keyed first：close/back；默认 host 委托原按钮，禁用回落，show:false 隐藏）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'back']
  },
  {
    name: 'foldersTabs.tab',
    description: '文件夹标签页内容（keyed first：all/archive；默认 host 委托原标题与徽标，禁用回落，show:false 隐藏内容）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'filterId', 'count', 'muted']
  },
  {
    name: 'stories.album.menu',
    description: '故事相册菜单项（keyed first：copyLink/addStories/rename/reorder/delete；host 返回原菜单项，禁用回落，show:false 移除）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'peerId', 'albumId']
  },
  {
    name: 'chat.pinned.action',
    description: '置顶消息栏菜单项（keyed first：pinlist/unpin/hide；host 返回原菜单项，禁用回落，show:false 移除）。',
    kind: 'first',
    keyed: true,
    contextFields: ['key', 'peerId']
  }
];
