/*
 * Intelligent UI M2 SSE client (fetch + ReadableStream, no EventSource).
 *
 * - GET adapter.sse (template with {id}) ?since=<revision>
 * - Authorization: Bearer cap (same-origin only, never in URL query)
 * - Accept: text/event-stream, Last-Event-ID: <revision> on reconnect
 * - Hand-written SSE parser: comments/keepalive, event/id/data/retry fields,
 *   multi-line data, arbitrary chunk boundaries, CRLF/LF.
 * - Cross-origin redirects are rejected without forwarding cap.
 * - Exponential reconnect backoff with jitter; abort on stop/dispose.
 */

import {buildAdapterSseUrl, type ParsedAdapter} from './m2Adapter';

export type SseEvent = {
  id?: string;
  event: string;
  data: string;
  retry?: number;
};

export class SseParser {
  private buffer = '';
  private eventName = 'message';
  private dataLines: string[] = [];
  private id: string | undefined;
  private retry: number | undefined;
  private started = false;

  feed(chunk: string): SseEvent[] {
    if(!chunk) return [];
    this.buffer += chunk;
    const events: SseEvent[] = [];
    let index: number;
    while((index = this.buffer.indexOf('\n')) !== -1) {
      let line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      if(line.endsWith('\r')) line = line.slice(0, -1);
      const flush = this.processLine(line);
      if(flush) events.push(flush);
    }
    return events;
  }

  flush(): SseEvent[] {
    const events: SseEvent[] = [];
    if(this.buffer.length > 0) {
      let line = this.buffer;
      this.buffer = '';
      if(line.endsWith('\r')) line = line.slice(0, -1);
      const flush = this.processLine(line);
      if(flush) events.push(flush);
    }
    // Do not dispatch an incomplete trailing event until a blank line arrives per SSE.
    return events;
  }

  private processLine(line: string): SseEvent | null {
    if(!this.started) {
      this.started = true;
      if(line.charCodeAt(0) === 0xFEFF) line = line.slice(1);
    }
    if(line === '') {
      if(this.dataLines.length === 0) {
        this.eventName = 'message';
        this.id = undefined;
        this.retry = undefined;
        return null;
      }
      const event: SseEvent = {
        ...(this.id !== undefined ? {id: this.id} : {}),
        event: this.eventName || 'message',
        data: this.dataLines.join('\n'),
        ...(this.retry !== undefined ? {retry: this.retry} : {})
      };
      this.eventName = 'message';
      this.dataLines = [];
      this.id = undefined;
      this.retry = undefined;
      return event;
    }
    if(line.startsWith(':')) return null;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if(value.startsWith(' ')) value = value.slice(1);
    if(field === 'event') this.eventName = value || 'message';
    else if(field === 'data') this.dataLines.push(value);
    else if(field === 'id') {
      if(!value.includes('\u0000')) this.id = value;
    } else if(field === 'retry') {
      if(/^\d+$/.test(value)) this.retry = Number(value);
    }
    return null;
  }
}

export type M2SseError = {
  code: string;
  message: string;
  status?: number;
  retryable: boolean;
};

export type M2SseOptions = {
  adapter: ParsedAdapter;
  uiId: string;
  getRevision: () => number;
  onEvent: (event: SseEvent, parsedData: any) => void;
  onDiagnostic: (message: string, detail?: any) => void;
  onUnauthorized?: (status: number, message: string) => void;
  onError?: (error: M2SseError) => void;
  onOpen?: () => void;
  fetchImpl?: typeof fetch;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  maxRedirects?: number;
};

function isAbortError(error: any): boolean {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR';
}

export class M2SseClient {
  private options: M2SseOptions;
  private stopped = false;
  private abortController: AbortController | null = null;
  private timer: any = null;
  private loopPromise: Promise<void> | null = null;
  private attempt = 0;

  constructor(options: M2SseOptions) {
    this.options = options;
  }

  start(): void {
    if(this.stopped || this.loopPromise) return;
    this.loopPromise = this.run().catch((error) => {
      if(!this.stopped) {
        this.options.onDiagnostic(`SSE 循环异常：${String(error?.message ?? error)}`);
      }
    });
  }

