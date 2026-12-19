/*
 * P5d (P5.4) built-in UI area plugins: remaining UI regions (stories actions,
 * calls/group calls, wallet sections/menu, media editor/pdf viewer/media peek,
 * passcode lock, member tags, folder tags, chat tips, forum tab, news, premium
 * sections, profile fields, rich message input topbar and extra popup bodies).
 *
 * Every plugin is external + declarative (`host` node) and falls back to the
 * original tweb UI when disabled/unloaded; `show:false` hides the area.
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

type HostSpec = {
  id: string;
  name: string;
  description: string;
  slot: string;
  key: string;
  component: string;
  props?: Record<string, any>;
  tags?: string[];
};

function keyedHostPlugin(spec: HostSpec): BuiltinPlugin {
  return createUISlotPlugin({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    tags: spec.tags ?? ['ui-area', 'p5d'],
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

function fromSpecs(specs: HostSpec[]): BuiltinPlugin[] {
  return specs.map(keyedHostPlugin);
}

/* --------------------------- mediaEditor.tabs -------------------------- */

export const MEDIA_EDITOR_TAB_SPECS: HostSpec[] = [
  {id: 'ui.mediaEditor.tab.adjustments', name: '媒体编辑器-调整标签', description: '媒体编辑器调整标签页入口（slot mediaEditor.tabs key adjustments）。', slot: 'mediaEditor.tabs', key: 'adjustments', component: 'mediaEditorTab', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.tab.crop', name: '媒体编辑器-裁剪标签', description: '媒体编辑器裁剪标签页入口（slot mediaEditor.tabs key crop）。', slot: 'mediaEditor.tabs', key: 'crop', component: 'mediaEditorTab', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.tab.text', name: '媒体编辑器-文字标签', description: '媒体编辑器文字标签页入口（slot mediaEditor.tabs key text）。', slot: 'mediaEditor.tabs', key: 'text', component: 'mediaEditorTab', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.tab.brush', name: '媒体编辑器-画笔标签', description: '媒体编辑器画笔标签页入口（slot mediaEditor.tabs key brush）。', slot: 'mediaEditor.tabs', key: 'brush', component: 'mediaEditorTab', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.tab.stickers', name: '媒体编辑器-贴纸标签', description: '媒体编辑器贴纸标签页入口（slot mediaEditor.tabs key stickers）。', slot: 'mediaEditor.tabs', key: 'stickers', component: 'mediaEditorTab', tags: ['mediaEditor', 'p5d']}
];

/* -------------------------- mediaEditor.topbar ------------------------- */

export const MEDIA_EDITOR_TOPBAR_SPECS: HostSpec[] = [
  {id: 'ui.mediaEditor.topbar.close', name: '媒体编辑器-关闭按钮', description: '媒体编辑器顶栏关闭按钮（slot mediaEditor.topbar key close）。', slot: 'mediaEditor.topbar', key: 'close', component: 'mediaEditorTopbarButton', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.topbar.undo', name: '媒体编辑器-撤销按钮', description: '媒体编辑器顶栏撤销按钮（slot mediaEditor.topbar key undo）。', slot: 'mediaEditor.topbar', key: 'undo', component: 'mediaEditorTopbarButton', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.topbar.redo', name: '媒体编辑器-重做按钮', description: '媒体编辑器顶栏重做按钮（slot mediaEditor.topbar key redo）。', slot: 'mediaEditor.topbar', key: 'redo', component: 'mediaEditorTopbarButton', tags: ['mediaEditor', 'p5d']},
  {id: 'ui.mediaEditor.topbar.done', name: '媒体编辑器-完成按钮', description: '媒体编辑器顶栏完成按钮（slot mediaEditor.topbar key done）。', slot: 'mediaEditor.topbar', key: 'done', component: 'mediaEditorTopbarButton', tags: ['mediaEditor', 'p5d']}
];

/* --------------------------- pdfViewer.toolbar ------------------------- */

