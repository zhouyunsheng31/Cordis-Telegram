/*
 * Service Definition: app state (`app.state`).
 *
 * Thin typed facade over `appStateManager`: reading and writing the account's
 * persisted state/settings tree.
 */

import type {MaybePromise} from './common';

export const APP_STATE = 'app.state' as const;

export interface StateService {
  getState(): MaybePromise<Record<string, any>>;
  setByKey(key: string, value: any, isWrittenElsewhere?: boolean): MaybePromise<any>;
  pushToState<T = any>(key: string, value: T, direct?: boolean, onlyLocal?: boolean): MaybePromise<any>;
  updateLocalState<T = any>(key: string, value: T): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const stateServiceDefinition = {
  token: APP_STATE,
  pluginId: 'svc.state',
  visibility: 'trusted' as const,
  inject: ['app.storage'] as string[],
  methods: ['getState', 'setByKey', 'pushToState', 'updateLocalState', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.state': StateService;
  }
}
