/*
 * QuickJS sandbox engine for one external plugin instance.
 *
 * - Reuses the repo's QuickJS wasm build (`@telegram/widget-sandbox-quickjs`,
 *   the TelegramMessenger/quickjs fork wrapped by quickjs-emscripten-core).
 *   `src/lib/widgetSandbox` itself is a full HTML-widget DOM-shim sandbox and
 *   is not a generic module RPC runtime; we reuse the same engine underneath it.
 * - Executes only plugin SDK RPC: one captured host-call function bridged to the
 *   Capability Broker; no host globals, DOM, fetch, timers, module loader,
 *   `app.*`/`tg.*`, Cordis services or session/account objects are reachable.
 * - Enforces wall-clock deadlines with QuickJS' interrupt handler, a real Wasm
 *   memory maximum (the fork tracks malloc usable size as 0, so
 *   `setMemoryLimit` alone is not a total cap) + stack limit, and JSON message
 *   size limits. A timed-out / out-of-memory engine is destroyed; the host
 *   adapter can create a fresh QuickJS instance on the next invocation.
 * - Plugin handlers stay inside QuickJS; the host invokes them through
 *   `__twebDispatch`, which always resolves a JSON envelope.
 */

import {
  QuickJSWASMModule,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSRuntime
} from 'quickjs-emscripten-core';
import {QuickJSFFI} from '@telegram/widget-sandbox-quickjs/ffi';
import QuickJSModuleLoader from '@telegram/widget-sandbox-quickjs/emscripten-module';
import quickjsWasmUrl from '@telegram/widget-sandbox-quickjs/wasm?url';
import {ExternalRuntimeError} from '../../sdk/external/errors';
import {utf8ByteLength} from '../../sdk/external/json';
import type {ExternalErrorInfo, ExternalRuntimeLimits} from '../../sdk/external/types';
import {EXTERNAL_SDK_BOOTSTRAP_SOURCE} from './bootstrap';

const WASM_PAGE_BYTES = 65_536;
const WASM_BASE_PAGES = 256; // 16 MiB initial, matches the vendored QuickJS build's declared initial memory

let cachedWasmBinary: Promise<ArrayBuffer> | undefined;

function isNodeRuntime(): boolean {
  return typeof process !== 'undefined' && !!(process as any).versions?.node;
}

async function readNodeWasmBinary(url: string): Promise<ArrayBuffer> {
  // Hide the specifier from browser bundlers: this branch is never taken in a browser.
  const fsSpecifier = 'node:' + 'fs';
  const fs: any = await import(/* @vite-ignore */ fsSpecifier);
  const candidates: string[] = [];
  if(url.startsWith('file://')) {
    try {
      candidates.push(decodeURIComponent(new URL(url).pathname));
    } catch {}
  }
  if(url.startsWith('/@fs/')) candidates.push(url.slice(4));
  if(url.startsWith('/')) {
    candidates.push(url);
    candidates.push(`${process.cwd()}${url}`);
  } else {
    candidates.push(`${process.cwd()}/${url}`);
  }
  for(const candidate of candidates) {
    try {
      const buffer = await fs.promises.readFile(candidate);
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    } catch {}
  }
  throw new Error(`could not locate QuickJS wasm asset at ${url}`);
}

async function loadWasmBinary(url: string): Promise<ArrayBuffer> {
  if(!cachedWasmBinary) {
    cachedWasmBinary = readNodeWasmBinary(url).catch((error) => {
      cachedWasmBinary = undefined;
      throw error;
    });
  }
  return cachedWasmBinary;
}

let cachedWasmDataUrl: Promise<string> | undefined;

async function loadNodeWasmDataUrl(url: string): Promise<string> {
  if(!cachedWasmDataUrl) {
    cachedWasmDataUrl = loadWasmBinary(url).then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for(let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const btoaFn = (globalThis as any).btoa ?? ((input: string) => (globalThis as any).Buffer.from(input, 'binary').toString('base64'));
      return `data:application/wasm;base64,${btoaFn(binary)}`;
    }).catch((error) => {
      cachedWasmDataUrl = undefined;
      throw error;
    });
  }
  return cachedWasmDataUrl;
}

type LoadedModule = {
  QuickJS: QuickJSWASMModule;
  memory: WebAssembly.Memory;
};

