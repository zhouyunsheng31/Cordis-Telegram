import type {BuiltinPlugin} from '../../types';
import {DOMAIN_PLUGIN_IDS} from './ids';
import {mediaPlugin} from './media';
import {stickersPlugin} from './stickers';
import {searchPlugin} from './search';
import {storiesPlugin} from './stories';
import {callsPlugin} from './calls';
import {notificationsPlugin} from './notifications';
import {draftsPlugin} from './drafts';
import {filtersPlugin} from './filters';
import {contactsPlugin} from './contacts';
import {FINE_DOMAIN_PLUGINS} from './fine';
import {FINE_DOMAIN_PLUGIN_IDS} from './fineIds';
import {P5E_DOMAIN_PLUGINS} from './p5e';
import {P5E_DOMAIN_PLUGIN_IDS} from './p5eIds';

/** P3a built-in business-domain service provider plugins (independently toggleable). */
export const DOMAIN_PLUGINS: BuiltinPlugin[] = [
  mediaPlugin,
  stickersPlugin,
  searchPlugin,
  storiesPlugin,
  callsPlugin,
  notificationsPlugin,
  draftsPlugin,
  filtersPlugin,
  contactsPlugin
];

DOMAIN_PLUGINS.sort((left, right) =>
  DOMAIN_PLUGIN_IDS.indexOf(left.manifest.id as any) - DOMAIN_PLUGIN_IDS.indexOf(right.manifest.id as any)
);

export const DOMAIN_PLUGIN_LIST_IDS = DOMAIN_PLUGINS.map((plugin) => plugin.manifest.id);

export {
  DOMAIN_PLUGIN_IDS,
  mediaPlugin,
  stickersPlugin,
  searchPlugin,
  storiesPlugin,
  callsPlugin,
  notificationsPlugin,
  draftsPlugin,
  filtersPlugin,
  contactsPlugin
};

export {FINE_DOMAIN_PLUGINS, FINE_DOMAIN_PLUGIN_IDS};
export {P5E_DOMAIN_PLUGINS, P5E_DOMAIN_PLUGIN_IDS};
