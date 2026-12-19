/*
 * P3a domain service: folders / filters (`dialog.folders`, plugin `svc.filters`).
 *
 * Bridges `filtersStorage` (with `appStateManager` state fallback) and reuses
 * tweb's folder helpers:
 *  - getFolderTabsOrder for stable folder tab ordering;
 *  - getFolderPinLimitType for archive vs normal folder pin limits;
 *  - isArchivedDialog for archive membership;
 * plus a cached folder catalog persisted to app.storage (offline fallback)
 * and dialog-to-folder resolution with the manager's own matcher when present.
 */

import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import getFolderTabsOrder from '@appManagers/utils/dialogs/getFolderTabsOrder';
import getFolderPinLimitType from '@appManagers/utils/dialogs/getFolderPinLimitType';
import isArchivedDialog from '@appManagers/utils/dialogs/isArchivedDialog';
import type {DialogFoldersService} from '../services/defs/filters';
import {
  getLocalStorageApi,
  getManager,
  resolveServiceOrManager,
  safeEmit,
  toBoolean,
  toInt,
  type DomainDeps
} from './shared';

export const FOLDERS_CACHE_STORAGE_KEY = 'tweb.domain.folders.cache';

export type FoldersConfig = {
  cacheTtlMs: number;
  includeArchive: boolean;
  maxFolders: number;
  cacheFolders: boolean;
  cacheKey: string;
};

export function normalizeFoldersConfig(config: Record<string, any> = {}): FoldersConfig {
  return {
    cacheTtlMs: toInt(config.cacheTtlMs, 60 * 1000, 0, 60 * 60 * 1000),
    includeArchive: toBoolean(config.includeArchive, false),
    maxFolders: toInt(config.maxFolders, 50, 1, 200),
    cacheFolders: toBoolean(config.cacheFolders, true),
    cacheKey: typeof config.cacheKey === 'string' && config.cacheKey ? config.cacheKey : FOLDERS_CACHE_STORAGE_KEY
  };
}

export type FoldersDeps = DomainDeps & {
  state?: any;
  chats?: any;
  users?: any;
};

function normalizeTitle(title: any): string {
  if(typeof title === 'string') return title;
  if(title && typeof title === 'object') {
    if(typeof title.text === 'string') return title.text;
    if(typeof title.title === 'string') return title.title;
  }
  return '';
}

function summarizeFilter(filter: any): any {
  if(!filter || typeof filter !== 'object' || filter.id === undefined) return undefined;
  return {
    id: filter.id,
    localId: typeof filter.localId === 'number' ? filter.localId : filter.id,
    title: normalizeTitle(filter.title),
    emoticon: filter.emoticon,
    color: filter.color,
    pFlags: {...(filter.pFlags || {})},
    pinnedPeerIds: Array.isArray(filter.pinnedPeerIds) ? [...filter.pinnedPeerIds] :
      (Array.isArray(filter.pinned_peers) ? [...filter.pinned_peers] : []),
    includePeerIds: Array.isArray(filter.includePeerIds) ? [...filter.includePeerIds] :
      (Array.isArray(filter.include_peers) ? [...filter.include_peers] : []),
    excludePeerIds: Array.isArray(filter.excludePeerIds) ? [...filter.excludePeerIds] :
      (Array.isArray(filter.exclude_peers) ? [...filter.exclude_peers] : []),
    isDefault: filter.id === FOLDER_ID_ALL,
    isArchive: filter.id === FOLDER_ID_ARCHIVE
  };
}

