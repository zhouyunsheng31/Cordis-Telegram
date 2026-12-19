/*
 * Message protocol between the host main thread and the external plugin
 * Worker. The worker owns a QuickJS instance (see quickjsEngine.ts); all
 * privileged operations travel back as hostCall messages and are answered by
 * the host's Capability Broker (which re-checks permissions per call).
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {utf8ByteLength} from '../../sdk/external/json';
import type {ExternalErrorInfo, ExternalRuntimeLimits} from '../../sdk/external/types';
import {QuickJSEngine, type EngineInvokeResult} from './quickjsEngine';

export type WorkerHostCallMessage = {
  type: 'hostCall';
  requestId: number;
  method: string;
  paramsJson: string;
};

export type WorkerInitMessage = {
  type: 'init';
  pluginId: string;
  pluginVersion: string;
  apiVersion: string;
  source: string;
  limits: ExternalRuntimeLimits;
};

export type WorkerInvokeMessage = {
  type: 'invoke';
  callId: number;
  method: string;
  paramsJson: string;
  timeoutMs: number;
};

export type WorkerHostReplyMessage = {
  type: 'hostReply';
  requestId: number;
  responseJson: string;
};

export type WorkerDestroyMessage = {type: 'destroy'};

export type HostToWorkerMessage =
  | WorkerInitMessage
  | WorkerInvokeMessage
  | WorkerHostReplyMessage
  | WorkerDestroyMessage;

export type WorkerReadyMessage = {type: 'ready'};
export type WorkerInitErrorMessage = {type: 'initError'; error: ExternalErrorInfo};
export type WorkerReplyMessage = {type: 'reply'; callId: number; result: EngineInvokeResult};

export type WorkerToHostMessage =
  | WorkerHostCallMessage
  | WorkerReadyMessage
  | WorkerInitErrorMessage
  | WorkerReplyMessage;

export type WorkerPort = {
  postMessage(message: any): void;
  setOnMessage(handler: (message: HostToWorkerMessage) => void): void;
};

function errorEnvelope(code: string, message: string): string {
  return JSON.stringify({ok: false, error: {code, message}});
}

/**
 * Worker-side endpoint. Exported separately from worker.ts so tests can drive
 * the exact protocol through a fake main thread without a real Web Worker.
 */
export function createWorkerEndpoint(port: WorkerPort): {
  dispose(): void;
} {
  let engine: QuickJSEngine | undefined;
  let destroyed = false;
  let requestSeq = 0;
  let initPromise: Promise<void> | undefined;
  let invokeChain: Promise<void> = Promise.resolve();
  const pendingHostReplies = new Map<number, (responseJson: string) => void>();

  const handleInit = (msg: WorkerInitMessage) => {
    if(initPromise) return;
    const limits: ExternalRuntimeLimits = {
      ...msg.limits,
      commandTimeoutMs: msg.limits.invocationTimeoutMs,
      rendererTimeoutMs: msg.limits.invocationTimeoutMs,
      eventTimeoutMs: msg.limits.invocationTimeoutMs,
      maxSourceBytes: Number.MAX_SAFE_INTEGER,
      maxMessageChars: Number.MAX_SAFE_INTEGER,
      maxSelectionChars: Number.MAX_SAFE_INTEGER
    };
    const instance = new QuickJSEngine({
      pluginId: msg.pluginId,
      pluginVersion: msg.pluginVersion,
      apiVersion: msg.apiVersion,
      source: msg.source,
      limits,
      hostCall: (method: string, paramsJson: string) => {
        const paramsBytes = utf8ByteLength(paramsJson);
        if(paramsBytes > msg.limits.maxMessageBytes) {
          return Promise.resolve(errorEnvelope('E_MESSAGE_TOO_LARGE', `host call params exceed ${msg.limits.maxMessageBytes} bytes`));
        }
        return new Promise<string>((resolve) => {
          const requestId = ++requestSeq;
          pendingHostReplies.set(requestId, resolve);
          port.postMessage({type: 'hostCall', requestId, method, paramsJson} satisfies WorkerHostCallMessage);
        });
      }
    });
    engine = instance;
    initPromise = instance.start().then(
      () => {
        port.postMessage({type: 'ready'} satisfies WorkerReadyMessage);
      },
      (error) => {
        const info = error instanceof ExternalRuntimeError ?
          error.toInfo() :
          {code: 'E_PLUGIN_LOAD', message: error instanceof Error ? error.message : String(error)};
        port.postMessage({type: 'initError', error: info} satisfies WorkerInitErrorMessage);
        throw error;
      }
    );
    // Avoid unhandled rejection: errors were already reported as initError.
    initPromise.catch(() => {});
  };

  const handleInvoke = (msg: WorkerInvokeMessage) => {
    invokeChain = invokeChain.then(async () => {
      if(destroyed) {
        port.postMessage({
          type: 'reply',
          callId: msg.callId,
          result: {ok: false, error: {code: 'E_ENGINE_DESTROYED', message: 'worker destroyed'}}
        } satisfies WorkerReplyMessage);
        return;
      }
      if(!engine || !initPromise) {
        port.postMessage({
          type: 'reply',
          callId: msg.callId,
          result: {ok: false, error: {code: 'E_ENGINE_CRASHED', message: 'worker engine was not initialized'}}
        } satisfies WorkerReplyMessage);
        return;
      }
      try {
        await initPromise;
      } catch(error) {
        const info = error instanceof ExternalRuntimeError ?
          error.toInfo() :
          {code: 'E_PLUGIN_LOAD', message: error instanceof Error ? error.message : String(error)};
        port.postMessage({
          type: 'reply',
          callId: msg.callId,
          result: {ok: false, error: info}
        } satisfies WorkerReplyMessage);
        return;
      }
      const result = await engine.invoke(msg.method, msg.paramsJson, {timeoutMs: msg.timeoutMs});
      port.postMessage({type: 'reply', callId: msg.callId, result} satisfies WorkerReplyMessage);
    });
  };

  const handler = (msg: HostToWorkerMessage) => {
    if(!msg || typeof msg !== 'object') return;
    switch(msg.type) {
      case 'init':
        handleInit(msg);
        break;
      case 'invoke':
        handleInvoke(msg);
        break;
      case 'hostReply': {
        const resolve = pendingHostReplies.get(msg.requestId);
        if(resolve) {
          pendingHostReplies.delete(msg.requestId);
          resolve(typeof msg.responseJson === 'string' ? msg.responseJson : errorEnvelope('E_HOST_CALL', 'invalid host reply'));
        }
        break;
      }
      case 'destroy':
        destroyed = true;
        engine?.destroy({}, 'worker destroyed');
        for(const resolve of pendingHostReplies.values()) resolve(errorEnvelope('E_ENGINE_DESTROYED', 'worker destroyed'));
        pendingHostReplies.clear();
        break;
    }
  };

  port.setOnMessage(handler);

  return {
    dispose() {
      destroyed = true;
      engine?.destroy({}, 'disposed');
      pendingHostReplies.clear();
    }
  };
}