export const PDF_VIEWER_TOOLBAR_SPECS: HostSpec[] = [
  {id: 'ui.pdfViewer.toolbar.download', name: 'PDF 查看器-下载', description: 'PDF 查看器下载按钮与菜单项（slot pdfViewer.toolbar key download）。', slot: 'pdfViewer.toolbar', key: 'download', component: 'pdfViewerToolbar', tags: ['pdfViewer', 'p5d']},
  {id: 'ui.pdfViewer.toolbar.findPrev', name: 'PDF 查看器-上一处匹配', description: 'PDF 搜索栏上一处匹配按钮（slot pdfViewer.toolbar key findPrev）。', slot: 'pdfViewer.toolbar', key: 'findPrev', component: 'pdfViewerToolbar', tags: ['pdfViewer', 'p5d']},
  {id: 'ui.pdfViewer.toolbar.findNext', name: 'PDF 查看器-下一处匹配', description: 'PDF 搜索栏下一处匹配按钮（slot pdfViewer.toolbar key findNext）。', slot: 'pdfViewer.toolbar', key: 'findNext', component: 'pdfViewerToolbar', tags: ['pdfViewer', 'p5d']},
  {id: 'ui.pdfViewer.toolbar.zoom', name: 'PDF 查看器-缩放菜单', description: 'PDF 查看器缩放菜单项（slot pdfViewer.toolbar key zoom）。', slot: 'pdfViewer.toolbar', key: 'zoom', component: 'pdfViewerToolbar', tags: ['pdfViewer', 'p5d']}
];

/* ------------------------- stories.viewer.action ----------------------- */

export const STORIES_VIEWER_ACTION_SPECS: HostSpec[] = [
  {id: 'ui.stories.viewer.action.album', name: '故事-加入相册', description: '故事查看器菜单“加入相册/新建相册”（slot stories.viewer.action key album）。', slot: 'stories.viewer.action', key: 'album', component: 'storiesAction', tags: ['stories', 'p5d']},
  {id: 'ui.stories.viewer.action.speed', name: '故事-播放速度', description: '故事查看器菜单播放速度（slot stories.viewer.action key speed）。', slot: 'stories.viewer.action', key: 'speed', component: 'storiesAction', tags: ['stories', 'p5d']},
  {id: 'ui.stories.viewer.action.settings', name: '故事-设置', description: '故事查看器菜单故事设置（slot stories.viewer.action key settings）。', slot: 'stories.viewer.action', key: 'settings', component: 'storiesAction', tags: ['stories', 'p5d']},
  {id: 'ui.stories.viewer.action.pin', name: '故事-置顶到资料/帖子', description: '故事查看器菜单置顶到资料或帖子（slot stories.viewer.action key pin）。', slot: 'stories.viewer.action', key: 'pin', component: 'storiesAction', tags: ['stories', 'p5d']},
  {id: 'ui.stories.viewer.action.unpin', name: '故事-取消置顶', description: '故事查看器菜单从资料或帖子移除（slot stories.viewer.action key unpin）。', slot: 'stories.viewer.action', key: 'unpin', component: 'storiesAction', tags: ['stories', 'p5d']},
  {id: 'ui.stories.viewer.action.delete', name: '故事-删除', description: '故事查看器菜单删除故事（slot stories.viewer.action key delete）。', slot: 'stories.viewer.action', key: 'delete', component: 'storiesAction', tags: ['stories', 'p5d']}
];

/* ----------------------------- call.control ---------------------------- */

