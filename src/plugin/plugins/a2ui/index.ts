/*
 * A2UI interactive card renderer plugin.
 *
 * Recognizes ```a2ui fenced blocks or JSON messages shaped like
 * `{"a2ui": {"version": "v1.0", "messages": [...]}}` and renders them as an
 * interactive surface (see catalog.ts for the supported subset). Button
 * actions are emitted on the Cordis event bus as `tweb/a2ui-action`, and —
 * when a render context with actions is available — sent back to the chat via
 * `actions.sendText`.
 */

import type {Context} from 'cordis';
import type {A2UIActionPayload} from '../../events';
import type {BuiltinPlugin, MessageRenderContext, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';
import {BASIC_CATALOG, CATALOG_ID, PROTOCOL_VERSION} from './catalog';
import {parseA2UIPayload, type ParsedA2UI} from './protocol';
import {A2UISurface} from './surface';

export type A2UISurfaceSummary = {
  surfaceId: string;
  catalogId: string | null;
  messageId?: string;
  dataModel: any;
  components: number;
};

export function formatA2UIActionMessage(payload: A2UIActionPayload): string {
  let context = '';
  try {
    context = JSON.stringify(payload.context ?? {});
  } catch {
    context = '{}';
  }
  return `[A2UI:${payload.surfaceId}] ${payload.name} ${context}`;
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="a2ui"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-surface { width: 100%; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome { display: flex; align-items: center; gap: 7px; min-width: 0; padding: 0 4px; color: #707579; font-size: 11px; line-height: 1; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-mark { color: #3390ec; font-weight: 700; letter-spacing: .03em; font-size: 10.5px; flex: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome__id { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(127,127,127,.14); color: inherit; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome__live { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; flex: none; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9.5px; color: #707579; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome__live i { width: 5px; height: 5px; border-radius: 50%; background: #4dcd5e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-root { min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-col { display: flex; flex-direction: column; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row { display: flex; align-items: center; flex-wrap: wrap; min-width: 0; row-gap: 6px; gap: 6px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--start { justify-content: flex-start; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--center { justify-content: center; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--between { justify-content: space-between; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--end { justify-content: flex-end; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-card { min-width: 0; padding: 12px; border-radius: 12px; background: rgba(127,127,127,.1); color: inherit; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-card--soft { background: rgba(127,127,127,.06); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-heading { margin: 0; color: inherit; font-weight: 650; line-height: 1.28; overflow-wrap: anywhere; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] h1.a2ui-heading { font-size: 20px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] h2.a2ui-heading { font-size: 17px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] h3.a2ui-heading { font-size: 15px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text { color: inherit; font-size: 13.5px; line-height: 1.5; overflow-wrap: anywhere; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--caption { font-size: 12px; line-height: 1.45; opacity: .78; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--bold { font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 1.6; white-space: pre-wrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--muted { opacity: .78; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--accent { color: #3390ec; font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--success { color: #4dcd5e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--warning { color: #e6a100; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--danger { color: #e5534b; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge { display: inline-flex; align-items: center; flex: none; min-height: 21px; padding: 2px 8px; border-radius: 99px; background: rgba(127,127,127,.14); color: inherit; font-size: 11px; font-weight: 600; line-height: 1.2; white-space: nowrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--accent { background: rgba(51,144,236,.15); color: #3390ec; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--success { background: rgba(77,205,94,.16); color: #2eaa44; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--warning { background: rgba(230,161,0,.16); color: #c98a00; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--danger { background: rgba(229,83,75,.15); color: #d9463e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn { min-height: 34px; padding: 0 14px; border-radius: 10px; border: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-family: inherit; font-size: 13px; font-weight: 600; line-height: 1.2; white-space: nowrap; cursor: pointer; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn:disabled { opacity: .5; cursor: default; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--primary { color: #fff; background: #3390ec; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--tonal { color: inherit; background: rgba(127,127,127,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--text { color: #3390ec; background: transparent; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--danger { color: #d9463e; background: rgba(229,83,75,.14); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-field__label { font-size: 11.5px; font-weight: 600; opacity: .78; padding-left: 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-input { width: 100%; box-sizing: border-box; height: 38px; padding: 0 12px; border-radius: 10px; border: 1.5px solid rgba(127,127,127,.4); background: transparent; color: inherit; font-family: inherit; font-size: 14px; outline: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-input:focus { border-color: #3390ec; box-shadow: 0 0 0 3px rgba(51,144,236,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-divider { height: 1px; width: 100%; background: rgba(127,127,127,.32); margin: 1px 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; opacity: .85; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__label { font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__track { height: 5px; border-radius: 99px; background: rgba(127,127,127,.18); overflow: hidden; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__fill { height: 100%; border-radius: inherit; background: #3390ec; transition: width .28s ease; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-error { display: flex; align-items: flex-start; gap: 6px; padding: 10px 12px; border-radius: 10px; background: rgba(229,83,75,.14); color: #d9463e; font-size: 12.5px; line-height: 1.45; }
`;

export function createA2UIRenderer(
  config: Record<string, any> = {},
  hooks: {
    onSurfaceCreated?: (surface: A2UISurface, renderContext: MessageRenderContext) => void;
    onSurfaceDisposed?: (surface: A2UISurface) => void;
    onAction?: (payload: A2UIActionPayload, renderContext: MessageRenderContext) => void;
  } = {}
): MessageRenderer {
  const catalog = config.catalog ?? BASIC_CATALOG;
  const sendActionAsMessage = config.sendActionAsMessage !== false;
  let cachedText: string | undefined;
  let cachedParsed: ParsedA2UI | null = null;

  const parseCached = (text: string): ParsedA2UI | null => {
    if(text !== cachedText) {
      cachedText = text;
      cachedParsed = parseA2UIPayload(text);
    }
    return cachedParsed;
  };

  return {
    id: 'a2ui',
    title: 'A2UI',
    pluginId: 'a2ui',
    priority: typeof config.priority === 'number' ? config.priority : 100,
    match: (renderContext) => !!parseCached(renderContext.text),
    render: (renderContext) => {
      const parsed = parseCached(renderContext.text);
      if(!parsed) return undefined;

      const container = document.createElement('div');
      container.className = 'a2ui-mount';

      let surface: A2UISurface;
      surface = new A2UISurface({
        parsed,
        messageId: renderContext.messageId,
        container,
        catalog,
        onAction: (currentSurface, name, context, meta) => {
          const payload: A2UIActionPayload = {
            surfaceId: currentSurface.surfaceId,
            catalogId: currentSurface.catalogId,
            name,
            context,
            origin: String(meta?.origin ?? 'user'),
            messageId: renderContext.messageId
          };
          hooks.onAction?.(payload, renderContext);
          if(sendActionAsMessage && renderContext.actions?.sendText) {
            void Promise.resolve(renderContext.actions.sendText(
              formatA2UIActionMessage(payload),
              {source: 'a2ui', surfaceId: payload.surfaceId, action: name, context}
            )).catch(() => false);
          }
          return {ok: true, emit: true, name, context};
        }
      });

      hooks.onSurfaceCreated?.(surface, renderContext);

      return {
        node: container,
        dispose: () => {
          hooks.onSurfaceDisposed?.(surface);
          container.replaceChildren();
        }
      };
    }
  };
}

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'a2ui', STYLE);

  const surfaces = new Map<string, A2UISurface>();
  const surfaceKeys = new WeakMap<A2UISurface, string>();
  const keyOf = (surfaceId: string, messageId?: string) => `${messageId ?? 'message'}:${surfaceId}`;
  const keyForSurface = (surface: A2UISurface) => surface.messageId !== undefined ?
    keyOf(surface.surfaceId, surface.messageId) :
    `#${surface.instanceId}:${surface.surfaceId}`;

  const service = {
    protocolVersion: PROTOCOL_VERSION,
    catalogId: CATALOG_ID,
    catalog: BASIC_CATALOG,
    parse: parseA2UIPayload,
    listSurfaces(): A2UISurfaceSummary[] {
      return [...surfaces.values()].map((surface) => ({
        surfaceId: surface.surfaceId,
        catalogId: surface.catalogId,
        messageId: surface.messageId,
        dataModel: surface.dataModel,
        components: surface.components.size
      }));
    },
    getSurface(surfaceId: string, messageId?: string): A2UISurface | undefined {
      if(messageId !== undefined) return surfaces.get(keyOf(surfaceId, messageId));
      for(const surface of surfaces.values()) {
        if(surface.surfaceId === surfaceId) return surface;
      }
      return undefined;
    },
    updateSurfaceData(surfaceId: string, patch: Record<string, any>, messageId?: string): boolean {
      const surface = service.getSurface(surfaceId, messageId);
      if(!surface || !patch || typeof patch !== 'object') return false;
      surface.update(patch);
      return true;
    },
    triggerSurfaceAction(
      surfaceId: string,
      name: string,
      context: Record<string, any> = {},
      messageId?: string
    ) {
      const surface = service.getSurface(surfaceId, messageId);
      if(!surface) return {ok: false, emit: false, reason: 'surface-not-found'};
      return surface.triggerAction(name, context, {origin: 'plugin'});
    }
  };

  (ctx as any).provide('a2ui', service);

  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('a2ui: messageRenderers service is missing');

  const renderer = createA2UIRenderer(config, {
    onSurfaceCreated: (surface) => {
      const key = keyForSurface(surface);
      surfaceKeys.set(surface, key);
      surfaces.set(key, surface);
    },
    onSurfaceDisposed: (surface) => {
      const key = surfaceKeys.get(surface) ?? keyForSurface(surface);
      if(surfaces.get(key) === surface) surfaces.delete(key);
      surfaceKeys.delete(surface);
    },
    onAction: (payload) => {
      ctx.emit('tweb/a2ui-action', payload);
      ctx.emit('session/a2ui-action', payload);
    }
  });

  ctx.effect(() => renderers.register(renderer), 'a2ui:renderer');
  ctx.effect(() => () => {
    surfaces.clear();
  }, 'a2ui:surfaces');
}

export const manifest = {
  id: 'a2ui',
  name: 'A2UI 交互卡片渲染',
  version: '0.1.0',
  description: '识别 ```a2ui 或 {"a2ui":…}（v1.0 核心结构：createSurface/updateComponents/updateDataModel/deleteSurface）并渲染交互卡片；按钮动作发事件并回传消息。',
  inject: ['messageRenderers'],
  order: 30,
  visibility: 'external' as const,
  provides: ['a2ui'],
  tags: ['message-renderer', 'a2ui', 'interactive'],
  defaultConfig: {priority: 100, sendActionAsMessage: true}
};

export const a2uiPlugin: BuiltinPlugin = {
  manifest,
  component: {name: 'a2ui', inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
