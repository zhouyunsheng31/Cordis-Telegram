import type {EngineInvokeResult} from './quickjsEngine';

export type ExternalEngineInit = {
  pluginId: string;
  pluginVersion: string;
  apiVersion: string;
  source: string;
  /** Serialized limits; kept JSON-friendly for worker postMessage. */
  limits: {
    memoryLimitBytes: number;
    maxStackBytes: number;
    invocationTimeoutMs: number;
    initTimeoutMs: number;
    maxMessageBytes: number;
    workerKillGraceMs: number;
  };
};

export type ExternalEngineHostCall = (method: string, paramsJson: string) => Promise<string>;

export interface ExternalEngine {
  readonly transport: 'worker' | 'inline';
  start(): Promise<void>;
  invoke(method: string, paramsJson: string, options?: {timeoutMs?: number}): Promise<EngineInvokeResult>;
  destroy(reason?: string): void;
  isDestroyed(): boolean;
  isStarted(): boolean;
  getStats(): Record<string, any>;
}