export const CALL_CONTROL_SPECS: HostSpec[] = [
  {id: 'ui.call.control.camera', name: '通话-摄像头按钮', description: '通话面板摄像头开关按钮（slot call.control key camera）。', slot: 'call.control', key: 'camera', component: 'callControl', tags: ['call', 'p5d']},
  {id: 'ui.call.control.screen', name: '通话-屏幕共享按钮', description: '通话面板屏幕共享开关按钮（slot call.control key screen）。', slot: 'call.control', key: 'screen', component: 'callControl', tags: ['call', 'p5d']},
  {id: 'ui.call.control.mute', name: '通话-麦克风按钮', description: '通话面板麦克风开关按钮（slot call.control key mute）。', slot: 'call.control', key: 'mute', component: 'callControl', tags: ['call', 'p5d']},
  {id: 'ui.call.control.hangup', name: '通话-挂断按钮', description: '通话面板挂断/拒绝按钮（slot call.control key hangup）。', slot: 'call.control', key: 'hangup', component: 'callControl', tags: ['call', 'p5d']},
  {id: 'ui.call.control.accept', name: '通话-接听按钮', description: '通话面板接听按钮（slot call.control key accept）。', slot: 'call.control', key: 'accept', component: 'callControl', tags: ['call', 'p5d']},
  {id: 'ui.call.control.settings', name: '通话-设置按钮', description: '通话面板右上角设置按钮（slot call.control key settings）。', slot: 'call.control', key: 'settings', component: 'callControl', tags: ['call', 'p5d']}
];

/* --------------------------- groupCall.control ------------------------- */

export const GROUP_CALL_CONTROL_SPECS: HostSpec[] = [
  {id: 'ui.groupCall.control.camera', name: '群通话-摄像头按钮', description: '群通话控制栏摄像头按钮（slot groupCall.control key camera）。', slot: 'groupCall.control', key: 'camera', component: 'groupCallControl', tags: ['groupCall', 'p5d']},
  {id: 'ui.groupCall.control.mute', name: '群通话-麦克风按钮', description: '群通话控制栏麦克风按钮（slot groupCall.control key mute）。', slot: 'groupCall.control', key: 'mute', component: 'groupCallControl', tags: ['groupCall', 'p5d']},
  {id: 'ui.groupCall.control.settings', name: '群通话-设置按钮', description: '群通话控制栏设置按钮（slot groupCall.control key settings）。', slot: 'groupCall.control', key: 'settings', component: 'groupCallControl', tags: ['groupCall', 'p5d']},
  {id: 'ui.groupCall.control.leave', name: '群通话-离开按钮', description: '群通话控制栏离开按钮（slot groupCall.control key leave）。', slot: 'groupCall.control', key: 'leave', component: 'groupCallControl', tags: ['groupCall', 'p5d']}
];

/* ------------------------------ wallet.menu ---------------------------- */

export const WALLET_MENU_SPECS: HostSpec[] = [
  {id: 'ui.wallet.menu.currency', name: '钱包菜单-货币', description: '钱包主屏菜单货币设置项（slot wallet.menu key currency）。', slot: 'wallet.menu', key: 'currency', component: 'walletMenuItem', tags: ['wallet', 'p5d']},
  {id: 'ui.wallet.menu.keys', name: '钱包菜单-密钥与备份', description: '钱包主屏菜单密钥与备份（slot wallet.menu key keys）。', slot: 'wallet.menu', key: 'keys', component: 'walletMenuItem', tags: ['wallet', 'p5d']},
  {id: 'ui.wallet.menu.apps', name: '钱包菜单-已连接应用', description: '钱包主屏菜单已连接应用（slot wallet.menu key apps）。', slot: 'wallet.menu', key: 'apps', component: 'walletMenuItem', tags: ['wallet', 'p5d']},
  {id: 'ui.wallet.menu.passcode', name: '钱包菜单-钱包密码', description: '钱包主屏菜单钱包密码设置（slot wallet.menu key passcode）。', slot: 'wallet.menu', key: 'passcode', component: 'walletMenuItem', tags: ['wallet', 'p5d']},
  {id: 'ui.wallet.menu.whatIsWallet', name: '钱包菜单-什么是钱包', description: '钱包主屏菜单“什么是钱包”说明入口（slot wallet.menu key whatIsWallet）。', slot: 'wallet.menu', key: 'whatIsWallet', component: 'walletMenuItem', tags: ['wallet', 'p5d']}
];

/* ----------------------------- wallet.section -------------------------- */

