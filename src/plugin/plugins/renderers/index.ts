import type {BuiltinPlugin} from '../../types';
import {codeHighlightPlugin} from './codeHighlight';
import {instantViewPlugin} from './instantView';
import {quotePlugin} from './quote';
import {placeholderPlugin} from './placeholder';

export const RENDERER_PLUGINS: BuiltinPlugin[] = [
  codeHighlightPlugin,
  instantViewPlugin,
  quotePlugin,
  placeholderPlugin
];

export {
  codeHighlightPlugin,
  instantViewPlugin,
  quotePlugin,
  placeholderPlugin
};
export * from './ids';
export {createCodeHighlightRenderer, sanitizeHighlightHtml} from './codeHighlight';
export {createInstantViewRenderer} from './instantView';
export {createQuoteRenderer} from './quote';
export {createPlaceholderRenderer} from './placeholder';
