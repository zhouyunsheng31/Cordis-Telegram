/*
 * Service Definition: network (`app.network`).
 *
 * Connection status and raw apiManager/MTProto calls. All methods resolve the
 * underlying tweb singleton lazily, so the service is safe before login.
 */

import type {MaybePromise} from './common';

export const APP_NETWORK = 'app.network' as const;

export interface NetworkService {
  getConnectionStatus(): Record<string, any>;
  isOnline(): boolean;
  invokeApi(method: string, ...args: any[]): MaybePromise<any>;
  getTransportType(): string | undefined;
  getManager(): any;
  isAvailable(): boolean;
}

export const networkServiceDefinition = {
  token: APP_NETWORK,
  pluginId: 'svc.network',
  visibility: 'trusted' as const,
  inject: ['app.storage'] as string[],
  methods: ['getConnectionStatus', 'isOnline', 'invokeApi', 'getTransportType', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.network': NetworkService;
  }
}
