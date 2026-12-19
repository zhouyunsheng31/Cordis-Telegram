/*
 * Lightweight status bridge for the P3a domain services.
 *
 * Used by the settings page host row (`ui.settings.domains`) to show whether
 * each business-domain plugin is active, and to visibly degrade when a
 * domain is disabled via the config tree (e.g. `?plugins=-svc.media`).
 * Kept free of Cordis imports; all service calls are guarded.
 */

import {getActivePluginHost} from '../runtime';

export type DomainStatusEntry = {
  token: string;
  pluginId: string;
  active: boolean;
  summary?: string;
};

export type DomainStatus = {
  kernelActive: boolean;
  total: number;
  activeCount: number;
  disabledCount: number;
  active: string[];
  disabled: string[];
  entries: DomainStatusEntry[];
  summary: string;
  details: string;
};

const DOMAIN_TOKENS: Array<{token: string; pluginId: string}> = [
  {token: 'media.cache', pluginId: 'svc.media'},
  {token: 'sticker.sets', pluginId: 'svc.stickers'},
  {token: 'search.global', pluginId: 'svc.search'},
  {token: 'stories.core', pluginId: 'svc.stories'},
  {token: 'calls.core', pluginId: 'svc.calls'},
  {token: 'notify.core', pluginId: 'svc.notifications'},
  {token: 'msg.drafts', pluginId: 'svc.drafts'},
  {token: 'dialog.folders', pluginId: 'svc.filters'},
  {token: 'user.contacts', pluginId: 'svc.contacts'}
];

function summarizeService(token: string, service: any): string | undefined {
  try {
    if(token === 'media.cache' && typeof service.getCacheStats === 'function') {
      const stats = service.getCacheStats();
      return `cache ${stats.size}/${stats.maxEntries}`;
    }
    if(token === 'sticker.sets' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `recent ${stats.recentCount ?? 0}`;
    }
    if(token === 'search.global' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `history ${stats.historyCount ?? 0}`;
    }
    if(token === 'stories.core' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `seen ${stats.seenCount ?? 0}`;
    }
    if(token === 'calls.core' && typeof service.getState === 'function') {
      const state = service.getState();
      return state.isActive ? 'active call' : 'idle';
    }
    if(token === 'notify.core' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `delivered ${stats.delivered ?? 0}`;
    }
    if(token === 'msg.drafts' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `drafts ${stats.cachedCount ?? 0}`;
    }
    if(token === 'dialog.folders' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `folders ${stats.cachedCount ?? 0}`;
    }
    if(token === 'user.contacts' && typeof service.getStats === 'function') {
      const stats = service.getStats();
      return `recent ${stats.recentCount ?? 0}`;
    }
  } catch {}
  return undefined;
}

export function collectDomainStatus(hostOverride?: any): DomainStatus {
  let host = hostOverride;
  if(host === undefined) {
    try {
      host = getActivePluginHost();
    } catch {
      host = undefined;
    }
  }
  const entries: DomainStatusEntry[] = [];
  const active: string[] = [];
  const disabled: string[] = [];
  const detailParts: string[] = [];
  for(const item of DOMAIN_TOKENS) {
    let service: any;
    if(host && typeof host.getService === 'function') {
      try {
        service = host.getService(item.token);
      } catch {
        service = undefined;
      }
    }
    const isActive = !!service;
    if(isActive) {
      active.push(item.pluginId);
      const summary = summarizeService(item.token, service);
      entries.push({...item, active: true, summary});
      if(summary) detailParts.push(`${item.pluginId}: ${summary}`);
    } else {
      disabled.push(item.pluginId);
      entries.push({...item, active: false});
    }
  }
  const total = DOMAIN_TOKENS.length;
  const activeCount = active.length;
  const disabledCount = disabled.length;
  const kernelActive = !!(host && typeof host.getService === 'function');
  const summary = !kernelActive ?
    `disabled (${total} fallback)` :
    (disabledCount === 0 ? `${activeCount}/${total} active` : `${activeCount}/${total} active · ${disabledCount} disabled`);
  const details = [
    detailParts.join(' · '),
    disabledCount ? `fallback: ${disabled.join(', ')}` : ''
  ].filter(Boolean).join(' · ');
  return {
    kernelActive,
    total,
    activeCount,
    disabledCount,
    active,
    disabled,
    entries,
    summary,
    details
  };
}
