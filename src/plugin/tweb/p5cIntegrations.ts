/*
 * P5.3 integration helpers for the remaining large UI areas.
 *
 * Each helper is the single bridge between an existing DOM/menu builder and
 * its P5.3 keyed UI slot:
 *  - a winning declarative host component may return the original value
 *    (default built-in plugin), a replacement, or null to hide the item;
 *  - a disabled/missing plugin falls back to the original builder unchanged;
 *  - host errors are isolated by the slot registry and also fall back.
 */

import {resolveKeyedSlotNode, resolveKeyedSlotValue} from './uiPanelSlots';

export const ATTACH_MENU_SLOT_KEYS: Record<string, string> = {
  visualMedia: 'media',
  audio: 'audio',
  document: 'document',
  music: 'music',
  location: 'location',
  article: 'article',
  groupCollage: 'collage',
  groupSlideshow: 'slideshow',
  editMedia: 'editMedia',
  giftPremium: 'giftPremium',
  sendMoney: 'sendMoney',
  poll: 'poll',
  standaloneChecklist: 'checklist'
};

export const ATTACH_MENU_PLUGIN_KEYS = [
  'media',
  'audio',
  'document',
  'music',
  'location',
  'article',
  'collage',
  'slideshow',
  'editMedia',
  'giftPremium',
  'sendMoney',
  'poll',
  'checklist'
] as const;

export function resolveAttachMenuSlotKey(button: Record<string, any>): string | undefined {
  if(typeof button?.slotKey === 'string' && button.slotKey) return button.slotKey;
  if(typeof button?.richMessageAction === 'string') return ATTACH_MENU_SLOT_KEYS[button.richMessageAction];
  if(button?.text === 'SharedMusicTab2' || button?.textElement) {
    return button?.text === 'SharedMusicTab2' ? ATTACH_MENU_SLOT_KEYS.music : undefined;
  }
  return undefined;
}

export function applyAttachMenuSlots<T extends Record<string, any>>(buttons: T[], chat?: any): T[] {
  const result: T[] = [];
  for(const button of buttons) {
    const key = resolveAttachMenuSlotKey(button);
    if(!key) {
      result.push(button);
      continue;
    }
    const resolution = resolveKeyedSlotValue<T>('composer.attachMenu', key, {
      chat,
      original: button,
      hostComponents: {
        attachMenuItem: (_props: Record<string, any>, ctx: any) => ctx.original
      }
    }, () => button);
    if(resolution.value) result.push(resolution.value);
  }
  return result;
}

export const CONTEXT_MENU_SLOT_KEYS = [
  'reply',
  'quote',
  'edit',
  'copy',
  'save',
  'translate',
  'pin',
  'unpin',
  'download',
  'forward',
  'report',
  'delete',
  'select'
] as const;

const CONTEXT_MENU_SLOT_KEY_SET = new Set<string>(CONTEXT_MENU_SLOT_KEYS);

export function applyContextMenuItemSlots<T extends Record<string, any>>(
  buttons: T[],
  context: {chat?: any; message?: any} = {}
): T[] {
  const result: T[] = [];
  for(const button of buttons) {
    const key = typeof button?.localName === 'string' ? button.localName : undefined;
    if(!key || !CONTEXT_MENU_SLOT_KEY_SET.has(key)) {
      result.push(button);
      continue;
    }
    const resolution = resolveKeyedSlotValue<T>('chat.contextMenu.item', key, {
      ...context,
      original: button,
      hostComponents: {
        contextMenuItem: (_props: Record<string, any>, ctx: any) => ctx.original
      }
    }, () => button);
    if(resolution.value) result.push(resolution.value);
  }
  return result;
}

export function resolveMediaViewerToolbarButton(
  key: string,
  viewer: string,
  buildFallback: () => HTMLElement
): HTMLElement | null {
  const resolution = resolveKeyedSlotNode('mediaViewer.toolbar', key, {
    viewer,
    hostComponents: {
      mediaViewerToolbarButton: () => buildFallback()
    }
  });
  if(!resolution.found) return buildFallback();
  if(resolution.hidden || !resolution.node) {
    const hidden = buildFallback();
    hidden.classList?.add('hide');
    return hidden;
  }
  return resolution.node as HTMLElement;
}

export function resolveEmoticonsTabContent(
  key: string,
  tab: any,
  container: HTMLElement,
  fallback: () => HTMLElement
): HTMLElement | null {
  const resolution = resolveKeyedSlotNode('emoticons.tabContent', key, {
    tab,
    hostComponents: {
      emoticonsTabContent: () => fallback()
    }
  });
  if(!resolution.found) return fallback();
  if(resolution.hidden || !resolution.node) {
    container?.classList?.add('hide');
    return container ?? null;
  }
  return resolution.node as HTMLElement;
}
