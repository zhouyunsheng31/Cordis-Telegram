/*
 * P5e (P5.5) built-in UI slot plugins: the last P5 UI gaps (RTMP stream info
 * actions, wallet screen header buttons, folder tabs, stories album menu and
 * pinned-message menu actions).
 *
 * Every plugin is external + declarative (`host` node) and falls back to the
 * original tweb UI when disabled/unloaded; `show:false` hides/removes it.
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
    tags: spec.tags ?? ['ui-area', 'p5e'],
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

/* ----------------------------- rtmp.action ----------------------------- */

export const RTMP_ACTION_SPECS: HostSpec[] = [
  {id: 'ui.rtmp.action.copyUrl', name: '推流信息-复制服务器地址', description: 'RTMP 推流信息中的服务器地址行（slot rtmp.action key copyUrl）。', slot: 'rtmp.action', key: 'copyUrl', component: 'rtmpAction', tags: ['rtmp', 'p5e']},
  {id: 'ui.rtmp.action.copyKey', name: '推流信息-复制/显示推流密钥', description: 'RTMP 推流信息中的推流密钥行（slot rtmp.action key copyKey）。', slot: 'rtmp.action', key: 'copyKey', component: 'rtmpAction', tags: ['rtmp', 'p5e']},
  {id: 'ui.rtmp.action.revoke', name: '推流信息-重置推流密钥', description: 'RTMP 推流信息中的重置推流密钥操作行（slot rtmp.action key revoke）。', slot: 'rtmp.action', key: 'revoke', component: 'rtmpAction', tags: ['rtmp', 'p5e']}
];

/* ------------------------ wallet.header.button ------------------------- */

export const WALLET_HEADER_BUTTON_SPECS: HostSpec[] = [
  {id: 'ui.wallet.header.close', name: '钱包头部-关闭按钮', description: '钱包主屏头部关闭按钮（slot wallet.header.button key close）。', slot: 'wallet.header.button', key: 'close', component: 'walletHeaderButton', tags: ['wallet', 'p5e']},
  {id: 'ui.wallet.header.back', name: '钱包头部-返回按钮', description: '钱包子屏头部返回按钮（slot wallet.header.button key back）。', slot: 'wallet.header.button', key: 'back', component: 'walletHeaderButton', tags: ['wallet', 'p5e']}
];

/* --------------------------- foldersTabs.tab --------------------------- */

export const FOLDERS_TAB_SPECS: HostSpec[] = [
  {id: 'ui.foldersTabs.tab.all', name: '文件夹标签-全部会话', description: '文件夹标签栏的“全部会话”标签内容（slot foldersTabs.tab key all）。', slot: 'foldersTabs.tab', key: 'all', component: 'foldersTab', tags: ['folders', 'p5e']},
  {id: 'ui.foldersTabs.tab.archive', name: '文件夹标签-归档', description: '文件夹标签栏的“归档”标签内容（slot foldersTabs.tab key archive）。', slot: 'foldersTabs.tab', key: 'archive', component: 'foldersTab', tags: ['folders', 'archive', 'p5e']}
];

/* -------------------------- stories.album.menu ------------------------- */

export const STORIES_ALBUM_MENU_SPECS: HostSpec[] = [
  {id: 'ui.stories.albumMenu.copyLink', name: '故事相册菜单-复制链接', description: '故事相册上下文菜单“复制链接”（slot stories.album.menu key copyLink）。', slot: 'stories.album.menu', key: 'copyLink', component: 'storiesAlbumMenuItem', tags: ['stories', 'albums', 'p5e']},
  {id: 'ui.stories.albumMenu.addStories', name: '故事相册菜单-添加故事', description: '故事相册上下文菜单“添加故事”（slot stories.album.menu key addStories）。', slot: 'stories.album.menu', key: 'addStories', component: 'storiesAlbumMenuItem', tags: ['stories', 'albums', 'p5e']},
  {id: 'ui.stories.albumMenu.rename', name: '故事相册菜单-重命名', description: '故事相册上下文菜单“重命名”（slot stories.album.menu key rename）。', slot: 'stories.album.menu', key: 'rename', component: 'storiesAlbumMenuItem', tags: ['stories', 'albums', 'p5e']},
  {id: 'ui.stories.albumMenu.reorder', name: '故事相册菜单-排序', description: '故事相册上下文菜单“排序”（slot stories.album.menu key reorder）。', slot: 'stories.album.menu', key: 'reorder', component: 'storiesAlbumMenuItem', tags: ['stories', 'albums', 'p5e']},
  {id: 'ui.stories.albumMenu.delete', name: '故事相册菜单-删除', description: '故事相册上下文菜单“删除”（slot stories.album.menu key delete）。', slot: 'stories.album.menu', key: 'delete', component: 'storiesAlbumMenuItem', tags: ['stories', 'albums', 'p5e']}
];

/* -------------------------- chat.pinned.action ------------------------- */

export const PINNED_ACTION_SPECS: HostSpec[] = [
  {id: 'ui.chat.pinnedAction.pinlist', name: '置顶消息栏菜单-置顶列表', description: '置顶消息栏菜单“置顶消息列表”（slot chat.pinned.action key pinlist）。', slot: 'chat.pinned.action', key: 'pinlist', component: 'chatPinnedAction', tags: ['chat', 'pinned', 'p5e']},
  {id: 'ui.chat.pinnedAction.unpin', name: '置顶消息栏菜单-取消置顶', description: '置顶消息栏菜单“取消置顶”（slot chat.pinned.action key unpin）。', slot: 'chat.pinned.action', key: 'unpin', component: 'chatPinnedAction', tags: ['chat', 'pinned', 'p5e']},
  {id: 'ui.chat.pinnedAction.hide', name: '置顶消息栏菜单-隐藏置顶', description: '置顶消息栏菜单“隐藏置顶消息”（slot chat.pinned.action key hide）。', slot: 'chat.pinned.action', key: 'hide', component: 'chatPinnedAction', tags: ['chat', 'pinned', 'p5e']}
];

export const P5E_UI_PLUGINS: BuiltinPlugin[] = [
  ...fromSpecs(RTMP_ACTION_SPECS),
  ...fromSpecs(WALLET_HEADER_BUTTON_SPECS),
  ...fromSpecs(FOLDERS_TAB_SPECS),
  ...fromSpecs(STORIES_ALBUM_MENU_SPECS),
  ...fromSpecs(PINNED_ACTION_SPECS)
];

export const P5E_UI_PLUGIN_IDS: string[] = P5E_UI_PLUGINS.map((plugin) => plugin.manifest.id);

export const P5E_SLOT_KEYS: Record<string, string[]> = {
  'rtmp.action': RTMP_ACTION_SPECS.map((s) => s.key),
  'wallet.header.button': WALLET_HEADER_BUTTON_SPECS.map((s) => s.key),
  'foldersTabs.tab': FOLDERS_TAB_SPECS.map((s) => s.key),
  'stories.album.menu': STORIES_ALBUM_MENU_SPECS.map((s) => s.key),
  'chat.pinned.action': PINNED_ACTION_SPECS.map((s) => s.key)
};
