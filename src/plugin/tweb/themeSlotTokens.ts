/*
 * Applies declarative `theme.tokens` slot contributions to an element as CSS
 * custom properties, remembering which keys this slot wrote so disabling the
 * contributing plugin and re-applying the theme removes them again.
 */

import {resolveSlotTokens} from './uiSlotsBridge';

const appliedTokens = new WeakMap<HTMLElement, Set<string>>();
const TOKEN_KEY_RE = /^-{0,2}[a-zA-Z0-9_-]+$/;

export function applyThemeSlotTokens(
  element: HTMLElement,
  themeName: string,
  isNight: boolean,
  baseColors: Record<string, string>
): {removed: string[]; applied: Record<string, string>} {
  const tokens = resolveSlotTokens('theme.tokens', {
    themeName,
    isNight,
    baseColors,
    hostComponents: {
      themeTokens: (_props: Record<string, any>, _ctx: any, contribution: any) => {
        return contribution?.pluginConfig?.tokens ?? {};
      }
    }
  });

  const normalized: Record<string, string> = {};
  for(const [rawKey, rawValue] of Object.entries(tokens)) {
    if(typeof rawValue !== 'string' && typeof rawValue !== 'number') continue;
    const key = rawKey.startsWith('--') ? rawKey : `--${rawKey}`;
    if(!TOKEN_KEY_RE.test(key)) continue;
    normalized[key] = String(rawValue);
  }

  const removed: string[] = [];
  const previous = appliedTokens.get(element);
  if(previous) {
    for(const key of previous) {
      if(!(key in normalized)) {
        element.style.removeProperty(key);
        removed.push(key);
      }
    }
  }

  for(const [key, value] of Object.entries(normalized)) {
    element.style.setProperty(key, value);
  }

  appliedTokens.set(element, new Set(Object.keys(normalized)));
  return {removed, applied: normalized};
}

/** Test helper: forget the token bookkeeping for an element. */
export function resetThemeSlotTokensForTests(element?: HTMLElement): void {
  if(element) appliedTokens.delete(element);
}
