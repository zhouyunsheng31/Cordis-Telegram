/*
 * P5.5 integration helpers for the last UI slot gaps (RTMP stream actions,
 * wallet header buttons, folder tabs, stories album menu, pinned message
 * actions). Same fallback semantics as P5.4: default host returns the original
 * value/DOM, disabled/missing plugin falls back, `show:false` hides/removes.
 */
import {applyKeyedMenuSlots} from './p5dIntegrations';

export function applyStoriesAlbumMenuSlots<T extends Record<string, any>>(
  buttons: T[],
  context: Record<string, any> = {}
): T[] {
  return applyKeyedMenuSlots('stories.album.menu', buttons, context, 'storiesAlbumMenuItem');
}

export function applyPinnedMessageMenuSlots<T extends Record<string, any>>(
  buttons: T[],
  context: Record<string, any> = {}
): T[] {
  return applyKeyedMenuSlots('chat.pinned.action', buttons, context, 'chatPinnedAction');
}

export const P5E_INTEGRATION_HOSTS = {
  'rtmp.action': 'rtmpAction',
  'wallet.header.button': 'walletHeaderButton',
  'foldersTabs.tab': 'foldersTab',
  'stories.album.menu': 'storiesAlbumMenuItem',
  'chat.pinned.action': 'chatPinnedAction'
} as const;
