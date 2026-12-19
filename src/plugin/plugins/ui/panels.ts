/*
 * P3b built-in UI panel plugins (external declarative + host component bridge).
 *
 * Each plugin owns one bounded existing UI area through a P2a UI slot:
 *  - settings.subtab       settings page sub-tab rows
 *  - settings.section      settings page main sections (wallet / premium)
 *  - emoticons.tabs        emoticons / stickers dropdown tab buttons
 *  - chat.topbar.tools     chat top bar action buttons (search / filters / more)
 *  - sidebar.menu          left sidebar tools menu entries
 *  - profile.actions       right sidebar / chat info panel header actions
 *  - popup.closeButton     popup container close / back button
 *
 * Disabling one plugin unregisters its declarative contributions and the
 * existing Solid/DOM component immediately falls back to its original markup.
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

function hostKeyedContribution(slot: string, key: string, component: string, props: Record<string, any> = {}) {
  return {
    slot,
    key,
    id: `${slot}.${key}`,
    title: `${slot} ${key}`,
    priority: 100,
    schema: {type: 'host' as const, component, props: {key, ...props}}
  };
}

export const settingsSubtabsAccountPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.subtabs.account',
  name: '设置页账户/隐私分类',
  description: '设置页的通知、隐私安全与通用分类条目（slot settings.subtab：notifications/privacy/general）。',
  tags: ['settings', 'panels', 'subtabs'],
  contributions: ['notifications', 'privacy', 'general'].map((key) =>
    hostKeyedContribution('settings.subtab', key, 'settingsSubtabRow', {subtab: key})
  )
});

export const settingsSubtabsDataPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.subtabs.data',
  name: '设置页数据/存储分类',
  description: '设置页的数据存储、文件夹、贴纸与设备分类条目（slot settings.subtab：data/folders/stickers/speakers）。',
  tags: ['settings', 'panels', 'subtabs'],
  contributions: ['data', 'folders', 'stickers', 'speakers'].map((key) =>
    hostKeyedContribution('settings.subtab', key, 'settingsSubtabRow', {subtab: key})
  )
});

export const settingsSectionWalletPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.section.wallet',
  name: '设置页钱包分区',
  description: '设置页的钱包余额分区（slot settings.section key wallet）。',
  tags: ['settings', 'panels', 'sections'],
  contributions: [hostKeyedContribution('settings.section', 'wallet', 'settingsSection', {section: 'wallet'})]
});

export const settingsSectionPremiumPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.settings.section.premium',
  name: '设置页 Premium/商业分区',
  description: '设置页的 Premium、Telegram Business、Stars 与礼物分区（slot settings.section key premium）。',
  tags: ['settings', 'panels', 'sections'],
  contributions: [hostKeyedContribution('settings.section', 'premium', 'settingsSection', {section: 'premium'})]
});

export const emoticonsTabsCorePlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.emoticons.tabs.core',
  name: '表情选择器核心标签',
  description: '表情/贴纸选择器的搜索、Emoji 与删除标签按钮（slot emoticons.tabs：search/emoji/delete）。',
  tags: ['emoticons', 'panels'],
  contributions: ['search', 'emoji', 'delete'].map((key) =>
    hostKeyedContribution('emoticons.tabs', key, 'emoticonsTabButton', {tab: key})
  )
});

export const emoticonsTabsMediaPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.emoticons.tabs.media',
  name: '表情选择器贴纸/GIF 标签',
  description: '表情/贴纸选择器的贴纸与 GIF 标签按钮（slot emoticons.tabs：stickers/gifs）。',
  tags: ['emoticons', 'panels'],
  contributions: ['stickers', 'gifs'].map((key) =>
    hostKeyedContribution('emoticons.tabs', key, 'emoticonsTabButton', {tab: key})
  )
});

export const chatTopbarSearchPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.chat.topbar.search',
  name: '聊天顶栏搜索/筛选按钮',
  description: '聊天顶栏的搜索按钮与日志筛选按钮（slot chat.topbar.tools：search/logFilters）。',
  tags: ['chat', 'panels', 'topbar'],
  contributions: ['search', 'logFilters'].map((key) =>
    hostKeyedContribution('chat.topbar.tools', key, 'chatTopbarButton', {button: key})
  )
});

export const chatTopbarMenuPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.chat.topbar.menu',
  name: '聊天顶栏更多菜单按钮',
  description: '聊天顶栏的“更多”菜单按钮（slot chat.topbar.tools key more）。',
  tags: ['chat', 'panels', 'topbar'],
  contributions: [hostKeyedContribution('chat.topbar.tools', 'more', 'chatTopbarButton', {button: 'more'})]
});

export const sidebarMenuMainPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.sidebar.menu.main',
  name: '侧栏菜单主要条目',
  description: '左侧栏工具菜单的收藏夹、归档、联系人与设置条目（slot sidebar.menu：savedMessages/archive/contacts/settings）。',
  tags: ['sidebar', 'panels', 'menu'],
  contributions: ['savedMessages', 'archive', 'contacts', 'settings'].map((key) =>
    hostKeyedContribution('sidebar.menu', key, 'sidebarMenuItem', {item: key})
  )
});

export const sidebarMenuDiscoveryPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.sidebar.menu.discovery',
  name: '侧栏菜单发现条目',
  description: '左侧栏工具菜单的新闻、故事、钱包与通话条目（slot sidebar.menu：news/stories/wallet/calls）。',
  tags: ['sidebar', 'panels', 'menu'],
  contributions: ['news', 'stories', 'wallet', 'calls'].map((key) =>
    hostKeyedContribution('sidebar.menu', key, 'sidebarMenuItem', {item: key})
  )
});

export const profileActionEditPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.profile.actions.edit',
  name: '资料面板编辑按钮',
  description: '右侧资料/聊天信息面板头部的编辑按钮（slot profile.actions key edit）。',
  tags: ['profile', 'panels', 'sidebar'],
  contributions: [hostKeyedContribution('profile.actions', 'edit', 'profileActionButton', {action: 'edit'})]
});

export const profileActionMenuPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.profile.actions.menu',
  name: '资料面板更多菜单',
  description: '右侧资料/聊天信息面板头部的更多菜单按钮（slot profile.actions key menu）。',
  tags: ['profile', 'panels', 'sidebar'],
  contributions: [hostKeyedContribution('profile.actions', 'menu', 'profileActionButton', {action: 'menu'})]
});

export const popupClosePlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.popups.close',
  name: '弹窗关闭按钮',
  description: '弹窗容器（PopupElement.CloseButton）的关闭/返回按钮（slot popup.closeButton）。',
  tags: ['popups', 'panels'],
  contributions: [{
    slot: 'popup.closeButton',
    id: 'popupCloseButton',
    title: '弹窗关闭按钮',
    priority: 100,
    schema: {type: 'host', component: 'popupCloseButton', props: {}}
  }]
});

export const PANEL_UI_PLUGINS: BuiltinPlugin[] = [
  settingsSubtabsAccountPlugin,
  settingsSubtabsDataPlugin,
  settingsSectionWalletPlugin,
  settingsSectionPremiumPlugin,
  emoticonsTabsCorePlugin,
  emoticonsTabsMediaPlugin,
  chatTopbarSearchPlugin,
  chatTopbarMenuPlugin,
  sidebarMenuMainPlugin,
  sidebarMenuDiscoveryPlugin,
  profileActionEditPlugin,
  profileActionMenuPlugin,
  popupClosePlugin
];
