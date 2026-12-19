/*
 * P5c (P5.3) built-in UI area plugins: remaining large UI regions exposed as
 * independently enable/disable-able keyed declarative UI slot plugins.
 *
 * Every plugin is external + declarative (`host` node) and falls back to the
 * original tweb UI when disabled/unloaded; `show:false` hides the area.
 *
 *  - sidebar.tab          settings/content sub-tabs (19 plugins)
 *  - popup.body           major popup bodies (13 plugins)
 *  - composer.attachMenu  composer attachment menu entries (13 plugins)
 *  - mediaViewer.toolbar  media viewer toolbar buttons (8 plugins)
 *  - emoticons.tabContent emoji/stickers/gifs panel content (3 plugins)
 *  - chat.contextMenu.item message context menu actions (13 plugins)
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

type KeyedHostSpec = {
  id: string;
  name: string;
  description: string;
  slot: string;
  key: string;
  component: string;
  props?: Record<string, any>;
  tags?: string[];
};

function keyedHostPlugin(spec: KeyedHostSpec): BuiltinPlugin {
  return createUISlotPlugin({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    tags: spec.tags ?? ['ui-area', 'p5c'],
    contributions: [{
      slot: spec.slot,
      key: spec.key,
      id: `${spec.slot}.${spec.key}`,
      title: spec.name,
      priority: 100,
      schema: {type: 'host', component: spec.component, props: {key: spec.key, ...(spec.props ?? {})}}
    }]
  });
}

/* ----------------------------- sidebar.tab ---------------------------- */

export const SETTINGS_TAB_SPECS: Array<{key: string; id: string; name: string; titleKey: string}> = [
  {key: 'general', id: 'ui.settings.tab.general', name: '设置-通用子页', titleKey: 'Telegram.GeneralSettingsViewController'},
  {key: 'notifications', id: 'ui.settings.tab.notifications', name: '设置-通知子页', titleKey: 'Telegram.NotificationSettingsViewController'},
  {key: 'data', id: 'ui.settings.tab.data', name: '设置-数据与存储子页', titleKey: 'DataSettings'},
  {key: 'privacy', id: 'ui.settings.tab.privacy', name: '设置-隐私与安全子页', titleKey: 'AccountSettings.PrivacyAndSecurity'},
  {key: 'language', id: 'ui.settings.tab.language', name: '设置-语言子页', titleKey: 'Telegram.LanguageViewController'},
  {key: 'experimental', id: 'ui.settings.tab.experimental', name: '设置-实验功能子页', titleKey: 'Experimental.Title'},
  {key: 'activeSessions', id: 'ui.settings.tab.activeSessions', name: '设置-活跃会话子页', titleKey: 'SessionsTitle'},
  {key: 'webSessions', id: 'ui.settings.tab.webSessions', name: '设置-网页会话子页', titleKey: 'WebSessionsTitle'},
  {key: 'passkeys', id: 'ui.settings.tab.passkeys', name: '设置-通行密钥子页', titleKey: 'Privacy.Passkeys'},
  {key: 'shortcuts', id: 'ui.settings.tab.shortcuts', name: '设置-键盘快捷键子页', titleKey: 'KeyboardShortcuts.Title'},
  {key: 'stickers', id: 'ui.settings.tab.stickers', name: '设置-贴纸与表情子页', titleKey: 'StickersName'},
  {key: 'speakers', id: 'ui.settings.tab.speakers', name: '设置-扬声器与摄像头子页', titleKey: 'AccountSettings.SpeakersAndCamera'},
  {key: 'folders', id: 'ui.settings.tab.folders', name: '设置-聊天文件夹子页', titleKey: 'ChatList.Filter.List.Title'},
  {key: 'editProfile', id: 'ui.settings.tab.editProfile', name: '设置-编辑资料子页', titleKey: 'EditAccount.Title'},
  {key: 'chatBackground', id: 'ui.settings.tab.chatBackground', name: '设置-聊天背景子页', titleKey: 'ChatBackground'},
  {key: 'powerSaving', id: 'ui.settings.tab.powerSaving', name: '设置-省电模式子页', titleKey: 'LiteMode.Title'},
  {key: 'privacyMessages', id: 'ui.settings.tab.privacyMessages', name: '设置-隐私消息子页', titleKey: 'PrivacyMessages'},
  {key: 'quickReaction', id: 'ui.settings.tab.quickReaction', name: '设置-双击回应子页', titleKey: 'DoubleTapSetting'},
  {key: 'twoStep', id: 'ui.settings.tab.twoStep', name: '设置-两步验证子页', titleKey: 'TwoStepVerificationTitle'}
];

