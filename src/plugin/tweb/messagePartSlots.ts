/*
 * Runtime helpers for the P5.2 message-render pipeline slots.
 *
 * Every bubble part resolves a `first` slot before running its original
 * builder. Built-in plugins declare a `{type:'host', component}` schema whose
 * host component simply marks the decision as "delegate to the original
 * implementation", so with all plugins enabled the DOM is identical to tweb's
 * original output. When a plugin is disabled (or the kernel is unloaded) no
 * contribution matches and the caller takes its fallback path; `show:false`
 * yields `null` and hides the part; a throwing contribution is isolated by
 * `UISlotRegistry` and falls back to the next contribution or the original.
 */

import type {MessageRenderContext} from '../types';
import {resolveSlotFirstNode} from './uiSlotsBridge';

export type BubblePartDecision =
  | {mode: 'fallback'}
  | {mode: 'hidden'}
  | {mode: 'node'; node: Node};

/**
 * Resolve a bubble-part slot (`bubble.*`, `date.separator`, `message.shell`).
 *
 * The built-in host plugin's `component` returns a private sentinel fragment
 * (never used) while marking `delegate = true`, which tells the caller to run
 * its original builder exactly as before. A custom declarative contribution
 * that returns a real node gets `mode: 'node'`; `null` (show:false or schema
 * null) gets `mode: 'hidden'`.
 */
export function resolveBubblePartSlot(
  slot: string,
  component: string,
  context: Record<string, any>
): BubblePartDecision {
  let delegate = false;
  const hostComponents = {
    [component]: () => {
      delegate = true;
      return document.createDocumentFragment();
    }
  };
  const resolved = resolveSlotFirstNode(slot, {...context, hostComponents});
  if(!resolved) return {mode: 'fallback'};
  if(delegate) return {mode: 'fallback'};
  if(resolved.node === null) return {mode: 'hidden'};
  return {mode: 'node', node: resolved.node};
}

/** Same as `resolveBubblePartSlot` but lets the built-in host component build the fallback node itself (sync parts). */
export function resolveBubblePartNode(
  slot: string,
  component: string,
  context: Record<string, any>,
  buildFallback: () => Node | null
): {node: Node | null; fromSlot: boolean} {
  const resolved = resolveSlotFirstNode(slot, {
    ...context,
    hostComponents: {[component]: () => buildFallback()}
  });
  if(!resolved) return {node: buildFallback(), fromSlot: false};
  return {node: resolved.node, fromSlot: true};
}

/** Build the read-only extended message render context shared by all renderer plugins. */
export function buildMessageRenderContext(
  base: Pick<MessageRenderContext, 'text' | 'message' | 'peerId' | 'mid' | 'messageId' | 'actions'> &
    Partial<Omit<MessageRenderContext, 'text' | 'message' | 'peerId' | 'mid' | 'messageId' | 'actions'>>,
  extra: Partial<MessageRenderContext> = {}
): MessageRenderContext {
  const message = base.message;
  const entities = base.entities ??
    message?.totalEntities ??
    message?.entities;
  const media = base.media ?? message?.media;
  const richMessage = base.richMessage ?? message?.rich_message;
  const peerId = base.peerId ?? message?.peerId;
  const peerType = typeof peerId === 'string' ? peerId.split(':')[0] : undefined;
  const isOut = base.isOut ?? (
    message?.pFlags?.out === true ||
    message?.pFlags?.is_outgoing === true ||
    message?.out === true ||
    message?.isOut === true
  );
  const fwdFromId = base.fwdFromId ?? message?.fwdFromId ?? message?.fwd_from_id;
  const forwarded = base.forwarded ?? Boolean(
    message?.fwd_from ||
    message?.fwdFrom ||
    message?.forwarded === true ||
    message?.fwd === true ||
    (fwdFromId !== undefined && fwdFromId !== null)
  );
  const fromId = base.fromId ?? message?.fromId ?? message?.from_id;
  const viaBotId = base.viaBotId ?? message?.viaBotId ?? message?.via_bot_id;
  return {
    ...base,
    text: base.text ?? '',
    message,
    peerId,
    mid: base.mid ?? message?.mid,
    isOut,
    fromMe: base.fromMe ?? isOut,
    forwarded,
    fromId,
    fwdFromId,
    viaBotId,
    messageId: base.messageId ??
      (peerId !== undefined && (base.mid ?? message?.mid) !== undefined ?
        `${peerId}:${base.mid ?? message?.mid}` :
        undefined),
    entities: Array.isArray(entities) ? [...entities] : entities ? [...(entities as any)] : undefined,
    media,
    attachments: base.attachments ?? (media ? [media] : undefined),
    peer: base.peer ?? (peerId !== undefined ? {id: peerId, type: peerType} : undefined),
    richMessage,
    date: base.date ?? message?.date,
    views: base.views ?? message?.views,
    ...extra
  };
}
