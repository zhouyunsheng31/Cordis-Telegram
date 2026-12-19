/*
 * P5.4 integration helpers for the remaining UI areas.
 *
 * Each helper is the single bridge between an existing DOM/Solid builder and
 * its P5.4 keyed UI slot:
 *  - the default built-in host component returns the original value/DOM, so
 *    the default UI stays unchanged;
 *  - a disabled/missing plugin falls back to the original builder unchanged;
 *  - a throwing host is isolated by the slot registry and also falls back;
 *  - `show:false` resolves to null and hides/removes the item.
 */

import {resolveKeyedSlotNode, resolveKeyedSlotValue} from './uiPanelSlots';
import {resolveSlotFirstRaw} from './uiSlotsBridge';

export type P5dValueResolution<T> = {
  found: boolean;
  hidden: boolean;
  value: T | null;
};

function hostComponents(hostComponent: string, original: any) {
  return {
    [hostComponent]: (_props: Record<string, any>, ctx: any) => ctx.original
  };
}

/** Resolve a keyed P5.4 slot to a raw host value (menu option, component, boolean flag...). */
export function resolveP5dValue<T = any, Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx,
  original: T,
  hostComponent: string
): P5dValueResolution<T> {
  const resolution = resolveKeyedSlotValue<T>(
    slot,
    key,
    {...context, original, hostComponents: hostComponents(hostComponent, original)},
    () => original
  );
  return {found: resolution.found, hidden: resolution.hidden, value: resolution.value};
}

export type P5dElementResolution = {
  found: boolean;
  hidden: boolean;
  node: HTMLElement | null;
};

/** Resolve a keyed P5.4 slot to a DOM node; hidden yields `node: null`. */
export function resolveP5dElement<Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx,
  original: HTMLElement,
  hostComponent: string
): P5dElementResolution {
  const resolution = resolveKeyedSlotNode(slot, key, {
    ...context,
    original,
    hostComponents: hostComponents(hostComponent, original)
  });
  if(!resolution.found) return {found: false, hidden: false, node: original};
  if(resolution.hidden || !resolution.node) return {found: true, hidden: true, node: null};
  return {found: true, hidden: false, node: resolution.node as HTMLElement};
}

/** Resolve a keyed boolean flag slot: host returns `true`/`false`, null hides, missing falls back. */
export function isP5dKeyedEnabled<Ctx extends Record<string, any> = Record<string, any>>(
  slot: string,
  key: string,
  context: Ctx,
  hostComponent: string,
  fallback = true
): boolean {
  const resolution = resolveSlotFirstRaw(slot, {
    ...context,
    key,
    original: fallback,
    hostComponents: hostComponents(hostComponent, fallback)
  });
  if(!resolution) return fallback;
  if(resolution.output === null || resolution.output === false) return false;
  if(resolution.output === true) return true;
  return fallback;
}

/** Apply keyed slot overrides to an array of tagged menu objects (`slotKey`). */
export function applyKeyedMenuSlots<T extends Record<string, any>>(
  slot: string,
  buttons: T[],
  context: Record<string, any>,
  hostComponent: string
): T[] {
  const result: T[] = [];
  for(const button of buttons) {
    const key = typeof button?.slotKey === 'string' ? button.slotKey : undefined;
    if(!key) {
      result.push(button);
      continue;
    }
    const resolution = resolveP5dValue<T>(slot, key, context, button, hostComponent);
    if(!resolution.found) {
      result.push(button);
      continue;
    }
    if(resolution.hidden || !resolution.value) continue;
    result.push(resolution.value);
  }
  return result;
}

/* ------------------------------ mediaEditor ----------------------------- */

export type MediaEditorTabItem = {key: string; element: HTMLElement; [extra: string]: any};

export function applyMediaEditorTabSlots<T extends MediaEditorTabItem>(
  items: T[],
  context: Record<string, any> = {}
): T[] {
  const result: T[] = [];
  for(const item of items) {
    const resolved = resolveP5dElement('mediaEditor.tabs', item.key, context, item.element, 'mediaEditorTab');
    if(!resolved.found) {
      result.push(item);
      continue;
    }
    if(resolved.hidden || !resolved.node) continue;
    result.push({...item, element: resolved.node});
  }
  return result;
}

export function resolveMediaEditorTopbarButton<Ctx extends Record<string, any> = Record<string, any>>(
  key: string,
  original: HTMLElement,
  context: Ctx
): P5dElementResolution {
  return resolveP5dElement('mediaEditor.topbar', key, context, original, 'mediaEditorTopbarButton');
}

/* ------------------------------ pdfViewer ------------------------------- */

