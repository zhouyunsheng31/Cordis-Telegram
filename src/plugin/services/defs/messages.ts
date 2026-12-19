/*
 * Service Definition: messages (`app.messages`).
 *
 * Core message send/read/edit/delete subset of appMessagesManager. Providers
 * depend on network + storage services.
 */

import type {MaybePromise} from './common';

export const APP_MESSAGES = 'app.messages' as const;

export interface MessagesService {
  sendText(options: Record<string, any>): MaybePromise<any>;
  sendFile(options: Record<string, any>): MaybePromise<any>;
  getHistory(options: Record<string, any>): MaybePromise<any>;
  getMessageByPeer(peerId: any, mid: number, ...args: any[]): MaybePromise<any>;
  editMessage(options: Record<string, any>): MaybePromise<any>;
  deleteMessages(peerId: any, mids: number[], ...args: any[]): MaybePromise<any>;
  forwardMessages(options: Record<string, any>): MaybePromise<any>;
  readHistory(options: Record<string, any>): any;
  getManager(): any;
  isAvailable(): boolean;
}

export const messagesServiceDefinition = {
  token: APP_MESSAGES,
  pluginId: 'svc.messages',
  visibility: 'trusted' as const,
  inject: ['app.network', 'app.storage'] as string[],
  methods: ['sendText', 'sendFile', 'getHistory', 'getMessageByPeer', 'editMessage', 'deleteMessages', 'forwardMessages', 'readHistory', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.messages': MessagesService;
  }
}