export const SETTINGS_TAB_UI_PLUGINS: BuiltinPlugin[] = SETTINGS_TAB_SPECS.map((spec) => keyedHostPlugin({
  id: spec.id,
  name: spec.name,
  description: `设置/侧栏子页“${spec.name.replace(/^设置-/, '')}”内容宿主（slot sidebar.tab key ${spec.titleKey}）。`,
  slot: 'sidebar.tab',
  key: spec.titleKey,
  component: 'tabContent',
  props: {tabKey: spec.key, titleKey: spec.titleKey},
  tags: ['settings', 'sidebar', 'tab', 'p5c']
}));

/* ------------------------------ popup.body ----------------------------- */

export const POPUP_BODY_SPECS: Array<{key: string; id: string; name: string}> = [
  {key: 'forward', id: 'ui.popup.body.forward', name: '转发弹窗主体'},
  {key: 'pickUser', id: 'ui.popup.body.pickUser', name: '选择用户弹窗主体'},
  {key: 'chooseGift', id: 'ui.popup.body.chooseGift', name: '选择收藏礼物弹窗主体'},
  {key: 'chooseStory', id: 'ui.popup.body.chooseStory', name: '选择故事弹窗主体'},
  {key: 'linkQrCode', id: 'ui.popup.body.linkQrCode', name: '链接二维码弹窗主体'},
  {key: 'payment', id: 'ui.popup.body.payment', name: '支付弹窗主体'},
  {key: 'stars', id: 'ui.popup.body.stars', name: 'Stars 弹窗主体'},
  {key: 'sendGift', id: 'ui.popup.body.sendGift', name: '发送礼物弹窗主体'},
  {key: 'giftPremium', id: 'ui.popup.body.giftPremium', name: '赠送 Premium 弹窗主体'},
  {key: 'stickers', id: 'ui.popup.body.stickers', name: '贴纸包弹窗主体'},
  {key: 'createPoll', id: 'ui.popup.body.createPoll', name: '创建投票弹窗主体'},
  {key: 'reportAd', id: 'ui.popup.body.reportAd', name: '举报广告/消息弹窗主体'},
  {key: 'storyViewers', id: 'ui.popup.body.storyViewers', name: '故事浏览者弹窗主体'}
];

export const POPUP_BODY_UI_PLUGINS: BuiltinPlugin[] = POPUP_BODY_SPECS.map((spec) => keyedHostPlugin({
  id: spec.id,
  name: spec.name,
  description: `${spec.name}（slot popup.body key ${spec.key}）；默认委托原弹窗内容，禁用回落，show:false 隐藏主体。`,
  slot: 'popup.body',
  key: spec.key,
  component: 'popupBody',
  props: {popup: spec.key},
  tags: ['popups', 'overlay', 'p5c']
}));

/* --------------------------- composer.attachMenu ----------------------- */

