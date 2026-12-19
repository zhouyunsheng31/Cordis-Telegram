import type {BuiltinPlugin} from '../types';
import {appBridgePlugin} from '../services/appBridge';
import {SERVICE_PLUGINS} from './services';
import {markdownPlugin} from './markdown';
import {latexPlugin} from './latex';
import {a2uiPlugin} from './a2ui';
import {UI_PLUGINS, UI_PLUGIN_IDS} from './ui';

/** Built-in plugins loaded by the browser kernel at startup. */
export const BUILTIN_PLUGINS: BuiltinPlugin[] = [
  appBridgePlugin,
  ...SERVICE_PLUGINS,
  markdownPlugin,
  latexPlugin,
  a2uiPlugin,
  ...UI_PLUGINS
];

export {appBridgePlugin, SERVICE_PLUGINS, markdownPlugin, latexPlugin, a2uiPlugin, UI_PLUGINS, UI_PLUGIN_IDS};
export * from './services';
