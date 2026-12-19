import type {BuiltinPlugin} from '../types';
import {appBridgePlugin} from '../services/appBridge';
import {SERVICE_PLUGINS} from './services';
import {markdownPlugin} from './markdown';
import {latexPlugin} from './latex';
import {a2uiPlugin} from './a2ui';
import {RENDERER_PLUGINS, EXTRA_RENDERER_PLUGIN_IDS} from './renderers';
import {DOMAIN_PLUGINS, DOMAIN_PLUGIN_IDS, DOMAIN_PLUGIN_LIST_IDS, FINE_DOMAIN_PLUGINS, FINE_DOMAIN_PLUGIN_IDS, P5E_DOMAIN_PLUGINS, P5E_DOMAIN_PLUGIN_IDS} from './domains';
import {UI_PLUGINS, UI_PLUGIN_IDS} from './ui';

/** Built-in plugins loaded by the browser kernel at startup. */
export const BUILTIN_PLUGINS: BuiltinPlugin[] = [
  appBridgePlugin,
  ...SERVICE_PLUGINS,
  markdownPlugin,
  latexPlugin,
  a2uiPlugin,
  ...RENDERER_PLUGINS,
  ...DOMAIN_PLUGINS,
  ...FINE_DOMAIN_PLUGINS,
  ...P5E_DOMAIN_PLUGINS,
  ...UI_PLUGINS
];

export {
  appBridgePlugin,
  SERVICE_PLUGINS,
  markdownPlugin,
  latexPlugin,
  a2uiPlugin,
  RENDERER_PLUGINS,
  EXTRA_RENDERER_PLUGIN_IDS,
  DOMAIN_PLUGINS,
  DOMAIN_PLUGIN_IDS,
  DOMAIN_PLUGIN_LIST_IDS,
  FINE_DOMAIN_PLUGINS,
  FINE_DOMAIN_PLUGIN_IDS,
  P5E_DOMAIN_PLUGINS,
  P5E_DOMAIN_PLUGIN_IDS,
  UI_PLUGINS,
  UI_PLUGIN_IDS
};
export * from './services';
export * from './domains';
