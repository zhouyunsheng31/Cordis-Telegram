/*
 * Solid bridge between the plugin message-renderer chain and tweb's message
 * text component. Only loaded logic runs when a plugin host is active; with
 * `?plugins=0` (or in unit tests) the default SolidInlineText path is kept.
 */

import {Accessor, createEffect, createMemo, createSignal, JSX, onCleanup, Show} from 'solid-js';
import {getActivePluginHost, subscribePluginHost} from '../runtime';
import type {
  MessageRenderContext,
  MessageRenderer,
  MessageRendererOutput,
  NormalizedRenderOutput
} from '../types';
import {buildMessageRenderContext} from './messagePartSlots';

export function normalizeRenderOutput(output: any): NormalizedRenderOutput {
  if(output === null || output === undefined) return {};
  if(typeof output === 'string') return {node: document.createTextNode(output)};
  if(typeof Node !== 'undefined' && output instanceof Node) return {node: output};
  if(typeof output === 'object') {
    const raw = output.node ?? output.element;
    let node: Node | undefined;
    if(typeof raw === 'string') node = document.createTextNode(raw);
    else if(typeof Node !== 'undefined' && raw instanceof Node) node = raw;
    const dispose = typeof output.dispose === 'function' ?
      output.dispose :
      (typeof output.cleanup === 'function' ? output.cleanup : undefined);
    const update = typeof output.update === 'function' ? output.update : undefined;
    return {
      node,
      dispose: dispose ? () => {
        try {
          dispose();
        } catch(error) {
          console.error('[tweb-plugins] renderer dispose failed', error);
        }
      } : undefined,
      update
    };
  }
  return {};
}

/** Reactive selection of the highest-priority matching renderer. */
export function createPluginMessageCandidate(options: {
  text: Accessor<string>;
  phase: Accessor<string>;
  message?: Accessor<any>;
}): Accessor<MessageRenderer | undefined> {
  const [revision, setRevision] = createSignal(0);
  const off = subscribePluginHost(() => setRevision((value) => value + 1));
  onCleanup(off);

  return createMemo(() => {
    revision();
    if(options.phase() !== 'final') return undefined;
    const host = getActivePluginHost();
    if(!host) return undefined;
    const registry = host.getMessageRenderers();
    if(!registry) return undefined;
    const text = options.text();
    const message = options.message?.();
    // Media-only / rich-message bodies have empty text; renderers such as the
    // Instant View preview still need a chance to match them. Existing text
    // renderers decline empty text themselves.
    if(!text && !message?.media && !message?.rich_message) return undefined;
    const context = buildMessageRenderContext({
      text,
      message,
      peerId: message?.peerId,
      mid: message?.mid
    });
    return registry.select(context);
  });
}

export type PluginMessageMountProps = {
  renderer: MessageRenderer;
  text: Accessor<string>;
  message?: Accessor<any>;
  sourceRevision?: Accessor<number>;
  class?: string;
  onLayout?: (event: any) => void;
  /** Rendered by the caller when the renderer declines or fails. */
  fallback?: () => JSX.Element;
};

export function PluginMessageMount(props: PluginMessageMountProps): JSX.Element {
  let container!: HTMLDivElement;
  const [failed, setFailed] = createSignal(false);
  let cleanup: (() => void) | undefined;
  let updateOutput: ((ctx: MessageRenderContext) => boolean | void) | undefined;
  let activeRenderer: MessageRenderer | undefined;
  let generation = 0;

  const disposeOutput = () => {
    try {
      cleanup?.();
    } catch(error) {
      console.error('[tweb-plugins] renderer dispose failed', error);
    }
    cleanup = undefined;
    updateOutput = undefined;
    activeRenderer = undefined;
  };

  const applyOutput = (token: number, raw: any, renderer: MessageRenderer) => {
    if(token !== generation) {
      normalizeRenderOutput(raw).dispose?.();
      return;
    }
    if(raw === null || raw === undefined) {
      setFailed(true);
      return;
    }
    const normalized = normalizeRenderOutput(raw);
    if(!normalized.node) {
      setFailed(true);
      return;
    }
    disposeOutput();
    cleanup = normalized.dispose;
    updateOutput = normalized.update;
    activeRenderer = renderer;
    if(!container) {
      setFailed(true);
      return;
    }
    container.replaceChildren(normalized.node);
    setFailed(false);
    try {
      props.onLayout?.({
        element: container,
        sourceRevision: props.sourceRevision?.() ?? 0,
        phase: 'final',
        reason: 'render',
        renderMode: 'replace'
      });
    } catch {}
  };

  createEffect(() => {
    const token = ++generation;
    const text = props.text();
    const message = props.message?.();
    const renderer = props.renderer;
    // Track sourceRevision so content updates for the same message rerun this
    // effect and can go through the renderer's in-place update path.
    props.sourceRevision?.();

    const host = getActivePluginHost();
    if(!host) {
      disposeOutput();
      setFailed(true);
      return;
    }

    const renderContext: MessageRenderContext = buildMessageRenderContext({
      text,
      message,
      peerId: message?.peerId,
      mid: message?.mid,
      actions: host.createMessageActions({message})
    });

    // Stable mount: same renderer + same message node supports in-place
    // updates, preserving input drafts, focus, scroll and slider positions.
    if(updateOutput && activeRenderer === renderer && container) {
      try {
        const updated = updateOutput(renderContext);
        if(updated !== false) {
          setFailed(false);
          try {
            props.onLayout?.({
              element: container,
              sourceRevision: props.sourceRevision?.() ?? 0,
              phase: 'final',
              reason: 'update',
              renderMode: 'update'
            });
          } catch {}
          return;
        }
      } catch(error) {
        host.log('warn', `renderer "${renderer.id}" update failed, falling back to full render: ${error}`);
      }
      disposeOutput();
    } else if(activeRenderer && activeRenderer !== renderer) {
      disposeOutput();
      setFailed(false);
    } else if(!updateOutput) {
      disposeOutput();
      setFailed(false);
    }

    let output: MessageRendererOutput;
    try {
      output = renderer.render(renderContext);
    } catch(error) {
      host.log('error', `renderer "${renderer.id}" render failed: ${error}`);
      setFailed(true);
      return;
    }

    if(output && typeof (output as any).then === 'function') {
      (output as Promise<any>).then(
        (resolved) => applyOutput(token, resolved, renderer),
        (error) => {
          if(token !== generation) return;
          host.log('error', `renderer "${renderer.id}" async render failed: ${error}`);
          setFailed(true);
        }
      );
    } else {
      applyOutput(token, output, renderer);
    }
  });

  onCleanup(() => {
    generation++;
    disposeOutput();
  });

  return (
    <Show when={!failed()} fallback={props.fallback?.()}>
      <div
        ref={container}
        class={`tweb-plugin-message${props.class ? ` ${props.class}` : ''}`}
        data-plugin-renderer={props.renderer.id}
      />
    </Show>
  );
}