export const ATTACH_MENU_UI_SPECS: Array<{key: string; id: string; name: string; description: string}> = [
  {key: 'media', id: 'ui.composer.attachMenu.media', name: '附件-照片与视频', description: '照片或视频'},
  {key: 'audio', id: 'ui.composer.attachMenu.audio', name: '附件-音频', description: '音频文件'},
  {key: 'document', id: 'ui.composer.attachMenu.document', name: '附件-文件', description: '普通文件'},
  {key: 'music', id: 'ui.composer.attachMenu.music', name: '附件-音乐', description: '音乐搜索'},
  {key: 'location', id: 'ui.composer.attachMenu.location', name: '附件-位置', description: '地理位置'},
  {key: 'article', id: 'ui.composer.attachMenu.article', name: '附件-文章', description: '富媒体文章'},
  {key: 'collage', id: 'ui.composer.attachMenu.collage', name: '附件-拼图', description: '将所选媒体拼成拼图'},
  {key: 'slideshow', id: 'ui.composer.attachMenu.slideshow', name: '附件-幻灯片', description: '将所选媒体设为幻灯片'},
  {key: 'editMedia', id: 'ui.composer.attachMenu.editMedia', name: '附件-编辑媒体', description: '编辑媒体'},
  {key: 'giftPremium', id: 'ui.composer.attachMenu.giftPremium', name: '附件-赠送 Premium', description: '赠送 Telegram Premium'},
  {key: 'sendMoney', id: 'ui.composer.attachMenu.sendMoney', name: '附件-发送钱包转账', description: '钱包转账'},
  {key: 'poll', id: 'ui.composer.attachMenu.poll', name: '附件-创建投票', description: '创建投票'},
  {key: 'checklist', id: 'ui.composer.attachMenu.checklist', name: '附件-清单', description: '创建清单'}
];

export const ATTACH_MENU_UI_PLUGINS: BuiltinPlugin[] = ATTACH_MENU_UI_SPECS.map((spec) => keyedHostPlugin({
  id: spec.id,
  name: spec.name,
  description: `输入栏附件菜单项：${spec.description}（slot composer.attachMenu key ${spec.key}）；host 返回原菜单选项，禁用回落，show:false 隐藏。`,
  slot: 'composer.attachMenu',
  key: spec.key,
  component: 'attachMenuItem',
  props: {item: spec.key},
  tags: ['composer', 'attach-menu', 'p5c']
}));

/* --------------------------- mediaViewer.toolbar ----------------------- */

export const MEDIA_VIEWER_TOOLBAR_SPECS: Array<{key: string; id: string; name: string}> = [
  {key: 'edit', id: 'ui.mediaViewer.toolbar.edit', name: '媒体查看器-编辑按钮'},
  {key: 'delete', id: 'ui.mediaViewer.toolbar.delete', name: '媒体查看器-删除按钮'},
  {key: 'forward', id: 'ui.mediaViewer.toolbar.forward', name: '媒体查看器-转发按钮'},
  {key: 'copy', id: 'ui.mediaViewer.toolbar.copy', name: '媒体查看器-复制按钮'},
  {key: 'download', id: 'ui.mediaViewer.toolbar.download', name: '媒体查看器-下载按钮'},
  {key: 'rotate', id: 'ui.mediaViewer.toolbar.rotate', name: '媒体查看器-旋转按钮'},
  {key: 'zoomin', id: 'ui.mediaViewer.toolbar.zoomin', name: '媒体查看器-缩放按钮'},
  {key: 'close', id: 'ui.mediaViewer.toolbar.close', name: '媒体查看器-关闭按钮'}
];

export const MEDIA_VIEWER_TOOLBAR_UI_PLUGINS: BuiltinPlugin[] = MEDIA_VIEWER_TOOLBAR_SPECS.map((spec) => keyedHostPlugin({
  id: spec.id,
  name: spec.name,
  description: `${spec.name}（slot mediaViewer.toolbar key ${spec.key}）；默认委托原 ButtonIcon，禁用回落，show:false 隐藏。`,
  slot: 'mediaViewer.toolbar',
  key: spec.key,
  component: 'mediaViewerToolbarButton',
  props: {button: spec.key},
  tags: ['media', 'viewer', 'p5c']
}));

/* -------------------------- emoticons.tabContent ----------------------- */

