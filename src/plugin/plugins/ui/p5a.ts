/*
 * P5a (P5.1) built-in UI slot plugins: finer UI pieces around real existing
 * interface elements. Every plugin is external + declarative (`host` node
 * calling a host bridge component) and falls back to the original UI when
 * disabled/unloaded; `show:false` hides the element.
 *
 *  - composer.actionButtons: emoji / gift / scheduled / replyMarkup buttons
 *  - dialog.badges:          chat list item badges & pinned pill / sort icon
 *  - popups.title:           popup title container
 *  - profile.closeButton:    shared media / profile panel close button
 *  - settings.versionButton: settings version/experimental button
 *  - settings.page `devices`: settings Devices row
 *  - sidebar.header.actions: tools / update / emojiStatus / lock / newsToggle
 *  - sidebar.newChatButton:  new chat menu button
 *  - chat.topbar.tools:      back / call / groupCall / groupCallMenu keys
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

type HostSpec = {
  id: string;
  name: string;
  description: string;
  slot: string;
  key?: string;
  component: string;
  props?: Record<string, any>;
  tags?: string[];
  defaultConfig?: Record<string, any>;
  contributionId?: string;
};

function createHostPlugin(spec: HostSpec): BuiltinPlugin {
  const {id} = spec;
  return createUISlotPlugin({
    id,
    name: spec.name,
    description: spec.description,
    tags: spec.tags ?? ['ui-slot', 'p5a'],
    defaultConfig: spec.defaultConfig,
    contributions: [{
      slot: spec.slot,
      ...(spec.key !== undefined ? {key: spec.key} : {}),
      id: spec.contributionId ?? `${spec.slot}${spec.key ? '.' + spec.key : ''}`,
      title: spec.name,
      priority: 100,
      schema: {type: 'host', component: spec.component, props: {key: spec.key, ...(spec.props ?? {})}}
    }]
  });
}

/* ------------------------------ composer ------------------------------- */

function composerButtonPlugin(key: string, name: string, description: string) {
  return createHostPlugin({
    id: `ui.composer.button.${key}`,
    name,
    description,
    slot: 'composer.actionButtons',
    key,
    component: 'composerActionButton',
    props: {button: key},
    tags: ['composer', 'p5a']
  });
}

export const composerButtonEmojiPlugin = composerButtonPlugin('emoji', '输入栏表情按钮', '输入栏的表情/键盘切换按钮（slot composer.actionButtons key emoji）。');
export const composerButtonGiftPlugin = composerButtonPlugin('gift', '输入栏礼物按钮', '输入栏的发送礼物按钮（slot composer.actionButtons key gift）。');
export const composerButtonScheduledPlugin = composerButtonPlugin('scheduled', '输入栏定时消息按钮', '输入栏的定时消息按钮（slot composer.actionButtons key scheduled）。');
export const composerButtonReplyMarkupPlugin = composerButtonPlugin('replyMarkup', '输入栏 Bot 键盘按钮', '输入栏的 Bot 键盘切换按钮（slot composer.actionButtons key replyMarkup）。');

export const COMPOSER_ACTION_BUTTON_PLUGINS: BuiltinPlugin[] = [
  composerButtonEmojiPlugin,
  composerButtonGiftPlugin,
  composerButtonScheduledPlugin,
  composerButtonReplyMarkupPlugin
];

/* ---------------------------- dialog badges ---------------------------- */

const DIALOG_BADGES: Array<[string, string, string]> = [
  ['unread', '会话未读徽标', '会话列表项副标题的未读计数徽标（slot dialog.badges key unread）。'],
  ['unreadAvatar', '会话头像未读徽标', '会话列表项头像上的未读徽标（slot dialog.badges key unreadAvatar）。'],
  ['mentions', '会话提及徽标', '会话列表项的 @ 提及徽标（slot dialog.badges key mentions）。'],
  ['reactions', '会话回应徽标', '会话列表项的回应徽标（slot dialog.badges key reactions）。'],
  ['pollVotes', '会话投票徽标', '会话列表项的投票徽标（slot dialog.badges key pollVotes）。'],
  ['gram', '会话转账徽标', '会话列表项的 Gram 转账徽标（slot dialog.badges key gram）。'],
  ['botApp', '会话 Bot 打开按钮', 'Bot 会话列表项的 Open 按钮（slot dialog.badges key botApp）。'],
  ['muted', '会话静音图标', '会话列表项的静音图标（slot dialog.badges key muted）。'],
  ['pinnedTime', '会话置顶时间胶囊', '置顶会话列表项的时间胶囊与置顶图标（slot dialog.badges key pinnedTime）。'],
  ['pinnedSortable', '会话排序拖动图标', '置顶会话列表项的排序拖动图标（slot dialog.badges key pinnedSortable）。']
];

export const DIALOG_BADGE_PLUGINS: BuiltinPlugin[] = DIALOG_BADGES.map(([key, name, description]) => createHostPlugin({
  id: `ui.dialog.badge.${key}`,
  name,
  description,
  slot: 'dialog.badges',
  key,
  component: 'dialogBadge',
  props: {badge: key},
  tags: ['dialog', 'badge', 'p5a']
}));

/* ------------------------------ settings ------------------------------- */

export const settingsDevicesPlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.settings.devices',
  name: '设置页设备条目',
  description: '设置页的 Devices（活跃会话）条目（slot settings.page key devices）。',
  slot: 'settings.page',
  key: 'devices',
  component: 'settingsRow',
  props: {row: 'devices'},
  tags: ['settings', 'p5a'],
  contributionId: 'page.devices'
});

