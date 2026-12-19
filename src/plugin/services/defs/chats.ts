/*
 * Service Definition: chats (`app.chats`).
 *
 * Chat/channel metadata and lifecycle subset of appChatsManager.
 */

import type {MaybePromise} from './common';

export const APP_CHATS = 'app.chats' as const;

export interface ChatsService {
  getChat(chatId: any): MaybePromise<any>;
  getChats(chatIds: any[]): MaybePromise<any>;
  getInputPeer(chatId: any): any;
  hasChat(chatId: any): boolean;
  isChannel(chatId: any): boolean;
  isMegagroup(chatId: any): boolean;
  isForum(chatId: any): boolean;
  isBroadcast(chatId: any): boolean;
  joinChannel(chatId: any): MaybePromise<any>;
  leaveChannel(chatId: any): MaybePromise<any>;
  editTitle(chatId: any, title: string): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const chatsServiceDefinition = {
  token: APP_CHATS,
  pluginId: 'svc.chats',
  visibility: 'trusted' as const,
  inject: ['app.users', 'app.storage'] as string[],
  methods: ['getChat', 'getChats', 'getInputPeer', 'hasChat', 'isChannel', 'isMegagroup', 'isForum', 'isBroadcast', 'joinChannel', 'leaveChannel', 'editTitle', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.chats': ChatsService;
  }
}