export const WALLET_SECTION_SPECS: HostSpec[] = [
  {id: 'ui.wallet.section.actions', name: '钱包-充值/发送按钮区', description: '钱包主屏卡片下方充值/发送按钮区（slot wallet.section key actions）。', slot: 'wallet.section', key: 'actions', component: 'walletSection', tags: ['wallet', 'p5d']},
  {id: 'ui.wallet.section.parked', name: '钱包-旧钱包提示区', description: '钱包主屏旧钱包/冲突提示行（slot wallet.section key parked）。', slot: 'wallet.section', key: 'parked', component: 'walletSection', tags: ['wallet', 'p5d']},
  {id: 'ui.wallet.section.earnings', name: '钱包-Gram 收益区', description: '钱包主屏 Gram 收益行（slot wallet.section key earnings）。', slot: 'wallet.section', key: 'earnings', component: 'walletSection', tags: ['wallet', 'p5d']}
];

/* ----------------------------- mediaPeek.kind -------------------------- */

export const MEDIA_PEEK_KIND_SPECS: HostSpec[] = [
  {id: 'ui.mediaPeek.kind.sticker', name: '媒体预览-贴纸', description: '按住预览贴纸（slot mediaPeek.kind key sticker）；show:false 关闭该类型预览。', slot: 'mediaPeek.kind', key: 'sticker', component: 'mediaPeekKind', tags: ['mediaPeek', 'p5d']},
  {id: 'ui.mediaPeek.kind.gif', name: '媒体预览-GIF', description: '按住预览 GIF（slot mediaPeek.kind key gif）。', slot: 'mediaPeek.kind', key: 'gif', component: 'mediaPeekKind', tags: ['mediaPeek', 'p5d']},
  {id: 'ui.mediaPeek.kind.photo', name: '媒体预览-照片', description: '按住预览照片（slot mediaPeek.kind key photo）。', slot: 'mediaPeek.kind', key: 'photo', component: 'mediaPeekKind', tags: ['mediaPeek', 'p5d']},
  {id: 'ui.mediaPeek.kind.video', name: '媒体预览-视频', description: '按住预览视频（slot mediaPeek.kind key video）。', slot: 'mediaPeek.kind', key: 'video', component: 'mediaPeekKind', tags: ['mediaPeek', 'p5d']}
];

/* --------------------------- passcodeLock.action ----------------------- */

export const PASSCODE_LOCK_ACTION_SPECS: HostSpec[] = [
  {id: 'ui.passcodeLock.action.submit', name: '锁屏-确认解锁按钮', description: '密码锁屏的 Proceed 解锁按钮（slot passcodeLock.action key submit）。', slot: 'passcodeLock.action', key: 'submit', component: 'passcodeLockAction', tags: ['passcodeLock', 'p5d']},
  {id: 'ui.passcodeLock.action.logout', name: '锁屏-退出登录链接', description: '密码锁屏的退出登录链接（slot passcodeLock.action key logout）。', slot: 'passcodeLock.action', key: 'logout', component: 'passcodeLockAction', tags: ['passcodeLock', 'p5d']}
];

/* ----------------------------- memberTag.field ------------------------- */

export const MEMBER_TAG_FIELD_SPECS: HostSpec[] = [
  {id: 'ui.memberTag.field.preview', name: '成员标签-预览', description: '成员标签编辑器的标签预览（slot memberTag.field key preview）。', slot: 'memberTag.field', key: 'preview', component: 'memberTagField', tags: ['memberTag', 'p5d']},
  {id: 'ui.memberTag.field.input', name: '成员标签-输入框', description: '成员标签编辑器的标签输入框（slot memberTag.field key input）。', slot: 'memberTag.field', key: 'input', component: 'memberTagField', tags: ['memberTag', 'p5d']}
];

/* ------------------------------ folderTags.tag ------------------------- */

export const FOLDER_TAGS_TAG_SPECS: HostSpec[] = [
  {id: 'ui.folderTags.tag.list', name: '文件夹标签-行内标签列表', description: '会话列表行内的文件夹标签列表（slot folderTags.tag key list）。', slot: 'folderTags.tag', key: 'list', component: 'folderTag', tags: ['folderTags', 'p5d']},
  {id: 'ui.folderTags.tag.more', name: '文件夹标签-更多徽标', description: '会话列表行内文件夹标签“+N”更多徽标（slot folderTags.tag key more）。', slot: 'folderTags.tag', key: 'more', component: 'folderTag', tags: ['folderTags', 'p5d']}
];

