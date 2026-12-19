/*
 * Service Definition: settings (`app.settings`).
 *
 * App settings view over `appStateManager`, kept separate from `app.state`
 * so settings consumers depend only on the settings surface.
 */

import type {MaybePromise} from './common';

export const APP_SETTINGS = 'app.settings' as const;

export interface SettingsService {
  /** Whole state snapshot (what `appStateManager.getState()` returns). */
  getAll(): MaybePromise<Record<string, any>>;
  /** Settings branch (`state.settings`), aliased to getAll for compatibility. */
  getSettings(): MaybePromise<Record<string, any>>;
  getState(): MaybePromise<Record<string, any>>;
  setByKey(key: string, value: any): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const settingsServiceDefinition = {
  token: APP_SETTINGS,
  pluginId: 'svc.settings',
  visibility: 'trusted' as const,
  inject: ['app.state', 'app.storage'] as string[],
  methods: ['getAll', 'getSettings', 'getState', 'setByKey', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.settings': SettingsService;
  }
}
