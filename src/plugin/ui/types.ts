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
  }
];
