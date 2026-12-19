/*
 * Host-side rendering of declarative UI schema returned by external plugins.
 * Reuses the P2a declarative renderer (allowlisted tags/attrs, textContent,
 * no HTML/CSS/DOM callbacks) after strict external schema validation.
 */

import {renderDeclarativeNode} from '../../ui/declarative';
import {validateDeclarativeSchema, type ValidateDeclarativeSchemaOptions} from '../../sdk/external/schema';
import type {ExternalRendererMatchRule} from '../../sdk/external/types';

export type ExternalSchemaActionHandler = (action: string, payload?: any) => void;

export function renderExternalSchemaNode(
  schema: any,
  options: {
    pluginId: string;
    slot?: string;
    contributionId?: string;
    onAction?: ExternalSchemaActionHandler;
    validation?: ValidateDeclarativeSchemaOptions;
  }
): Node | null {
  if(schema === null || schema === undefined) return null;
  validateDeclarativeSchema(schema, {allowHostComponents: false, ...(options.validation ?? {})});
  if(typeof document === 'undefined') return null;
  const contribution: any = {
    id: options.contributionId ?? 'external-card',
    slot: options.slot ?? 'external.card',
    pluginId: options.pluginId
  };
  const ctx = {hostComponents: {}};
  const dispatch = (action: string, payload?: any) => options.onAction?.(action, payload);
  const rendered = renderDeclarativeNode(schema, ctx, contribution, dispatch);
  if(rendered === null || rendered === undefined) return null;
  if(typeof Node !== 'undefined' && rendered instanceof Node) return rendered;
  if(typeof rendered === 'string' || typeof rendered === 'number') return document.createTextNode(String(rendered));
  return null;
}

export function createRendererMatcher(rule: ExternalRendererMatchRule): (text: string) => boolean {
  const prefix = typeof rule.textPrefix === 'string' ? rule.textPrefix : undefined;
  const includes = typeof rule.textIncludes === 'string' ? rule.textIncludes : undefined;
  return (text: string) => {
    if(typeof text !== 'string') return false;
    if(prefix !== undefined && !text.startsWith(prefix)) return false;
    if(includes !== undefined && !text.includes(includes)) return false;
    return true;
  };
}

export function describeRendererRule(rule: ExternalRendererMatchRule): string {
  const parts: string[] = [];
  if(rule.textPrefix !== undefined) parts.push(`prefix:${JSON.stringify(rule.textPrefix)}`);
  if(rule.textIncludes !== undefined) parts.push(`includes:${JSON.stringify(rule.textIncludes)}`);
  return parts.join(' & ') || '(empty)';
}