export function resolvePdfViewerToolbarButton<Ctx extends Record<string, any> = Record<string, any>>(
  key: string,
  original: HTMLElement,
  context: Ctx
): {element: HTMLElement; hidden: boolean} {
  const resolved = resolveP5dElement('pdfViewer.toolbar', key, context, original, 'pdfViewerToolbar');
  return {element: resolved.node ?? original, hidden: resolved.hidden};
}

export function resolvePdfViewerMenuButton<T extends Record<string, any>>(
  key: string,
  original: T,
  context: Record<string, any> = {}
): T {
  const resolved = resolveP5dValue<T>('pdfViewer.toolbar', key, context, original, 'pdfViewerToolbar');
  if(resolved.found && resolved.hidden) {
    return {...original, verify: () => false};
  }
  if(resolved.found && resolved.value && typeof resolved.value === 'object') {
    return resolved.value;
  }
  return original;
}

/* ------------------------------- stories -------------------------------- */

export function applyStoriesActionSlots<T extends Record<string, any>>(
  buttons: T[],
  context: Record<string, any> = {}
): T[] {
  return applyKeyedMenuSlots('stories.viewer.action', buttons, context, 'storiesAction');
}

/* --------------------------- call / group call -------------------------- */

export function resolveCallControlElement<Ctx extends Record<string, any> = Record<string, any>>(
  key: string,
  original: HTMLElement,
  context: Ctx
): HTMLElement | null {
  const resolved = resolveP5dElement('call.control', key, context, original, 'callControl');
  return resolved.hidden ? null : resolved.node;
}

export function resolveGroupCallControlElement<Ctx extends Record<string, any> = Record<string, any>>(
  key: string,
  original: HTMLElement,
  context: Ctx
): HTMLElement | null {
  const resolved = resolveP5dElement('groupCall.control', key, context, original, 'groupCallControl');
  return resolved.hidden ? null : resolved.node;
}

/* ------------------------------- wallet --------------------------------- */

export function applyWalletMenuSlots<T extends Record<string, any>>(
  buttons: T[],
  context: Record<string, any> = {}
): T[] {
  return applyKeyedMenuSlots('wallet.menu', buttons, context, 'walletMenuItem');
}

/* ------------------------------ mediaPeek ------------------------------- */

export function isMediaPeekKindEnabled(kind: string, context: Record<string, any> = {}): boolean {
  return isP5dKeyedEnabled('mediaPeek.kind', kind, context, 'mediaPeekKind', true);
}

/* ------------------------------- chatTips ------------------------------- */

export function applyChatTipsCardSlots<T extends {key: string; component: any}>(
  tips: T[],
  context: Record<string, any> = {}
): any[] {
  const result: any[] = [];
  for(const tip of tips) {
    const resolved = resolveP5dValue<any>('chatTips.card', tip.key, context, tip.component, 'chatTipCard');
    if(!resolved.found) {
      result.push(tip.component);
      continue;
    }
    if(resolved.hidden || !resolved.value) continue;
    result.push(typeof resolved.value === 'function' ? resolved.value : tip.component);
  }
  return result;
}

/* ------------------------------ forumTab -------------------------------- */

export function applyForumMenuSlots<T extends Record<string, any>>(
  buttons: T[],
  context: Record<string, any> = {}
): T[] {
  return applyKeyedMenuSlots('forumTab.menu', buttons, context, 'forumTabMenuItem');
}

/* -------------------------------- news ---------------------------------- */

export function applyNewsMenuSlots<T extends Record<string, any>>(
  buttons: T[],
  context: Record<string, any> = {}
): T[] {
  return applyKeyedMenuSlots('news.action', buttons, context, 'newsAction');
}

export function applyNewsHeaderToggleSlot<T extends HTMLElement>(
  button: T,
  context: Record<string, any> = {}
): T {
  const resolved = resolveP5dElement('news.action', 'headerToggle', context, button, 'newsAction');
  if(resolved.hidden) {
    button.style.display = 'none';
  }
  return button;
}

/* ------------------------------- profile -------------------------------- */

export function isProfileFieldEnabled(key: string, context: Record<string, any> = {}): boolean {
  return isP5dKeyedEnabled('profile.field', key, context, 'profileField', true);
}

/* --------------------------- richMessageInput --------------------------- */

export function resolveRichMessageInputTopbarButton<T extends HTMLElement, Ctx extends Record<string, any> = Record<string, any>>(
  key: string,
  original: T,
  context: Ctx
): T {
  const resolved = resolveP5dElement('richMessageInput.topbar', key, context, original, 'richMessageInputTopbar');
  if(resolved.hidden) original.classList.add('hide');
  return (resolved.node ?? original) as T;
}
