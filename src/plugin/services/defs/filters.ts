/*
 * Service Definition: folders / filters (`dialog.folders`).
 *
 * P3a domain service over `filtersStorage` plus tweb's dialog folder helpers
 * (getFolderTabsOrder / getFolderPinLimitType / isArchivedDialog): folder
 * tab ordering, archive detection, dialog-to-folder resolution and cached
 * folder catalog.
 */

import type {MaybePromise} from './common';

export const DIALOG_FOLDERS = 'dialog.folders' as const;

export interface DialogFoldersService {
  getFolders(options?: Record<string, any>): MaybePromise<any[]>;
  getFolder(folderId: number): MaybePromise<any>;
  getFolderTabOrder(filters: any[]): any[];
  getPinLimitType(folderId: number): 'folderPin' | 'pin';
  isArchived(dialog: any): boolean;
  matchesDialog(dialog: any, filterId: number): boolean;
  resolveFolderForDialog(dialog: any, folders?: any[]): MaybePromise<Record<string, any>>;
  getDefaultFolder(): Record<string, any>;
  invalidate(): boolean;
  getStats(): Record<string, any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const filtersServiceDefinition = {
  token: DIALOG_FOLDERS,
  pluginId: 'svc.filters',
  visibility: 'trusted' as const,
  inject: ['app.chats', 'app.state', 'app.users', 'app.storage'] as string[],
  methods: [
    'getFolders', 'getFolder', 'getFolderTabOrder', 'getPinLimitType',
    'isArchived', 'matchesDialog', 'resolveFolderForDialog', 'getDefaultFolder',
    'invalidate', 'getStats', 'getManager', 'isAvailable'
  ] as const
};

declare module 'cordis' {
  interface Context {
    'dialog.folders': DialogFoldersService;
  }
}