async function loadQuickJSModule(memoryLimitBytes: number): Promise<LoadedModule> {
  const extraPages = Math.max(1, Math.ceil(Math.max(0, memoryLimitBytes) / WASM_PAGE_BYTES));
  let memory: WebAssembly.Memory;
  try {
    memory = new WebAssembly.Memory({initial: WASM_BASE_PAGES, maximum: WASM_BASE_PAGES + extraPages});
  } catch {
    memory = new WebAssembly.Memory({initial: WASM_BASE_PAGES, maximum: WASM_BASE_PAGES + extraPages, shared: false});
  }
  const hasDomRuntime = typeof window !== 'undefined' || typeof WorkerGlobalScope !== 'undefined';
  // Load the QuickJS FFI + Emscripten module through static imports instead of
  // `newQuickJSWASMModuleFromVariant` (which dynamically imports the same
  // modules). In the production worker build the dynamic chunk imported shared
  // classes back from the worker entry chunk; with the app's worker URL query
  // (`?plugins=all` via setWorkerProxy) that circular chunk graph made the
  // worker entry evaluate twice, creating two protocol endpoints in one
  // worker. Static imports keep the worker bundle acyclic and self-contained.
  const moduleLoaderArg: Record<string, any> = {wasmMemory: memory};
  moduleLoaderArg.monitorRunDependencies = () => {};
  const mockExtensions: Record<string, any> = {
    mock: true,
    removeRunDependency() {},
    receiveSourceMapJSON() {},
    WasmOffsetConverter: undefined,
    receiveWasmOffsetConverter() {}
  };
  moduleLoaderArg.quickjsEmscriptenInit = () => mockExtensions;
  if(hasDomRuntime) {
    // In a browser (and jsdom tests, which Vite resolves to the browser variant
    // of the QuickJS loader) the Emscripten module fetches its wasm from
    // `locateFile`; in jsdom/Node there is no server to fetch a relative URL
    // from, so embed the local file as a data URL.
    const wasmLocation = isNodeRuntime() ? await loadNodeWasmDataUrl(quickjsWasmUrl) : quickjsWasmUrl;
    moduleLoaderArg.locateFile = (fileName: string) => {
      if(fileName.endsWith('.wasm')) return wasmLocation;
      if(fileName.endsWith('.map')) return `${wasmLocation}.map`;
      return fileName;
    };
  } else {
    moduleLoaderArg.wasmBinary = await loadWasmBinary(quickjsWasmUrl);
  }
  const moduleLoader = QuickJSModuleLoader as any;
  const wasmModule = await moduleLoader(moduleLoaderArg);
  wasmModule.type = 'sync';
  const ffi = new (QuickJSFFI as any)(wasmModule);
  const QuickJS = new (QuickJSWASMModule as any)(wasmModule, ffi) as QuickJSWASMModule;
  return {QuickJS, memory};
}

export type ExternalEngineHostCall = (method: string, paramsJson: string) => Promise<string>;

export type QuickJSEngineOptions = {
  pluginId: string;
  pluginVersion: string;
  apiVersion: string;
  source: string;
  limits: ExternalRuntimeLimits;
  hostCall: ExternalEngineHostCall;
  now?: () => number;
};

export type EngineInvokeResult = {
  ok: boolean;
  value?: any;
  error?: ExternalErrorInfo;
};

type PendingHostCall = {
  id: number;
  method: string;
  paramsJson: string;
  deferred: QuickJSDeferredPromise;
  status: 'pending' | 'ready' | 'resolved';
  responseJson?: string;
};

function errorResult(code: string, message: string, details?: Record<string, any>): EngineInvokeResult {
  return {ok: false, error: {code, message, ...(details ? {details} : {})}};
}

export class QuickJSEngine {
  private readonly options: QuickJSEngineOptions;
  private readonly now: () => number;
  private QuickJS: QuickJSWASMModule | undefined;
  private runtime: QuickJSRuntime | undefined;
  private context: QuickJSContext | undefined;
  private dispatchHandle: QuickJSHandle | undefined;
  private memory: WebAssembly.Memory | undefined;
  private pendingHostCalls = new Map<number, PendingHostCall>();
  private waiters: Array<() => void> = [];
  private hostCallSeq = 0;
  private deadline: number | undefined;
  private started = false;
  private destroyed = false;
  private destroyReason = 'destroyed';
  private lastInvokeMs = 0;

