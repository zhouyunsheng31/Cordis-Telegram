/*
 * Service Definition: files (`app.files`).
 *
 * Upload/download facade over apiFileManager plus document lookup helpers from
 * appDocsManager. All operations stay lazy and never touch the network by
 * themselves.
 */

import type {MaybePromise} from './common';

export const APP_FILES = 'app.files' as const;

export interface FilesService {
  download(options: Record<string, any>): MaybePromise<any>;
  downloadMedia(options: Record<string, any>): MaybePromise<any>;
  downloadMediaURL(options: Record<string, any>): MaybePromise<any>;
  upload(options: Record<string, any>): MaybePromise<any>;
  getDownload(reference: any): any;
  getUpload(reference: any): any;
  cancelDownload(reference: any): any;
  isDownloading(reference: any): boolean;
  getDoc(docId: any): MaybePromise<any>;
  saveDoc(doc: any): MaybePromise<any>;
  getManager(): any;
  isAvailable(): boolean;
}

export const filesServiceDefinition = {
  token: APP_FILES,
  pluginId: 'svc.files',
  visibility: 'trusted' as const,
  inject: ['app.network', 'app.storage'] as string[],
  methods: ['download', 'downloadMedia', 'downloadMediaURL', 'upload', 'getDownload', 'getUpload', 'cancelDownload', 'isDownloading', 'getDoc', 'saveDoc', 'getManager', 'isAvailable'] as const
};

declare module 'cordis' {
  interface Context {
    'app.files': FilesService;
  }
}