export const settingsVersionButtonPlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.settings.versionButton',
  name: '设置页版本按钮',
  description: '设置页底部的版本号/实验功能入口按钮（slot settings.versionButton）。',
  slot: 'settings.versionButton',
  component: 'settingsVersionButton',
  tags: ['settings', 'p5a']
});

export const P5A_SETTINGS_UI_PLUGINS: BuiltinPlugin[] = [
  settingsDevicesPlugin,
  settingsVersionButtonPlugin
];

/* ------------------------------ sidebar -------------------------------- */

const SIDEBAR_ACTIONS: Array<[string, string, string]> = [
  ['tools', '侧栏工具菜单按钮', '左侧栏头部的工具菜单按钮（slot sidebar.header.actions key tools）。'],
  ['update', '侧栏更新提示按钮', '左侧栏的 Update 更新提示按钮（slot sidebar.header.actions key update）。'],
  ['emojiStatus', '侧栏 Emoji 状态按钮', '左侧栏头部的 Emoji 状态按钮（slot sidebar.header.actions key emojiStatus）。'],
  ['lock', '侧栏锁屏按钮', '左侧栏头部的密码锁按钮（slot sidebar.header.actions key lock）。'],
  ['newsToggle', '侧栏新闻切换按钮', '左侧栏搜索框旁的新闻标题切换按钮（slot sidebar.header.actions key newsToggle）。']
];

export const SIDEBAR_ACTION_PLUGINS: BuiltinPlugin[] = SIDEBAR_ACTIONS.map(([key, name, description]) => createHostPlugin({
  id: `ui.sidebar.action.${key}`,
  name,
  description,
  slot: 'sidebar.header.actions',
  key,
  component: 'sidebarHeaderAction',
  props: {action: key},
  tags: ['sidebar', 'p5a']
}));

export const sidebarNewChatButtonPlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.sidebar.newChatButton',
  name: '侧栏新建会话按钮',
  description: '左侧栏的新建会话菜单按钮（slot sidebar.newChatButton）。',
  slot: 'sidebar.newChatButton',
  component: 'sidebarNewChatButton',
  tags: ['sidebar', 'p5a']
});

export const P5A_SIDEBAR_UI_PLUGINS: BuiltinPlugin[] = [
  ...SIDEBAR_ACTION_PLUGINS,
  sidebarNewChatButtonPlugin
];

/* ------------------------- popups / profile ---------------------------- */

export const popupsTitlePlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.popups.title',
  name: '弹窗标题',
  description: '弹窗容器的标题区域（slot popup.title）。',
  slot: 'popup.title',
  component: 'popupTitle',
  tags: ['popups', 'p5a']
});

export const profileCloseButtonPlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.profile.closeButton',
  name: '资料面板关闭按钮',
  description: '右侧资料/共享媒体面板的关闭/返回按钮（slot profile.closeButton）。',
  slot: 'profile.closeButton',
  component: 'profileCloseButton',
  tags: ['profile', 'p5a']
});

export const P5A_POPUP_PROFILE_UI_PLUGINS: BuiltinPlugin[] = [
  popupsTitlePlugin,
  profileCloseButtonPlugin
];

/* --------------------------- chat topbar ------------------------------- */

export const chatTopbarBackPlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.chat.topbar.back',
  name: '聊天顶栏返回按钮',
  description: '聊天顶栏的返回/关闭按钮（slot chat.topbar.tools key back）。',
  slot: 'chat.topbar.tools',
  key: 'back',
  component: 'chatTopbarButton',
  props: {button: 'back'},
  tags: ['chat', 'topbar', 'p5a']
});

export const chatTopbarCallPlugin: BuiltinPlugin = createHostPlugin({
  id: 'ui.chat.topbar.call',
  name: '聊天顶栏语音通话按钮',
  description: '聊天顶栏的语音通话按钮（slot chat.topbar.tools key call）。',
  slot: 'chat.topbar.tools',
  key: 'call',
  component: 'chatTopbarButton',
  props: {button: 'call'},
  tags: ['chat', 'topbar', 'p5a']
});

export const chatTopbarGroupCallPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.chat.topbar.groupCall',
  name: '聊天顶栏群组通话/直播按钮',
  description: '聊天顶栏的视频通话与直播菜单按钮（slot chat.topbar.tools：groupCall/groupCallMenu）。',
  tags: ['chat', 'topbar', 'p5a'],
  contributions: ['groupCall', 'groupCallMenu'].map((key) => ({
    slot: 'chat.topbar.tools',
    key,
    id: `chat.topbar.tools.${key}`,
    title: `chat.topbar.tools ${key}`,
    priority: 100,
    schema: {type: 'host' as const, component: 'chatTopbarButton', props: {button: key}}
  }))
});

export const P5A_TOPBAR_UI_PLUGINS: BuiltinPlugin[] = [
  chatTopbarBackPlugin,
  chatTopbarCallPlugin,
  chatTopbarGroupCallPlugin
];

export const P5A_UI_PLUGINS: BuiltinPlugin[] = [
  ...COMPOSER_ACTION_BUTTON_PLUGINS,
  ...DIALOG_BADGE_PLUGINS,
  ...P5A_SETTINGS_UI_PLUGINS,
  ...P5A_SIDEBAR_UI_PLUGINS,
  ...P5A_POPUP_PROFILE_UI_PLUGINS,
  ...P5A_TOPBAR_UI_PLUGINS
];