export function createFiltersDomain(deps: FoldersDeps): DialogFoldersService & {dispose(): void} {
  const config = normalizeFoldersConfig(deps.config);
  const now = deps.now ?? Date.now;
  const storageApi = getLocalStorageApi(deps.storage);
  let cachedFolders: any[] | undefined;
  let cachedAt = 0;
  let cachedIncludeArchive = false;
  let stale = false;
  let source: 'manager' | 'state' | 'storage' | 'none' = 'none';
  let errors = 0;
  let lastError: string | undefined;
  let loads = 0;

  const getFiltersManager = () => getManager(deps.getRootScope, 'filtersStorage');
  const getStateService = () => resolveServiceOrManager(deps.state, deps.getRootScope, 'appStateManager');
  const getChats = () => resolveServiceOrManager(deps.chats, deps.getRootScope, 'appChatsManager');
  const getUsers = () => resolveServiceOrManager(deps.users, deps.getRootScope, 'appUsersManager');

  const loadPersisted = (): any[] => {
    if(!config.cacheFolders) return [];
    const raw = storageApi.getJSON(config.cacheKey, []);
    if(!Array.isArray(raw)) return [];
    return raw
    .filter((item) => item && typeof item === 'object' && typeof item.id === 'number')
    .slice(0, config.maxFolders);
  };

  const savePersisted = (folders: any[]) => {
    if(!config.cacheFolders) return;
    storageApi.setJSON(config.cacheKey, folders.slice(0, config.maxFolders));
  };

  const sortFolders = (folders: any[], includeArchive: boolean) => {
    const list = folders.filter((folder) => folder && typeof folder === 'object' && folder.id !== undefined).map((folder) => ({...folder}));
    try {
      const ordered = includeArchive ? list.sort((a, b) => (a.localId ?? a.id) - (b.localId ?? b.id)) : getFolderTabsOrder(list as any);
      return ordered.map((folder: any) => ({...folder}));
    } catch {
      return list.sort((a, b) => (a.localId ?? a.id) - (b.localId ?? b.id));
    }
  };

  const fetchFromManager = async (): Promise<any[] | undefined> => {
    const manager = getFiltersManager();
    if(!manager) return undefined;
    try {
      if(typeof manager.getDialogFilters === 'function') {
        const result = await manager.getDialogFilters();
        if(Array.isArray(result)) return result.map(summarizeFilter).filter(Boolean);
      }
      if(typeof manager.getFilters === 'function') {
        const result = manager.getFilters();
        if(Array.isArray(result)) return result.map(summarizeFilter).filter(Boolean);
        if(result && typeof result === 'object') {
          return Object.keys(result).map((key) => summarizeFilter(result[key])).filter(Boolean);
        }
      }
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
    }
    return undefined;
  };

  const fetchFromState = async (): Promise<any[] | undefined> => {
    const stateService = getStateService();
    if(!stateService) return undefined;
    try {
      let state = stateService;
      if(typeof stateService.getState === 'function') {
        state = await stateService.getState();
        if(state && typeof state.then === 'function') state = await state;
      }
      const raw = state?.filtersArr ?? state?.filters;
      if(Array.isArray(raw)) return raw.map(summarizeFilter).filter(Boolean);
      if(raw && typeof raw === 'object') return Object.keys(raw).map((key) => summarizeFilter(raw[key])).filter(Boolean);
    } catch(error) {
      errors++;
      lastError = error instanceof Error ? error.message : String(error);
    }
    return undefined;
  };

  const getFolders = async (options: Record<string, any> = {}) => {
    const includeArchive = options.includeArchive !== undefined ? !!options.includeArchive : config.includeArchive;
    const cacheValid = cachedFolders && cachedIncludeArchive === includeArchive &&
      (config.cacheTtlMs <= 0 || now() - cachedAt < config.cacheTtlMs);
    if(cacheValid && options.useCache !== false && options.force !== true) {
      return cachedFolders!.map((folder) => ({...folder}));
    }

    loads++;
    let folders = await fetchFromManager();
    if(folders) source = 'manager';
    if(!folders) {
      folders = await fetchFromState();
      if(folders) source = 'state';
    }
    if(!folders) {
      folders = loadPersisted();
      if(folders.length) {
        source = 'storage';
        stale = true;
      } else {
        source = 'none';
      }
    } else {
      stale = false;
    }

    const ordered = sortFolders(folders, includeArchive)
    .filter((folder) => includeArchive || folder.id !== FOLDER_ID_ARCHIVE)
    .slice(0, config.maxFolders);
    cachedFolders = ordered;
    cachedAt = now();
    cachedIncludeArchive = includeArchive;
    if(folders.length) savePersisted(ordered);
    return ordered.map((folder) => ({...folder}));
  };

  const getFolder = async (folderId: number) => {
    const folders = await getFolders({includeArchive: true});
    return folders.find((folder) => folder.id === folderId);
  };

  const matchesDialog = (dialog: any, filterId: number): boolean => {
    if(!dialog || typeof dialog !== 'object') return false;
    const manager = getFiltersManager();
    if(manager && typeof manager.testDialogForFilterId === 'function') {
      try {
        return !!manager.testDialogForFilterId(dialog, filterId);
      } catch(error) {
        errors++;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    const folder = cachedFolders?.find((item) => item.id === filterId) ?? loadPersisted().find((item) => item.id === filterId);
    if(!folder) return false;
    if(folder.id === FOLDER_ID_ARCHIVE) return isArchivedDialog(dialog);
    const peerId = dialog.peerId;
    if(folder.excludePeerIds?.some((id: any) => String(id) === String(peerId))) return false;
    if(folder.includePeerIds?.some((id: any) => String(id) === String(peerId))) return true;
    const pFlags = folder.pFlags || {};
    if(pFlags.exclude_archived && isArchivedDialog(dialog)) return false;
    const chats = getChats();
    if(chats && typeof chats.hasChat === 'function') {
      try {
        if(chats.hasChat(peerId)) {
          if(pFlags.broadcasts && chats.isBroadcast?.(peerId)) return true;
          if(pFlags.groups && (chats.isMegagroup?.(peerId) || !chats.isBroadcast?.(peerId))) return true;
          return false;
        }
      } catch {}
    }
    const users = getUsers();
    if(users) {
      try {
        if(pFlags.bots && users.isBot?.(peerId)) return true;
        if(pFlags.contacts && users.isContact?.(peerId)) return true;
        if(pFlags.non_contacts && users.isContact && !users.isContact(peerId)) return true;
      } catch {}
    }
    return !pFlags.broadcasts && !pFlags.groups && !pFlags.contacts && !pFlags.non_contacts && !pFlags.bots;
  };

  const resolveFolderForDialog = async (dialog: any, folders?: any[]) => {
    if(isArchivedDialog(dialog)) {
      const list = folders ?? await getFolders({includeArchive: true});
      const archive = list.find((folder: any) => folder.id === FOLDER_ID_ARCHIVE);
      return {folderId: FOLDER_ID_ARCHIVE, folder: archive, archived: true, matchedBy: 'archive'};
    }
    const list = folders ?? await getFolders({includeArchive: false});
    for(const folder of list) {
      if(folder.id === FOLDER_ID_ALL || folder.id === FOLDER_ID_ARCHIVE) continue;
      if(matchesDialog(dialog, folder.id)) {
        return {folderId: folder.id, folder, archived: false, matchedBy: 'filter'};
      }
    }
    const all = list.find((folder: any) => folder.id === FOLDER_ID_ALL) ?? service.getDefaultFolder();
    return {folderId: FOLDER_ID_ALL, folder: all, archived: false, matchedBy: 'default'};
  };

  const service: DialogFoldersService & {dispose(): void} = {
    getFolders,
    getFolder,
    getFolderTabOrder(filters: any[]) {
      if(!Array.isArray(filters)) return [];
      try {
        return getFolderTabsOrder(filters.map((filter) => ({...filter})));
      } catch {
        return [...filters].sort((a, b) => (a.localId ?? a.id) - (b.localId ?? b.id));
      }
    },
    getPinLimitType(folderId: number) {
      try {
        return getFolderPinLimitType(folderId);
      } catch {
        return folderId === FOLDER_ID_ARCHIVE ? 'folderPin' : 'pin';
      }
    },
    isArchived(dialog: any) {
      try {
        return !!isArchivedDialog(dialog);
      } catch {
        return dialog?.folder_id === FOLDER_ID_ARCHIVE;
      }
    },
    matchesDialog,
    resolveFolderForDialog,
    getDefaultFolder() {
      return {id: FOLDER_ID_ALL, localId: FOLDER_ID_ALL, title: 'All chats', isDefault: true, isArchive: false, pFlags: {}};
    },
    invalidate() {
      const had = !!cachedFolders || stale;
      cachedFolders = undefined;
      cachedAt = 0;
      stale = false;
      return had;
    },
    getStats() {
      return {
        cachedCount: cachedFolders?.length ?? 0,
        cacheTtlMs: config.cacheTtlMs,
        includeArchive: config.includeArchive,
        maxFolders: config.maxFolders,
        cacheFolders: config.cacheFolders,
        loads,
        errors,
        lastError,
        source,
        stale,
        available: !!getFiltersManager() || !!getStateService()
      };
    },
    getManager() {
      return getFiltersManager();
    },
    isAvailable() {
      return !!getFiltersManager() || !!getStateService();
    },
    dispose() {
      cachedFolders = undefined;
      safeEmit(deps.emit, 'session/folders-invalidated', {});
    }
  };

  return service;
}