/* ------------------------------ chatTips.card -------------------------- */

export const CHAT_TIPS_CARD_SPECS: HostSpec[] = [
  {id: 'ui.chatTips.card.appearance', name: '聊天提示卡片-外观', description: '空聊天页提示卡片“外观”（slot chatTips.card key appearance）。', slot: 'chatTips.card', key: 'appearance', component: 'chatTipCard', tags: ['chatTips', 'p5d']},
  {id: 'ui.chatTips.card.stickers', name: '聊天提示卡片-贴纸', description: '空聊天页提示卡片“贴纸”（slot chatTips.card key stickers）。', slot: 'chatTips.card', key: 'stickers', component: 'chatTipCard', tags: ['chatTips', 'p5d']},
  {id: 'ui.chatTips.card.chats', name: '聊天提示卡片-聊天', description: '空聊天页提示卡片“聊天”（slot chatTips.card key chats）。', slot: 'chatTips.card', key: 'chats', component: 'chatTipCard', tags: ['chatTips', 'p5d']}
];

/* ----------------------------- forumTab.menu --------------------------- */

export const FORUM_TAB_MENU_SPECS: HostSpec[] = [
  {id: 'ui.forumTab.menu.edit', name: '社群/论坛菜单-编辑社群', description: '社群论坛页头部菜单“编辑社群”（slot forumTab.menu key edit）。', slot: 'forumTab.menu', key: 'edit', component: 'forumTabMenuItem', tags: ['forumTab', 'communities', 'p5d']},
  {id: 'ui.forumTab.menu.mute', name: '社群/论坛菜单-静音', description: '社群论坛页头部菜单“静音”（slot forumTab.menu key mute）。', slot: 'forumTab.menu', key: 'mute', component: 'forumTabMenuItem', tags: ['forumTab', 'communities', 'p5d']},
  {id: 'ui.forumTab.menu.unmute', name: '社群/论坛菜单-取消静音', description: '社群论坛页头部菜单“取消静音”（slot forumTab.menu key unmute）。', slot: 'forumTab.menu', key: 'unmute', component: 'forumTabMenuItem', tags: ['forumTab', 'communities', 'p5d']},
  {id: 'ui.forumTab.menu.newTopic', name: '论坛菜单-新建话题', description: '论坛页头部菜单“新建话题”（slot forumTab.menu key newTopic）。', slot: 'forumTab.menu', key: 'newTopic', component: 'forumTabMenuItem', tags: ['forumTab', 'p5d']}
];

/* ------------------------------ news.action ---------------------------- */

export const NEWS_ACTION_SPECS: HostSpec[] = [
  {id: 'ui.news.action.headerToggle', name: '新闻-顶栏切换按钮', description: '侧栏顶部的新闻切换按钮（slot news.action key headerToggle）。', slot: 'news.action', key: 'headerToggle', component: 'newsAction', tags: ['news', 'p5d']},
  {id: 'ui.news.action.interesting', name: '新闻菜单-感兴趣', description: '新闻帖子菜单“感兴趣”（slot news.action key interesting）。', slot: 'news.action', key: 'interesting', component: 'newsAction', tags: ['news', 'p5d']},
  {id: 'ui.news.action.notInterested', name: '新闻菜单-不感兴趣', description: '新闻帖子菜单“不感兴趣”（slot news.action key notInterested）。', slot: 'news.action', key: 'notInterested', component: 'newsAction', tags: ['news', 'p5d']},
  {id: 'ui.news.action.translate', name: '新闻菜单-翻译', description: '新闻帖子菜单翻译（slot news.action key translate）。', slot: 'news.action', key: 'translate', component: 'newsAction', tags: ['news', 'p5d']},
  {id: 'ui.news.action.share', name: '新闻菜单-分享', description: '新闻帖子菜单分享（slot news.action key share）。', slot: 'news.action', key: 'share', component: 'newsAction', tags: ['news', 'p5d']}
];