  stop(): void {
    if(this.stopped) return;
    this.stopped = true;
    if(this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if(this.abortController) {
      try { this.abortController.abort(); } catch {}
      this.abortController = null;
    }
  }

  private backoffMs(): number {
    const base = Math.max(50, this.options.reconnectBaseMs ?? 1000);
    const max = Math.max(base, this.options.reconnectMaxMs ?? 30000);
    const exp = Math.min(max, base * Math.pow(2, Math.min(6, this.attempt)));
    const jitter = 0.85 + Math.random() * 0.3;
    return Math.min(max, Math.round(exp * jitter));
  }

  private scheduleReconnect(reason: string): void {
    if(this.stopped) return;
    const delay = this.backoffMs();
    this.attempt = Math.min(6, this.attempt + 1);
    this.options.onDiagnostic(`SSE 将在 ${delay}ms 后重连（${reason}）`);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.loopPromise = null;
      this.start();
    }, delay);
  }

  private async fetchStream(adapter: ParsedAdapter, url: URL, signal: AbortSignal): Promise<
    {ok: true; response: Response} | {ok: false; error: M2SseError}
  > {
    const fetchImpl = this.options.fetchImpl ?? (globalThis as any).fetch;
    if(typeof fetchImpl !== 'function') return {ok: false, error: {code: 'network_error', message: 'fetch 不可用', retryable: true}};
    const maxRedirects = this.options.maxRedirects ?? 3;
    let current = new URL(url.toString());
    for(let redirects = 0; redirects <= maxRedirects; redirects++) {
      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
        'Last-Event-ID': String(Math.max(0, Number(this.options.getRevision()) || 0))
      };
      if(current.origin === adapter.baseOrigin) headers.Authorization = `Bearer ${adapter.cap}`;
      let response: Response;
      try {
        response = await fetchImpl(current.toString(), {
          method: 'GET',
          headers,
          credentials: 'omit',
          redirect: 'manual',
          signal
        });
      } catch (error: any) {
        if(this.stopped || isAbortError(error)) return {ok: false, error: {code: 'aborted', message: '已取消', retryable: false}};
        return {ok: false, error: {code: 'network_error', message: String(error?.message ?? error), retryable: true}};
      }
      if((response as any).type === 'opaqueredirect') {
        return {ok: false, error: {code: 'cross_origin_redirect', message: '跨源重定向被拒绝（未转发 cap）', retryable: false}};
      }
      if((response as any).redirected) {
        try {
          const finalUrl = new URL((response as any).url || current.toString());
          if(finalUrl.origin !== current.origin) {
            return {ok: false, error: {code: 'cross_origin_redirect', message: `重定向到跨源 ${finalUrl.origin} 被拒绝（未携带 cap）`, status: response.status, retryable: false}};
          }
        } catch {}
      }
      if([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if(!location) return {ok: false, error: {code: 'redirect_invalid', message: 'SSE 重定向缺少 Location', status: response.status, retryable: false}};
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          return {ok: false, error: {code: 'redirect_invalid', message: 'SSE 重定向 Location 非法', status: response.status, retryable: false}};
        }
        if(next.origin !== adapter.baseOrigin) {
          return {ok: false, error: {code: 'cross_origin_redirect', message: `SSE 跨源重定向到 ${next.origin} 被拒绝（未携带 cap）`, status: response.status, retryable: false}};
        }
        current = next;
        continue;
      }
      return {ok: true, response};
    }
    return {ok: false, error: {code: 'redirect_loop', message: 'SSE 重定向次数过多', retryable: false}};
  }

  private async run(): Promise<void> {
    while(!this.stopped) {
      const adapter = this.options.adapter;
      let url: URL;
      try {
        url = new URL(buildAdapterSseUrl(adapter, this.options.uiId, this.options.getRevision()));
      } catch (error: any) {
        this.options.onDiagnostic(`SSE URL 构造失败：${String(error?.message ?? error)}`);
        return;
      }
      const controller = new AbortController();
      this.abortController = controller;
      const fetched = await this.fetchStream(adapter, url, controller.signal);
      if(this.stopped) return;
      if('error' in fetched) {
        const error = fetched.error;
        if(error.code === 'aborted') return;
        this.options.onError?.(error);
        if(error.code === 'cross_origin_redirect' || error.code === 'redirect_invalid' || error.code === 'redirect_loop') {
          return;
        }
        this.abortController = null;
        this.scheduleReconnect(error.message);
        return;
      }
      const response = fetched.response;
      if(!response.ok) {
        let text = '';
        try { text = await response.text(); } catch {}
        if(response.status === 401) {
          this.options.onUnauthorized?.(401, text || 'unauthorized');
          this.abortController = null;
          return;
        }
        if(response.status === 403 || response.status === 404) {
          this.options.onError?.({code: 'http_error', message: `SSE HTTP ${response.status}`, status: response.status, retryable: false});
          this.abortController = null;
          return;
        }
        this.options.onError?.({code: 'http_error', message: `SSE HTTP ${response.status}`, status: response.status, retryable: response.status === 429 || response.status >= 500});
        this.abortController = null;
        this.scheduleReconnect(`HTTP ${response.status}`);
        return;
      }
      this.attempt = 0;
      this.options.onOpen?.();
      const parser = new SseParser();
      try {
        const body: any = (response as any).body;
        if(!body || typeof body.getReader !== 'function') {
          this.options.onDiagnostic('SSE 响应缺少可读流 body');
          this.abortController = null;
          this.scheduleReconnect('no-body');
          return;
        }
        const reader = body.getReader();
        const decoder = new TextDecoder();
        while(!this.stopped) {
          const {done, value} = await reader.read();
          if(done) break;
          if(!value) continue;
          const chunk = decoder.decode(value, {stream: true});
          for(const event of parser.feed(chunk)) this.dispatch(event);
        }
        if(this.stopped) return;
        try { reader.releaseLock(); } catch {}
        this.abortController = null;
        this.scheduleReconnect('stream-ended');
        return;
      } catch (error: any) {
        if(this.stopped || isAbortError(error)) return;
        this.abortController = null;
        this.options.onError?.({code: 'network_error', message: String(error?.message ?? error), retryable: true});
        this.scheduleReconnect(String(error?.message ?? error));
        return;
      }
    }
  }

  private dispatch(event: SseEvent): void {
    if(event.retry !== undefined) {
      // Server retry hint is accepted for documentation/diagnostics; reconnect
      // still uses the bounded exponential backoff (min 1000ms max 30s).
      this.options.onDiagnostic?.(`SSE retry hint: ${event.retry}ms`);
    }
    let parsedData: any = undefined;
    if(event.data && event.data.trim() !== '') {
      try {
        parsedData = JSON.parse(event.data);
      } catch (error: any) {
        this.options.onDiagnostic(`SSE 事件 ${event.event} data 不是合法 JSON：${String(error?.message ?? error)}`);
        return;
      }
    }
    try {
      this.options.onEvent(event, parsedData);
    } catch (error: any) {
      this.options.onDiagnostic(`SSE 事件处理异常：${String(error?.message ?? error)}`);
    }
  }
}