export const EMOTICONS_TAB_CONTENT_SPECS: Array<{key: string; id: string; name: string}> = [
  {key: 'emoji', id: 'ui.emoticons.tabContent.emoji', name: '表情面板-Emoji 内容区'},
  {key: 'stickers', id: 'ui.emoticons.tabContent.stickers', name: '表情面板-贴纸内容区'},
  {key: 'gifs', id: 'ui.emoticons.tabContent.gifs', name: '表情面板-GIF 内容区'}
];

export const EMOTICONS_TAB_CONTENT_UI_PLUGINS: BuiltinPlugin[] = EMOTICONS_TAB_CONTENT_SPECS.map((spec) => keyedHostPlugin({
  id: spec.id,
  name: spec.name,
  description: `${spec.name}（slot emoticons.tabContent key ${spec.key}）；默认委托原 tab.container，禁用回落，show:false 隐藏。`,
  slot: 'emoticons.tabContent',
  key: spec.key,
  component: 'emoticonsTabContent',
  props: {tab: spec.key},
  tags: ['emoticons', 'stickers', 'gif', 'p5c']
}));

/* -------------------------- chat.contextMenu.item ---------------------- */

export const CONTEXT_MENU_UI_SPECS: Array<{key: string; id: string; name: string}> = [
  {key: 'reply', id: 'ui.chat.contextMenu.item.reply', name: '消息菜单-回复'},
  {key: 'quote', id: 'ui.chat.contextMenu.item.quote', name: '消息菜单-引用'},
  {key: 'edit', id: 'ui.chat.contextMenu.item.edit', name: '消息菜单-编辑'},
  {key: 'copy', id: 'ui.chat.contextMenu.item.copy', name: '消息菜单-复制文本'},
  {key: 'save', id: 'ui.chat.contextMenu.item.save', name: '消息菜单-保存到收藏/GIF'},
  {key: 'translate', id: 'ui.chat.contextMenu.item.translate', name: '消息菜单-翻译'},
  {key: 'pin', id: 'ui.chat.contextMenu.item.pin', name: '消息菜单-置顶'},
  {key: 'unpin', id: 'ui.chat.contextMenu.item.unpin', name: '消息菜单-取消置顶'},
  {key: 'download', id: 'ui.chat.contextMenu.item.download', name: '消息菜单-下载媒体'},
  {key: 'forward', id: 'ui.chat.contextMenu.item.forward', name: '消息菜单-转发'},
  {key: 'report', id: 'ui.chat.contextMenu.item.report', name: '消息菜单-举报'},
  {key: 'delete', id: 'ui.chat.contextMenu.item.delete', name: '消息菜单-删除'},
  {key: 'select', id: 'ui.chat.contextMenu.item.select', name: '消息菜单-选择'}
];

export const CONTEXT_MENU_UI_PLUGINS: BuiltinPlugin[] = CONTEXT_MENU_UI_SPECS.map((spec) => keyedHostPlugin({
  id: spec.id,
  name: spec.name,
  description: `${spec.name}（slot chat.contextMenu.item key ${spec.key}）；host 返回原菜单项，禁用回落，show:false 隐藏。`,
  slot: 'chat.contextMenu.item',
  key: spec.key,
  component: 'contextMenuItem',
  props: {item: spec.key},
  tags: ['chat', 'context-menu', 'p5c']
}));

export const P5C_UI_PLUGINS: BuiltinPlugin[] = [
  ...SETTINGS_TAB_UI_PLUGINS,
  ...POPUP_BODY_UI_PLUGINS,
  ...ATTACH_MENU_UI_PLUGINS,
  ...MEDIA_VIEWER_TOOLBAR_UI_PLUGINS,
  ...EMOTICONS_TAB_CONTENT_UI_PLUGINS,
  ...CONTEXT_MENU_UI_PLUGINS
];

export const P5C_UI_PLUGIN_IDS: string[] = P5C_UI_PLUGINS.map((plugin) => plugin.manifest.id);
