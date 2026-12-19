/*
 * Service Definition: users (`app.users`).
 *
 * User profile / contacts / username resolution subset of appUsersManager.
 */

import type {MaybePromise} from './common';

export const APP_USERS = 'app.users' as const;

export interface UsersService {
  getUser(userId: any): MaybePromise<any>;
  getUsers(userIds: any[]): MaybePromise<any>;
  getSelf(): MaybePromise<any>;
  resolveUsername(username: string): MaybePromise<any>;
  resolvePhone(phone: string): MaybePromise<any>;
  getUserStatus(userId: any): any;
  isBot(userId: any): boolean;
  addContact(user: any, ...args: any[]): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const usersServiceDefinition = {
  token: APP_USERS,
  pluginId: 'svc.users',
  visibility: 'trusted' as const,
  inject: ['app.network', 'app.storage'] as string[],
  methods: ['getUser', 'getUsers', 'getSelf', 'resolveUsername', 'resolvePhone', 'getUserStatus', 'isBot', 'addContact', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.users': UsersService;
  }
}
