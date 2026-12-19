/*
 * Service Definition: account/auth (`app.account`).
 *
 * Account identity from rootScope plus the appAccountManager auth surface.
 */

import type {MaybePromise} from './common';

export const APP_ACCOUNT = 'app.account' as const;

export interface AccountService {
  getMyId(): any;
  getPremium(): boolean;
  getAccountTTL(): MaybePromise<any>;
  setAccountTTL(ttl: any): MaybePromise<any>;
  getAuthorizations(): MaybePromise<any>;
  resetAuthorization(hash?: any): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const accountServiceDefinition = {
  token: APP_ACCOUNT,
  pluginId: 'svc.account',
  visibility: 'trusted' as const,
  inject: ['app.state', 'app.storage'] as string[],
  methods: ['getMyId', 'getPremium', 'getAccountTTL', 'setAccountTTL', 'getAuthorizations', 'resetAuthorization', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.account': AccountService;
  }
}
