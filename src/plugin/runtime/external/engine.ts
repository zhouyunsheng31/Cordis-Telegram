import {ExternalRuntimeError} from '../../sdk/external/errors';
import type {ExternalRuntimeLimits} from '../../sdk/external/types';
import type {ExternalEngine, ExternalEngineHostCall, ExternalEngineInit} from './engineTypes';
import {QuickJSEngine, type EngineInvokeResult} from './quickjsEngine';
import {WorkerExternalEngine} from './workerTransport';

class InlineExternalEngine implements ExternalEngine {
  readonly transport = 'inline' as const;
  private engine: QuickJSEngine | undefined;

  constructor(
    private readonly initPayload: ExternalEngineInit,
    private readonly hostCall: ExternalEngineHostCall
  ) {}

  async start(): Promise<void> {
    if(this.engine?.isStarted()) return;
    this.engine = new QuickJSEngine({
      pluginId: this.initPayload.pluginId,
      pluginVersion: this.initPayload.pluginVersion,
      apiVersion: this.initPayload.apiVersion,
      source: this.initPayload.source,
      limits: this.initPayload.limits as ExternalRuntimeLimits,
      hostCall: this.hostCall
    });
    await this.engine.start();
  }

  invoke(method: string, paramsJson: string, options?: {timeoutMs?: number}): Promise<EngineInvokeResult> {
    if(!this.engine) return Promise.resolve({ok: false, error: {code: 'E_ENGINE_DESTROYED', message: 'engine is not started'}});
    return this.engine.invoke(method, paramsJson, options);
  }

  destroy(reason = 'destroyed'): void {
    this.engine?.destroy({}, reason);
  }

  isDestroyed(): boolean {
    return !this.engine || this.engine.isDestroyed;
  }

  isStarted(): boolean {
    return !!this.engine && this.engine.isStarted();
  }

  getStats(): Record<string, any> {
    return this.engine?.getStats() ?? {transport: 'inline', destroyed: true, started: false};
  }
}

export type CreateExternalEngineOptions = {
  mode: 'auto' | 'worker' | 'inline';
  init: ExternalEngineInit;
  hostCall: ExternalEngineHostCall;
  workerFactory?: (url: URL) => Worker;
};

export function createExternalEngine(options: CreateExternalEngineOptions): ExternalEngine {
  const useWorker = options.mode === 'worker' ||
    (options.mode === 'auto' && (!!options.workerFactory || typeof Worker !== 'undefined'));
  if(useWorker) {
    return new WorkerExternalEngine({
      init: options.init,
      hostCall: options.hostCall,
      workerFactory: options.workerFactory
    });
  }
  return new InlineExternalEngine(options.init, options.hostCall);
}

export type {ExternalEngine, ExternalEngineHostCall, ExternalEngineInit} from './engineTypes';
export type {EngineInvokeResult} from './quickjsEngine';
export {ExternalRuntimeError};