/* ----------------------------- premium.section ------------------------- */

export const PREMIUM_SECTION_SPECS: HostSpec[] = [
  {id: 'ui.premium.section.optionsForm', name: 'Premium-订阅周期表单', description: 'Premium/赠送 Premium 的订阅周期选择表单（slot premium.section key optionsForm）。', slot: 'premium.section', key: 'optionsForm', component: 'premiumSection', tags: ['premium', 'p5d']},
  {id: 'ui.premium.section.sponsoredToggle', name: 'Premium-商业推广开关', description: 'Telegram Business 的赞助消息开关区块（slot premium.section key sponsoredToggle）。', slot: 'premium.section', key: 'sponsoredToggle', component: 'premiumSection', tags: ['premium', 'p5d']}
];

/* ----------------------------- profile.field --------------------------- */

export const PROFILE_FIELD_SPECS: HostSpec[] = [
  {id: 'ui.profile.field.phone', name: '资料页-电话字段', description: '资料页主区块的电话号码字段（slot profile.field key phone）。', slot: 'profile.field', key: 'phone', component: 'profileField', tags: ['profile', 'p5d']},
  {id: 'ui.profile.field.username', name: '资料页-用户名字段', description: '资料页主区块的用户名字段（slot profile.field key username）。', slot: 'profile.field', key: 'username', component: 'profileField', tags: ['profile', 'p5d']},
  {id: 'ui.profile.field.bio', name: '资料页-简介字段', description: '资料页主区块的个人简介字段（slot profile.field key bio）。', slot: 'profile.field', key: 'bio', component: 'profileField', tags: ['profile', 'p5d']}
];

/* ------------------------- richMessageInput.topbar --------------------- */

export const RICH_MESSAGE_INPUT_TOPBAR_SPECS: HostSpec[] = [
  {id: 'ui.richMessageInput.topbar.undo', name: '富消息输入-撤销按钮', description: '富消息编辑器顶栏撤销按钮（slot richMessageInput.topbar key undo）。', slot: 'richMessageInput.topbar', key: 'undo', component: 'richMessageInputTopbar', tags: ['richMessageInput', 'p5d']},
  {id: 'ui.richMessageInput.topbar.redo', name: '富消息输入-重做按钮', description: '富消息编辑器顶栏重做按钮（slot richMessageInput.topbar key redo）。', slot: 'richMessageInput.topbar', key: 'redo', component: 'richMessageInputTopbar', tags: ['richMessageInput', 'p5d']},
  {id: 'ui.richMessageInput.topbar.expand', name: '富消息输入-展开按钮', description: '富消息编辑器展开/收起按钮（slot richMessageInput.topbar key expand）。', slot: 'richMessageInput.topbar', key: 'expand', component: 'richMessageInputTopbar', tags: ['richMessageInput', 'p5d']}
];

/* --------------------------- extra popup bodies ------------------------ */

export const EXTRA_POPUP_BODY_SPECS: HostSpec[] = [
  {id: 'ui.popup.body.ageVerification', name: '年龄验证弹窗主体', description: '年龄验证弹窗主体（slot popup.body key ageVerification）。', slot: 'popup.body', key: 'ageVerification', component: 'popupBody', props: {popup: 'ageVerification'}, tags: ['popups', 'p5d']},
  {id: 'ui.popup.body.birthday', name: '生日设置弹窗主体', description: '生日设置弹窗主体（slot popup.body key birthday）。', slot: 'popup.body', key: 'birthday', component: 'popupBody', props: {popup: 'birthday'}, tags: ['popups', 'p5d']},
  {id: 'ui.popup.body.boost', name: 'Boost 弹窗主体', description: '频道/群 Boost 弹窗主体（slot popup.body key boost）。', slot: 'popup.body', key: 'boost', component: 'popupBody', props: {popup: 'boost'}, tags: ['popups', 'p5d']},
  {id: 'ui.popup.body.editMemberTag', name: '编辑成员标签弹窗主体', description: '编辑成员标签弹窗主体（slot popup.body key editMemberTag）。', slot: 'popup.body', key: 'editMemberTag', component: 'popupBody', props: {popup: 'editMemberTag'}, tags: ['popups', 'p5d']},
  {id: 'ui.popup.body.contactDetails', name: '联系人详情弹窗主体', description: '联系人详情弹窗主体（slot popup.body key contactDetails）。', slot: 'popup.body', key: 'contactDetails', component: 'popupBody', props: {popup: 'contactDetails'}, tags: ['popups', 'p5d']}
];

