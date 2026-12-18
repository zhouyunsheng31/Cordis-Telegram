import type {BuiltinPlugin} from '../../types';
import {storageServicePlugin} from './storage';
import {networkServicePlugin} from './network';
import {stateServicePlugin} from './state';
import {settingsServicePlugin} from './settings';
import {accountServicePlugin} from './account';
import {usersServicePlugin} from './users';
import {chatsServicePlugin} from './chats';
import {messagesServicePlugin} from './messages';
import {filesServicePlugin} from './files';

/** P1 built-in domain service provider plugins (all independently toggleable). */
export const SERVICE_PLUGINS: BuiltinPlugin[] = [
  storageServicePlugin,
  networkServicePlugin,
  stateServicePlugin,
  settingsServicePlugin,
  accountServicePlugin,
  usersServicePlugin,
  chatsServicePlugin,
  messagesServicePlugin,
  filesServicePlugin
];

export const SERVICE_PLUGIN_IDS = SERVICE_PLUGINS.map((plugin) => plugin.manifest.id);

export {
  storageServicePlugin,
  networkServicePlugin,
  stateServicePlugin,
  settingsServicePlugin,
  accountServicePlugin,
  usersServicePlugin,
  chatsServicePlugin,
  messagesServicePlugin,
  filesServicePlugin
};