  constructor(options: QuickJSEngineOptions) {
    this.options = options;
    this.now = options.now ?? (() => Date.now());
  }

  get kind(): 'quickjs' {
    return 'quickjs';
  }

  get transport(): 'inline' {
    return 'inline';
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  isStarted(): boolean {
    return this.started && !this.destroyed;
  }

  getStats() {
    return {
      transport: 'inline' as const,
      destroyed: this.destroyed,
      started: this.started,
      lastInvokeMs: this.lastInvokeMs,
      memoryBytes: this.memory?.buffer.byteLength ?? 0
    };
  }

  private deadlinePassed(): boolean {
    return this.deadline !== undefined && this.now() > this.deadline;
  }

  private shouldInterrupt(): boolean {
    if(this.destroyed) return true;
    return this.deadlinePassed();
  }

  private notifyWaiters(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for(const resolve of waiters) {
      try {
        resolve();
      } catch {}
    }
  }

  private waitForProgress(maxWaitMs: number): Promise<void> {
    const wait = Math.max(1, Math.min(6, maxWaitMs));
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if(done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, wait);
      this.waiters.push(finish);
    });
  }

  private describeQuickJSError(handle: QuickJSHandle, context?: QuickJSContext): {name: string; message: string; stack?: string} {
    const ctx = context ?? this.context;
    try {
      const dumped = ctx?.dump(handle);
      if(dumped && typeof dumped === 'object') {
        return {
          name: typeof dumped.name === 'string' ? dumped.name : 'Error',
          message: typeof dumped.message === 'string' ? dumped.message : JSON.stringify(dumped),
          stack: typeof dumped.stack === 'string' ? dumped.stack : undefined
        };
      }
      return {name: 'Error', message: String(dumped)};
    } catch {
      return {name: 'Error', message: 'unknown QuickJS error'};
    }
  }

  private evalCodeWithDeadline(code: string, filename: string, timeoutMs: number): void {
    const ctx = this.context!;
    this.deadline = this.now() + Math.max(1, timeoutMs);
    let result: any;
    try {
      result = ctx.evalCode(code, filename);
    } catch(error) {
      this.deadline = undefined;
      if(error instanceof ExternalRuntimeError) throw error;
      throw new ExternalRuntimeError('E_PLUGIN_LOAD', `failed to evaluate ${filename}: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.deadline = undefined;
    if(result.error) {
      const info = this.describeQuickJSError(result.error, ctx);
      try {
        result.error.dispose();
      } catch {}
      if(/out of memory/i.test(info.message)) {
        throw new ExternalRuntimeError('E_MEMORY_LIMIT', `plugin ${filename} exceeded memory limit`, {filename});
      }
      if(/interrupted/i.test(info.message)) {
        throw new ExternalRuntimeError('E_TIMEOUT', `plugin ${filename} timed out after ${timeoutMs}ms`, {filename});
      }
      throw new ExternalRuntimeError('E_PLUGIN_LOAD', `${info.name}: ${info.message} (${filename})`, {filename});
    }
    try {
      result.value?.dispose?.();
    } catch {}
  }

  async start(): Promise<void> {
    if(this.started && !this.destroyed) return;
    if(this.destroyed) throw new ExternalRuntimeError('E_ENGINE_DESTROYED', 'engine has been destroyed');
    this.started = true;
    const limits = this.options.limits;
    try {
      const {QuickJS, memory} = await loadQuickJSModule(limits.memoryLimitBytes);
      if(this.destroyed) {
        // Do not leak a half-created runtime if the adapter was disposed while loading wasm.
        throw new ExternalRuntimeError('E_ENGINE_DESTROYED', this.destroyReason);
      }
      this.QuickJS = QuickJS;
      this.memory = memory;
      this.runtime = QuickJS.newRuntime();
      this.runtime.setMemoryLimit(Math.max(256 * 1024, limits.memoryLimitBytes));
      this.runtime.setMaxStackSize(Math.max(64 * 1024, limits.maxStackBytes || 256 * 1024));
      this.runtime.setInterruptHandler(() => this.shouldInterrupt());
      this.context = this.runtime.newContext();

      const ctx = this.context;
      const hostFn = ctx.newFunction('__twebHostCall', (methodHandle: QuickJSHandle, paramsHandle: QuickJSHandle) => {
        return this.handleHostCall(methodHandle, paramsHandle);
      });
      ctx.setProp(ctx.global, '__twebHostCall', hostFn);
      hostFn.dispose();

      const meta = JSON.stringify({
        id: this.options.pluginId,
        version: this.options.pluginVersion,
        apiVersion: this.options.apiVersion
      });
      this.evalCodeWithDeadline(`globalThis.__twebMeta = ${meta};`, 'tweb-meta.js', limits.initTimeoutMs);
      this.evalCodeWithDeadline(EXTERNAL_SDK_BOOTSTRAP_SOURCE, 'tweb-external-sdk-v0.js', limits.initTimeoutMs);

      const dispatch = ctx.getProp(ctx.global, '__twebDispatch');
      if(ctx.typeof(dispatch) !== 'function') {
        dispatch.dispose();
        throw new ExternalRuntimeError('E_PLUGIN_LOAD', 'external SDK bootstrap failed to install dispatcher');
      }
      this.dispatchHandle = dispatch;
      // The host holds the dispatcher handle; remove the global so plugin code
      // cannot reach even its own dispatcher entry directly.
      this.evalCodeWithDeadline(`try { delete globalThis.__twebDispatch; } catch (e) {}`, 'tweb-cleanup.js', limits.initTimeoutMs);

      const wrappedSource = `(function(tweb) {\n'use strict';\n${this.options.source}\n})(globalThis.tweb);\n`;
      this.evalCodeWithDeadline(wrappedSource, 'plugin.js', limits.initTimeoutMs);

      // Top-level host calls are not part of the SDK contract; drop any deferred
      // promises created while evaluating plugin code so they cannot leak.
      this.discardPendingHostCalls();
    } catch(error) {
      const info = error instanceof ExternalRuntimeError ? error : new ExternalRuntimeError(
        'E_PLUGIN_LOAD',
        error instanceof Error ? error.message : String(error)
      );
      const oom = info.code === 'E_MEMORY_LIMIT';
      this.destroy({skipRuntimeDispose: oom});
      if(error instanceof ExternalRuntimeError) throw error;
      throw new ExternalRuntimeError(info.code, info.message, info.details);
    }
  }

  private discardPendingHostCalls(): void {
    for(const record of this.pendingHostCalls.values()) {
      try {
        record.deferred.dispose();
      } catch {}
    }
    this.pendingHostCalls.clear();
  }

  private settleHostCall(id: number, responseJson: string): void {
    const record = this.pendingHostCalls.get(id);
    if(!record || record.status !== 'pending') return;
    if(typeof responseJson !== 'string') {
      responseJson = JSON.stringify({ok: false, error: {code: 'E_HOST_CALL', message: 'invalid host response'}});
    }
    if(utf8ByteLength(responseJson) > this.options.limits.maxMessageBytes) {
      responseJson = JSON.stringify({
        ok: false,
        error: {
          code: 'E_MESSAGE_TOO_LARGE',
          message: `host call result exceeds ${this.options.limits.maxMessageBytes} bytes`
        }
      });
    }
    record.responseJson = responseJson;
    record.status = 'ready';
    this.notifyWaiters();
  }

  private handleHostCall(methodHandle: QuickJSHandle, paramsHandle: QuickJSHandle): QuickJSHandle {
    const ctx = this.context!;
    const method = ctx.getString(methodHandle);
    const paramsJson = ctx.getString(paramsHandle);
    const deferred = ctx.newPromise();
    const id = ++this.hostCallSeq;
    const record: PendingHostCall = {
      id,
      method,
      paramsJson,
      deferred,
      status: 'pending'
    };
    this.pendingHostCalls.set(id, record);

    const paramBytes = utf8ByteLength(paramsJson);
    if(paramBytes > this.options.limits.maxMessageBytes) {
      record.responseJson = JSON.stringify({
        ok: false,
        error: {
          code: 'E_MESSAGE_TOO_LARGE',
          message: `host call params exceed ${this.options.limits.maxMessageBytes} bytes`,
          details: {bytes: paramBytes, maxMessageBytes: this.options.limits.maxMessageBytes}
        }
      });
      record.status = 'ready';
      this.notifyWaiters();
    } else {
      Promise.resolve()
        .then(() => this.options.hostCall(method, paramsJson))
        .then(
          (response) => this.settleHostCall(id, response),
          (error) => this.settleHostCall(id, JSON.stringify({
            ok: false,
            error: {
              code: error instanceof ExternalRuntimeError ? error.code : 'E_HOST_CALL',
              message: error instanceof Error ? error.message : String(error)
            }
          }))
        );
    }
    return deferred.handle;
  }

  private flushReadyHostCalls(): boolean {
    const ctx = this.context;
    if(!ctx) return false;
    let progressed = false;
    for(const [id, record] of [...this.pendingHostCalls.entries()]) {
      if(record.status !== 'ready') continue;
      this.pendingHostCalls.delete(id);
      record.status = 'resolved';
      try {
        const str = ctx.newString(record.responseJson ?? '{"ok":false,"error":{"code":"E_HOST_CALL","message":"empty response"}}');
        record.deferred.resolve(str);
        str.dispose();
      } catch {
        try {
          record.deferred.dispose();
        } catch {}
        continue;
      }
      try {
        record.deferred.dispose();
      } catch {}
      progressed = true;
    }
    return progressed;
  }

  private mapInvokeError(name: string, message: string, timeoutMs: number): EngineInvokeResult {
    if(/out of memory/i.test(message)) {
      return errorResult('E_MEMORY_LIMIT', `plugin exceeded memory limit (${this.options.limits.memoryLimitBytes} bytes): ${message}`);
    }
    if(this.destroyed) {
      return errorResult(this.destroyReason === 'cancelled' ? 'E_CANCELLED' : 'E_ENGINE_DESTROYED', `engine ${this.destroyReason}: ${message}`);
    }
    if(/interrupted/i.test(message)) {
      return errorResult('E_TIMEOUT', `invocation timed out after ${timeoutMs}ms`);
    }
    return errorResult('E_PLUGIN_ERROR', `${name}: ${message}`);
  }

  async invoke(method: string, paramsJson: string, options: {timeoutMs?: number} = {}): Promise<EngineInvokeResult> {
    if(!this.started || this.destroyed || !this.runtime || !this.context || !this.dispatchHandle) {
      return errorResult('E_ENGINE_DESTROYED', `engine is not available (${this.destroyReason})`);
    }
    if(typeof method !== 'string' || !method) return errorResult('E_INVALID_PARAM', 'invoke method must be a string');
    if(typeof paramsJson !== 'string') return errorResult('E_INVALID_PARAM', 'invoke params must be JSON text');
    const paramsBytes = utf8ByteLength(paramsJson);
    if(paramsBytes > this.options.limits.maxMessageBytes) {
      return errorResult('E_MESSAGE_TOO_LARGE', `invoke params exceed ${this.options.limits.maxMessageBytes} bytes`, {
        bytes: paramsBytes,
        maxMessageBytes: this.options.limits.maxMessageBytes
      });
    }

    const timeoutMs = Math.max(1, options.timeoutMs ?? this.options.limits.invocationTimeoutMs);
    const ctx = this.context;
    const startedAt = this.now();
    let promiseHandle: QuickJSHandle | undefined;
    let outcome: EngineInvokeResult | undefined;
    let destroyOpts: {skipRuntimeDispose?: boolean} | null = null;

    this.deadline = startedAt + timeoutMs;
    try {
      const methodHandle = ctx.newString(method);
      const paramsHandle = ctx.newString(paramsJson);
      let callResult: any;
      try {
        callResult = ctx.callFunction(this.dispatchHandle, ctx.undefined, methodHandle, paramsHandle);
      } finally {
        methodHandle.dispose();
        paramsHandle.dispose();
      }
      if(callResult.error) {
        const info = this.describeQuickJSError(callResult.error, ctx);
        try {
          callResult.error.dispose();
        } catch {}
        outcome = this.mapInvokeError(info.name, info.message, timeoutMs);
        destroyOpts = {skipRuntimeDispose: /out of memory/i.test(info.message)};
      } else {
        promiseHandle = callResult.value;
        while(true) {
          const hosted = this.flushReadyHostCalls();
          const jobs: any = this.runtime.executePendingJobs();
          if(jobs.error) {
            const info = this.describeQuickJSError(jobs.error, ctx);
            try {
              jobs.error.dispose();
            } catch {}
            outcome = this.mapInvokeError(info.name, info.message, timeoutMs);
            destroyOpts = {skipRuntimeDispose: /out of memory/i.test(info.message)};
            break;
          }

          const state = ctx.getPromiseState(promiseHandle);
          if(state.type === 'fulfilled') {
            const rawHandle = state.value;
            let rawText: string;
            try {
              rawText = ctx.getString(rawHandle);
            } finally {
              rawHandle.dispose();
            }
            if(utf8ByteLength(rawText) > this.options.limits.maxMessageBytes) {
              outcome = errorResult('E_MESSAGE_TOO_LARGE', `plugin result exceeds ${this.options.limits.maxMessageBytes} bytes`, {
                maxMessageBytes: this.options.limits.maxMessageBytes
              });
            } else {
              try {
                const envelope = JSON.parse(rawText);
                if(envelope && envelope.ok === true) {
                  outcome = {ok: true, value: envelope.value === undefined ? null : envelope.value};
                } else if(envelope && envelope.ok === false) {
                  const error = envelope.error && typeof envelope.error === 'object' ? envelope.error : {};
                  outcome = {
                    ok: false,
                    error: {
                      code: typeof error.code === 'string' && error.code ? error.code : 'E_PLUGIN_ERROR',
                      message: typeof error.message === 'string' ? error.message : 'plugin error',
                      ...(typeof error.name === 'string' ? {name: error.name} : {}),
                      ...(error.details && typeof error.details === 'object' ? {details: error.details} : {})
                    }
                  };
                } else {
                  outcome = errorResult('E_PLUGIN_ERROR', 'plugin returned an invalid envelope');
                }
              } catch {
                outcome = errorResult('E_PLUGIN_ERROR', 'plugin returned invalid JSON envelope');
              }
            }
            break;
          }
          if(state.type === 'rejected') {
            const info = this.describeQuickJSError(state.error, ctx);
            try {
              state.error.dispose();
            } catch {}
            outcome = this.mapInvokeError(info.name, info.message, timeoutMs);
            destroyOpts = {skipRuntimeDispose: /out of memory/i.test(info.message)};
            break;
          }

          if(this.destroyed) {
            outcome = errorResult(this.destroyReason === 'cancelled' ? 'E_CANCELLED' : 'E_ENGINE_DESTROYED', `engine ${this.destroyReason}`);
            break;
          }
          if(this.deadlinePassed()) {
            outcome = errorResult('E_TIMEOUT', `invocation timed out after ${timeoutMs}ms`);
            destroyOpts = {};
            break;
          }
          if(!hosted && (!jobs.value || jobs.value <= 0)) {
            const remaining = this.deadline !== undefined ? this.deadline - this.now() : 1;
            await this.waitForProgress(remaining);
          }
        }
      }
    } catch(error) {
      outcome = error instanceof ExternalRuntimeError ?
        errorResult(error.code, error.message, error.details) :
        errorResult('E_ENGINE_CRASHED', error instanceof Error ? error.message : String(error));
      destroyOpts = {};
    } finally {
      if(promiseHandle) {
        try {
          promiseHandle.dispose();
        } catch {}
      }
      this.deadline = undefined;
      this.lastInvokeMs = this.now() - startedAt;
    }

    if(destroyOpts) this.destroy(destroyOpts);
    return outcome ?? errorResult('E_ENGINE_CRASHED', 'invocation ended without a result');
  }

  destroy(options: {skipRuntimeDispose?: boolean} = {}, reason = 'destroyed'): void {
    if(this.destroyed && this.runtime === undefined && this.context === undefined) return;
    if(!this.destroyed) this.destroyReason = reason;
    this.destroyed = true;
    this.deadline = undefined;
    this.notifyWaiters();
    for(const record of this.pendingHostCalls.values()) {
      try {
        record.deferred.dispose();
      } catch {}
    }
    this.pendingHostCalls.clear();
    try {
      this.dispatchHandle?.dispose();
    } catch {}
    this.dispatchHandle = undefined;
    try {
      this.context?.dispose();
    } catch {}
    this.context = undefined;
    if(!options.skipRuntimeDispose) {
      try {
        this.runtime?.dispose();
      } catch {}
    }
    this.runtime = undefined;
    this.started = false;
  }
}
