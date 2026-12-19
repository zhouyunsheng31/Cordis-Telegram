/*
 * Service Definition: contacts (`user.contacts`).
 *
 * P3a domain service over `appUsersManager`: identifier parsing
 * (@username / phone / t.me link), cached + deduplicated peer resolution,
 * contact search and a persisted recent-contacts list.
 */

import type {MaybePromise} from './common';

export const USER_CONTACTS = 'user.contacts' as const;

export interface ContactsService {
  parseQuery(raw: string): Record<string, any>;
  resolve(raw: string, options?: Record<string, any>): MaybePromise<any>;
  getContact(userId: any): MaybePromise<any>;
  searchContacts(query: string, options?: Record<string, any>): MaybePromise<Record<string, any>>;
  getRecent(limit?: number): any[];
  recordRecent(entry: Record<string, any>): boolean;
  clearRecent(): boolean;
  addContact(user: any): MaybePromise<any>;
  isContact(userId: any): boolean;
  getStats(): Record<string, any>;
  clearCache(): void;
  getManager(): any;
  isAvailable(): boolean;
}

export const contactsServiceDefinition = {
  token: USER_CONTACTS,
  pluginId: 'svc.contacts',
  visibility: 'trusted' as const,
  inject: ['app.users', 'app.storage'] as string[],
  methods: [
    'parseQuery', 'resolve', 'getContact', 'searchContacts', 'getRecent',
    'recordRecent', 'clearRecent', 'addContact', 'isContact', 'getStats',
    'clearCache', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'user.contacts': ContactsService;
  }
}