export const P5D_UI_PLUGINS: BuiltinPlugin[] = [
  ...fromSpecs(MEDIA_EDITOR_TAB_SPECS),
  ...fromSpecs(MEDIA_EDITOR_TOPBAR_SPECS),
  ...fromSpecs(PDF_VIEWER_TOOLBAR_SPECS),
  ...fromSpecs(STORIES_VIEWER_ACTION_SPECS),
  ...fromSpecs(CALL_CONTROL_SPECS),
  ...fromSpecs(GROUP_CALL_CONTROL_SPECS),
  ...fromSpecs(WALLET_MENU_SPECS),
  ...fromSpecs(WALLET_SECTION_SPECS),
  ...fromSpecs(MEDIA_PEEK_KIND_SPECS),
  ...fromSpecs(PASSCODE_LOCK_ACTION_SPECS),
  ...fromSpecs(MEMBER_TAG_FIELD_SPECS),
  ...fromSpecs(FOLDER_TAGS_TAG_SPECS),
  ...fromSpecs(CHAT_TIPS_CARD_SPECS),
  ...fromSpecs(FORUM_TAB_MENU_SPECS),
  ...fromSpecs(NEWS_ACTION_SPECS),
  ...fromSpecs(PREMIUM_SECTION_SPECS),
  ...fromSpecs(PROFILE_FIELD_SPECS),
  ...fromSpecs(RICH_MESSAGE_INPUT_TOPBAR_SPECS),
  ...fromSpecs(EXTRA_POPUP_BODY_SPECS)
];

export const P5D_UI_PLUGIN_IDS: string[] = P5D_UI_PLUGINS.map((plugin) => plugin.manifest.id);

export const P5D_SLOT_KEYS: Record<string, string[]> = {
  'mediaEditor.tabs': MEDIA_EDITOR_TAB_SPECS.map((s) => s.key),
  'mediaEditor.topbar': MEDIA_EDITOR_TOPBAR_SPECS.map((s) => s.key),
  'pdfViewer.toolbar': PDF_VIEWER_TOOLBAR_SPECS.map((s) => s.key),
  'stories.viewer.action': STORIES_VIEWER_ACTION_SPECS.map((s) => s.key),
  'call.control': CALL_CONTROL_SPECS.map((s) => s.key),
  'groupCall.control': GROUP_CALL_CONTROL_SPECS.map((s) => s.key),
  'wallet.menu': WALLET_MENU_SPECS.map((s) => s.key),
  'wallet.section': WALLET_SECTION_SPECS.map((s) => s.key),
  'mediaPeek.kind': MEDIA_PEEK_KIND_SPECS.map((s) => s.key),
  'passcodeLock.action': PASSCODE_LOCK_ACTION_SPECS.map((s) => s.key),
  'memberTag.field': MEMBER_TAG_FIELD_SPECS.map((s) => s.key),
  'folderTags.tag': FOLDER_TAGS_TAG_SPECS.map((s) => s.key),
  'chatTips.card': CHAT_TIPS_CARD_SPECS.map((s) => s.key),
  'forumTab.menu': FORUM_TAB_MENU_SPECS.map((s) => s.key),
  'news.action': NEWS_ACTION_SPECS.map((s) => s.key),
  'premium.section': PREMIUM_SECTION_SPECS.map((s) => s.key),
  'profile.field': PROFILE_FIELD_SPECS.map((s) => s.key),
  'richMessageInput.topbar': RICH_MESSAGE_INPUT_TOPBAR_SPECS.map((s) => s.key)
};
