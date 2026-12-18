import type {BuiltinPlugin} from '../types';
import {appBridgePlugin} from '../services/appBridge';
import {SERVICE_PLUGINS} from './services';
import {markdownPlugin} from './markdown';
import {latexPlugin} from './latex';
import {a2uiPlugin} from './a2ui';

/** Built-in plugins loaded by the browser kernel at startup. */
export const BUILTIN_PLUGINS: BuiltinPlugin[] = [
  appBridgePlugin,
  ...SERVICE_PLUGINS,
  markdownPlugin,
  latexPlugin,
  a2uiPlugin
];

export {appBridgePlugin, SERVICE_PLUGINS, markdownPlugin, latexPlugin, a2uiPlugin};
export * from './services';
