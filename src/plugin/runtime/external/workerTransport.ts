/*
 * Host-side handle for a Worker running the QuickJS plugin sandbox.
 *
 * The worker keeps plugin execution off the host main thread and lets the host
 * hard-terminate a wedged instance. Each invoke has a main-thread hard-kill
 * timer slightly above the QuickJS deadline; if the worker does not answer,
 * `worker.terminate()` kills it and the host adapter falls back / restarts a
 * fresh worker on the next invocation.
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {utf8ByteLength} from '../../sdk/external/json';
import type {ExternalErrorInfo} from '../../sdk/external/types';
import type {ExternalEngine, ExternalEngineHostCall, ExternalEngineInit} from './engineTypes';
import type {EngineInvokeResult} from './quickjsEngine';
import type {
  HostToWorkerMessage,
  WorkerHostCallMessage,
  WorkerHostReplyMessage,
  WorkerInitErrorMessage,
  WorkerReadyMessage,
  WorkerReplyMessage
} from './workerProtocol';

export type WorkerExternalEngineOptions = {
  init: ExternalEngineInit;
  hostCall: ExternalEngineHostCall;
  workerFactory?: (url: URL) => Worker;
};

function errorResult(code: string, message: string, details?: Record<string, any>): EngineInvokeResult {
  return {ok: false, error: {code, message, ...(details ? {details} : {})}};
}

export class WorkerExternalEngine implements ExternalEngine {
  readonly transport = 'worker' as const;
  private worker: Worker | undefined;
  private started = false;
  private destroyed = false;
  private startPromise: Promise<void> | undefined;
  private resolveStart: (() => void) | undefined;
  private rejectStart: ((error: Error) => void) | undefined;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private invokeSeq = 0;
  private readonly pendingInvokes = new Map<number, {
    resolve: (result: EngineInvokeResult) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private startedAt = 0;

  constructor(private readonly options: WorkerExternalEngineOptions) {}

  private post(message: HostToWorkerMessage): void {
    if(!this.worker) return;
    try {
      this.worker.postMessage(message);
    } catch {}
  }

  private terminate(reason: string): void {
    if(this.destroyed) return;
    this.destroyed = true;
    this.started = false;
    if(this.startTimer) {
      clearTimeout(this.startTimer);
      this.startTimer = undefined;
    }
    this.rejectStart?.(new ExternalRuntimeError('E_ENGINE_DESTROYED', `worker terminated: ${reason}`));
    this.resolveStart = undefined;
    this.rejectStart = undefined;
    for(const [callId, pending] of [...this.pendingInvokes.entries()]) {
      clearTimeout(pending.timer);
      this.pendingInvokes.delete(callId);
      pending.resolve(errorResult('E_ENGINE_DESTROYED', `worker terminated: ${reason}`));
    }
    try {
      this.worker?.terminate();
    } catch {}
    this.worker = undefined;
  }

  private createWorker(): Worker {
    // Keep the literal `new Worker(new URL(...))` expression so Vite bundles
    // worker.ts as a real worker chunk (separating the URL into a variable makes
    // Vite treat the TS file as a static asset/data URL in production builds).
    const worker = this.options.workerFactory
      ? this.options.workerFactory(new URL('./worker.ts', import.meta.url))
      : new Worker(new URL('./worker.ts', import.meta.url), {type: 'module'});
    worker.onmessage = (event: MessageEvent) => this.onMessage(event.data);
    worker.onerror = (event: ErrorEvent) => {
      const message = event?.message || 'worker error';
      for(const [callId, pending] of [...this.pendingInvokes.entries()]) {
        clearTimeout(pending.timer);
        this.pendingInvokes.delete(callId);
        pending.resolve(errorResult('E_ENGINE_CRASHED', message));
      }
      this.rejectStart?.(new ExternalRuntimeError('E_ENGINE_CRASHED', message));
      this.terminate('error');
    };
    return worker;
  }

  private onMessage(raw: any): void {
    if(!raw || typeof raw !== 'object') return;
    switch(raw.type) {
      case 'ready': {
        const message = raw as WorkerReadyMessage;
        if(this.startTimer) {
          clearTimeout(this.startTimer);
          this.startTimer = undefined;
        }
        const resolve = this.resolveStart;
        this.resolveStart = undefined;
        this.rejectStart = undefined;
        resolve?.();
        break;
      }
      case 'initError': {
        const message = raw as WorkerInitErrorMessage;
        const error = message.error ?? {code: 'E_PLUGIN_LOAD', message: 'worker init failed'};
        if(this.startTimer) {
          clearTimeout(this.startTimer);
          this.startTimer = undefined;
        }
        this.rejectStart?.(new ExternalRuntimeError(error.code ?? 'E_PLUGIN_LOAD', error.message ?? 'worker init failed', error.details));
        this.resolveStart = undefined;
        this.rejectStart = undefined;
        break;
      }
      case 'hostCall': {
        const message = raw as WorkerHostCallMessage;
        const paramsJson = typeof message.paramsJson === 'string' ? message.paramsJson : '';
        const reply = (responseJson: string) => {
          const replyMessage: WorkerHostReplyMessage = {
            type: 'hostReply',
            requestId: message.requestId,
            responseJson
          };
          this.post(replyMessage);
        };
        if(utf8ByteLength(paramsJson) > this.options.init.limits.maxMessageBytes) {
          reply(JSON.stringify({ok: false, error: {code: 'E_MESSAGE_TOO_LARGE', message: 'host call params too large'}}));
          return;
        }
        Promise.resolve()
          .then(() => this.options.hostCall(String(message.method ?? ''), paramsJson))
          .then(
            (response) => reply(typeof response === 'string' ? response : JSON.stringify({ok: false, error: {code: 'E_HOST_CALL', message: 'invalid host response'}})),
            (error) => reply(JSON.stringify({
              ok: false,
              error: {
                code: error instanceof ExternalRuntimeError ? error.code : 'E_HOST_CALL',
                message: error instanceof Error ? error.message : String(error)
              }
            }))
          );
        break;
      }
      case 'reply': {
        const message = raw as WorkerReplyMessage;
        const pending = this.pendingInvokes.get(message.callId);
        if(!pending) return;
        clearTimeout(pending.timer);
        this.pendingInvokes.delete(message.callId);
        const result = this.normalizeResult(message.result);
        pending.resolve(result);
        break;
      }
    }
  }

  private normalizeResult(result: any): EngineInvokeResult {
    if(result && typeof result === 'object' && result.ok === true) {
      return {ok: true, value: result.value === undefined ? null : result.value};
    }
    if(result && typeof result === 'object' && result.ok === false) {
      const error: ExternalErrorInfo = result.error && typeof result.error === 'object' ? {
        code: typeof result.error.code === 'string' ? result.error.code : 'E_PLUGIN_ERROR',
        message: typeof result.error.message === 'string' ? result.error.message : 'plugin error',
        ...(typeof result.error.name === 'string' ? {name: result.error.name} : {})
      } : {code: 'E_PLUGIN_ERROR', message: 'invalid worker error'};
      return {ok: false, error};
    }
    return errorResult('E_ENGINE_CRASHED', 'worker returned an invalid reply');
  }

  async start(): Promise<void> {
    if(this.started && !this.destroyed) return;
    if(this.destroyed) throw new ExternalRuntimeError('E_ENGINE_DESTROYED', 'worker engine already destroyed');
    if(this.startPromise) return this.startPromise;
    this.startedAt = Date.now();
    this.worker = this.createWorker();
    this.startPromise = new Promise<void>((resolve, reject) => {
      this.resolveStart = resolve;
      this.rejectStart = reject;
    });
    const hardTimeout = Math.max(500, this.options.init.limits.initTimeoutMs + 1000);
    this.startTimer = setTimeout(() => {
      if(this.resolveStart) {
        this.rejectStart?.(new ExternalRuntimeError('E_TIMEOUT', `worker init timed out after ${hardTimeout}ms`));
        this.resolveStart = undefined;
        this.rejectStart = undefined;
        this.terminate('init timeout');
      }
    }, hardTimeout);
    this.post({
      type: 'init',
      pluginId: this.options.init.pluginId,
      pluginVersion: this.options.init.pluginVersion,
      apiVersion: this.options.init.apiVersion,
      source: this.options.init.source,
      limits: this.options.init.limits as any
    });
    try {
      await this.startPromise;
      this.started = true;
    } catch(error) {
      this.destroy('init failed');
      throw error;
    } finally {
      this.startPromise = undefined;
    }
  }

  invoke(method: string, paramsJson: string, options: {timeoutMs?: number} = {}): Promise<EngineInvokeResult> {
    if(this.destroyed || !this.worker || !this.started) {
      return Promise.resolve(errorResult('E_ENGINE_DESTROYED', 'worker engine is not available'));
    }
    if(typeof method !== 'string' || !method) return Promise.resolve(errorResult('E_INVALID_PARAM', 'invoke method must be a string'));
    if(typeof paramsJson !== 'string') return Promise.resolve(errorResult('E_INVALID_PARAM', 'invoke params must be JSON text'));
    const paramsBytes = utf8ByteLength(paramsJson);
    if(paramsBytes > this.options.init.limits.maxMessageBytes) {
      return Promise.resolve(errorResult('E_MESSAGE_TOO_LARGE', `invoke params exceed ${this.options.init.limits.maxMessageBytes} bytes`, {
        bytes: paramsBytes,
        maxMessageBytes: this.options.init.limits.maxMessageBytes
      }));
    }

    const timeoutMs = Math.max(1, options.timeoutMs ?? this.options.init.limits.invocationTimeoutMs);
    const callId = ++this.invokeSeq;
    return new Promise<EngineInvokeResult>((resolve) => {
      const timer = setTimeout(() => {
        const pending = this.pendingInvokes.get(callId);
        if(!pending) return;
        this.pendingInvokes.delete(callId);
        pending.resolve(errorResult('E_TIMEOUT', `worker invocation timed out after ${timeoutMs}ms`));
        this.terminate('invoke timeout');
      }, timeoutMs + Math.max(0, this.options.init.limits.workerKillGraceMs));
      this.pendingInvokes.set(callId, {resolve, timer});
      this.post({type: 'invoke', callId, method, paramsJson, timeoutMs});
    });
  }

  destroy(reason = 'destroyed'): void {
    if(this.destroyed && !this.worker) return;
    this.terminate(reason);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isStarted(): boolean {
    return this.started && !this.destroyed;
  }

  getStats(): Record<string, any> {
    return {
      transport: 'worker',
      destroyed: this.destroyed,
      started: this.started,
      startedAt: this.startedAt,
      pendingInvokes: this.pendingInvokes.size
    };
  }
}
