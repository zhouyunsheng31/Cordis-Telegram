/*
 * A2UI / Intelligent UI interactive card renderer plugin.
 *
 * Recognizes ```a2ui fenced blocks or JSON messages shaped like
 * `{"a2ui": {"version": "v1.0", "messages": [...]}}` and renders them as an
 * interactive surface (see catalog.ts for the supported subsets). Button
 * actions are emitted on the Cordis event bus as `tweb/a2ui-action` and —
 * when a render context with actions is available — sent back to the chat via
 * `actions.sendText` in the M0-compatible machine format. Structured
 * submissions and host (copy) actions are emitted separately for M2.
 */

import type {Context} from 'cordis';
import type {A2UIActionPayload, A2UIHostActionPayload} from '../../events';
import type {BuiltinPlugin, MessageRenderContext, MessageRenderer} from '../../types';
import {injectPluginStyle} from '../../pluginStyles';
import {
  BASIC_CATALOG,
  buildCatalogPromptSummary,
  CATALOG_ID,
  CATALOGS,
  getCatalogDefinition,
  INTELLIGENT_CATALOG_ID,
  INTELLIGENT_UI_CATALOG,
  isIntelligentCatalog,
  PROTOCOL_VERSION
} from './catalog';
import {parseA2UIPayload, type ParsedA2UI} from './protocol';
import {parseIntelligentEnvelope, TRUSTED_HTML_BOT_IDS, type IntelligentEnvelope} from './envelope';
import {createEnvelopeController} from './envelopeView';
import {HTML_SANDBOX_CSP} from './htmlBlock';
import type {SourceCache} from './m2Source';
import {A2UISurface, type HostActionPayload} from './surface';
import type {StructuredSubmission} from './stateStore';

export type A2UISurfaceSummary = {
  surfaceId: string;
  catalogId: string | null;
  messageId?: string;
  dataModel: any;
  components: number;
  draftModel?: any;
  lastSubmittedModel?: any;
  submissions?: number;
};

export function formatA2UIActionMessage(payload: A2UIActionPayload): string {
  let context = '';
  try {
    context = JSON.stringify(payload.context ?? {});
  } catch {
    context = '{}';
  }
  return `[A2UI:${payload.surfaceId}] ${payload.name} ${context}`;
}

const STYLE = `
.tweb-plugin-message[data-plugin-renderer="a2ui"] { white-space: normal; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-surface { width: 100%; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome { display: flex; align-items: center; gap: 7px; min-width: 0; padding: 0 4px; color: #707579; font-size: 11px; line-height: 1; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-mark { color: var(--primary-color, #3390ec); font-weight: 700; letter-spacing: .03em; font-size: 10.5px; flex: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome__id { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(127,127,127,.14); color: inherit; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome__live { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; flex: none; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 9.5px; color: #707579; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-chrome__live i { width: 5px; height: 5px; border-radius: 50%; background: #4dcd5e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-root { min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-col { display: flex; flex-direction: column; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row { display: flex; align-items: center; flex-wrap: wrap; min-width: 0; row-gap: 6px; gap: 6px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--start { justify-content: flex-start; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--center { justify-content: center; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--between { justify-content: space-between; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-row--end { justify-content: flex-end; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-card { min-width: 0; padding: 12px; border-radius: 12px; background: rgba(127,127,127,.1); color: inherit; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-card--soft { background: rgba(127,127,127,.06); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-heading { margin: 0; color: inherit; font-weight: 650; line-height: 1.28; overflow-wrap: anywhere; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] h1.a2ui-heading { font-size: 20px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] h2.a2ui-heading { font-size: 17px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] h3.a2ui-heading { font-size: 15px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text { color: inherit; font-size: 13.5px; line-height: 1.5; overflow-wrap: anywhere; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--caption { font-size: 12px; line-height: 1.45; opacity: .78; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--bold { font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 1.6; white-space: pre-wrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--muted { opacity: .78; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--accent { color: var(--primary-color, #3390ec); font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--success { color: #4dcd5e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--warning { color: #c98a00; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-text--danger { color: #d9463e; font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge { display: inline-flex; align-items: center; flex: none; min-height: 21px; padding: 2px 8px; border-radius: 99px; background: rgba(127,127,127,.14); color: inherit; font-size: 11px; font-weight: 600; line-height: 1.2; white-space: nowrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--accent { background: rgba(51,144,236,.15); color: #3390ec; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--success { background: rgba(77,205,94,.16); color: #2eaa44; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--warning { background: rgba(230,161,0,.16); color: #c98a00; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-badge--danger { background: rgba(229,83,75,.15); color: #d9463e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn { min-height: 34px; padding: 0 14px; border-radius: 10px; border: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-family: inherit; font-size: 13px; font-weight: 600; line-height: 1.2; white-space: nowrap; cursor: pointer; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn:disabled { opacity: .5; cursor: default; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--primary { color: #fff; background: var(--primary-color, #3390ec); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--tonal { color: inherit; background: rgba(127,127,127,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--text { color: var(--primary-color, #3390ec); background: transparent; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-btn--danger { color: #d9463e; background: rgba(229,83,75,.14); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-field__label { font-size: 11.5px; font-weight: 600; opacity: .78; padding-left: 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-input { width: 100%; box-sizing: border-box; height: 38px; padding: 0 12px; border-radius: 10px; border: 1.5px solid rgba(127,127,127,.4); background: transparent; color: inherit; font-family: inherit; font-size: 14px; outline: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-input:focus { border-color: var(--primary-color, #3390ec); box-shadow: 0 0 0 3px rgba(51,144,236,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-divider { height: 1px; width: 100%; background: rgba(127,127,127,.32); margin: 1px 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; opacity: .85; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__label { font-weight: 600; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__track { height: 5px; border-radius: 99px; background: rgba(127,127,127,.18); overflow: hidden; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-progress__fill { height: 100%; border-radius: inherit; background: var(--primary-color, #3390ec); transition: width .28s ease; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .a2ui-error { display: flex; align-items: flex-start; gap: 6px; padding: 10px 12px; border-radius: 10px; background: rgba(229,83,75,.14); color: #d9463e; font-size: 12.5px; line-height: 1.45; }
/* ---- M1 Intelligent UI layer (Solid + Ark UI headless controls) ---- */
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-root { display: flex; flex-direction: column; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-loading { color: #707579; font-size: 12px; padding: 8px 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-control { min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-field { gap: 5px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-input { width: 100%; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 2px 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 12.5px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__label { font-weight: 600; opacity: .86; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__value { font-variant-numeric: tabular-nums; color: var(--primary-color, #3390ec); font-weight: 650; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__control { position: relative; display: flex; align-items: center; height: 28px; touch-action: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__track { position: relative; width: 100%; height: 6px; border-radius: 99px; background: rgba(127,127,127,.22); overflow: hidden; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__range { height: 100%; border-radius: inherit; background: var(--primary-color, #3390ec); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__thumb { width: 22px; height: 22px; border-radius: 50%; background: #fff; border: 2px solid var(--primary-color, #3390ec); box-shadow: 0 1px 4px rgba(0,0,0,.25); display: inline-flex; align-items: center; justify-content: center; cursor: grab; outline: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__thumb:focus-visible { box-shadow: 0 0 0 4px rgba(51,144,236,.25); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-slider__thumb-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--primary-color, #3390ec); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__label, .tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__label { font-size: 11.5px; font-weight: 600; opacity: .78; padding-left: 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__items { display: flex; flex-wrap: wrap; gap: 4px; padding: 3px; border-radius: 11px; background: rgba(127,127,127,.13); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__item { position: relative; flex: 1 1 0; min-width: 44px; min-height: 32px; padding: 0 10px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; font-size: 12.5px; font-weight: 600; cursor: pointer; color: inherit; user-select: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__item[data-state="checked"], .tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__item[data-checked] { background: #fff; color: var(--primary-color, #3390ec); box-shadow: 0 1px 3px rgba(0,0,0,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__item:focus-within { box-shadow: 0 0 0 2px rgba(51,144,236,.3); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-seg__control { display: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__control { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__input { flex: 1 1 auto; min-width: 0; width: auto; height: 36px; padding: 0 10px; border-radius: 9px; border: 1.5px solid rgba(127,127,127,.4); background: transparent; color: inherit; font-family: inherit; font-size: 14px; font-variant-numeric: tabular-nums; outline: none; box-sizing: border-box; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__input:focus { border-color: var(--primary-color, #3390ec); box-shadow: 0 0 0 3px rgba(51,144,236,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__unit { font-size: 12px; opacity: .72; flex: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__btn { width: 34px; height: 34px; flex: none; border-radius: 9px; border: none; background: rgba(127,127,127,.16); color: inherit; font-size: 18px; line-height: 1; cursor: pointer; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-number__btn:disabled { opacity: .4; cursor: default; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 12px; border-radius: 12px; background: rgba(127,127,127,.09); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__title { font-size: 11.5px; font-weight: 600; opacity: .72; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__head { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__total { font-size: 20px; font-weight: 700; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__status { font-size: 12.5px; font-weight: 600; color: #2eaa44; font-variant-numeric: tabular-nums; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget--over { background: rgba(229,83,75,.09); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget--over .iui-budget__status { color: #d9463e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__bar { height: 7px; border-radius: 99px; background: rgba(127,127,127,.18); overflow: hidden; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__fill { height: 100%; border-radius: inherit; background: #2eaa44; transition: width .18s ease; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget--over .iui-budget__fill { background: #d9463e; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__items { display: flex; flex-direction: column; gap: 3px; padding-top: 2px; border-top: 1px solid rgba(127,127,127,.16); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__item { display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; opacity: .82; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__item-label { font-weight: 600; flex: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__item-detail { opacity: .72; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-budget__item-cost { font-variant-numeric: tabular-nums; flex: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table-wrap { overflow-x: auto; max-width: 100%; border-radius: 10px; border: 1px solid rgba(127,127,127,.2); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__caption { text-align: left; padding: 8px 10px 4px; font-size: 11.5px; font-weight: 600; opacity: .72; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__th { text-align: left; font-weight: 600; font-size: 11.5px; opacity: .78; padding: 8px 10px; border-bottom: 1px solid rgba(127,127,127,.22); white-space: nowrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__td { padding: 8px 10px; border-bottom: 1px solid rgba(127,127,127,.12); vertical-align: top; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__row:last-child .iui-table__td { border-bottom: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__cell--center { text-align: center; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__cell--end { text-align: right; font-variant-numeric: tabular-nums; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-table__empty { padding: 12px 10px; text-align: center; opacity: .65; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__title { font-size: 13.5px; font-weight: 650; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__count { font-size: 11.5px; opacity: .72; font-variant-numeric: tabular-nums; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__items { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__item { display: flex; align-items: flex-start; gap: 8px; padding: 8px 9px; border-radius: 10px; background: rgba(127,127,127,.08); min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__checkbox { width: 18px; height: 18px; margin: 2px 0 0; flex: none; accent-color: var(--primary-color, #3390ec); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__title-input { width: 100%; box-sizing: border-box; border: none; background: transparent; color: inherit; font-family: inherit; font-size: 13.5px; line-height: 1.4; padding: 1px 2px; outline: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__title-input:focus { background: rgba(127,127,127,.12); border-radius: 5px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__title-input--done { text-decoration: line-through; opacity: .58; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__sub { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__date { height: 26px; padding: 0 6px; border-radius: 7px; border: 1px solid rgba(127,127,127,.28); background: transparent; color: inherit; font-family: inherit; font-size: 11.5px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__date-hint { font-size: 11px; opacity: .68; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__note-input { flex: 1 1 100px; min-width: 0; height: 26px; padding: 0 7px; border-radius: 7px; border: 1px solid rgba(127,127,127,.24); background: transparent; color: inherit; font-family: inherit; font-size: 11.5px; outline: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__remove { flex: none; width: 26px; height: 26px; border: none; border-radius: 7px; background: transparent; color: #d9463e; font-size: 17px; line-height: 1; cursor: pointer; opacity: .75; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__remove:hover { background: rgba(229,83,75,.12); opacity: 1; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__empty { padding: 10px 4px; text-align: center; font-size: 12px; opacity: .6; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__add { display: flex; gap: 6px; align-items: center; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__add-input { flex: 1 1 auto; min-width: 0; height: 36px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-list__add-btn { flex: none; min-height: 36px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-ark-loading { font-size: 12px; opacity: .6; padding: 6px 2px; }
/* ---- M1-H mixed envelope + free HTML sandbox + Repeat ---- */
.tweb-plugin-message[data-plugin-renderer="a2ui"] .intelligent-ui-envelope { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block { min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__title { font-size: 12px; font-weight: 650; opacity: .78; margin: 0 2px 4px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__fallback { font-size: 11.5px; line-height: 1.45; opacity: .7; margin-top: 5px; padding: 0 2px; overflow-wrap: anywhere; white-space: pre-wrap; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block--unknown, .tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-block { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-block__title { font-size: 12px; font-weight: 650; opacity: .8; padding: 0 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-frame { width: 100%; border: 0; border-radius: 10px; background: rgba(127,127,127,.06); display: block; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-gate { display: flex; flex-direction: column; gap: 7px; padding: 10px 12px; border-radius: 10px; background: rgba(230,161,0,.12); color: inherit; font-size: 12px; line-height: 1.45; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-gate__note { font-weight: 600; color: #c98a00; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-gate__summary { opacity: .82; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-gate__run { align-self: flex-start; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-block__status { min-height: 0; font-size: 11px; opacity: .75; padding: 0 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-block__status:empty { display: none; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-confirm { display: flex; flex-direction: column; gap: 7px; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(51,144,236,.35); background: rgba(51,144,236,.08); font-size: 12px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-confirm__title { font-weight: 650; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-confirm__summary { opacity: .86; overflow-wrap: anywhere; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-confirm__preview { margin: 0; padding: 6px 8px; border-radius: 8px; background: rgba(127,127,127,.12); font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow: auto; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-html-confirm__actions { display: flex; justify-content: flex-end; gap: 6px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown { font-size: 13.5px; line-height: 1.5; overflow-wrap: anywhere; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-paragraph { margin: 0 0 4px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-paragraph:last-child { margin-bottom: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-heading { margin: 4px 0 2px; font-weight: 700; line-height: 1.25; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-pre { margin: 4px 0; padding: 6px 8px; border-radius: 6px; overflow-x: auto; background: rgba(127,127,127,.16); font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-code { padding: 1px 4px; border-radius: 4px; background: rgba(127,127,127,.18); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .92em; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-quote { margin: 4px 0; padding: 2px 8px; border-left: 3px solid rgba(127,127,127,.5); }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-list { margin: 4px 0; padding-left: 20px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-link { color: #2f7fe0; text-decoration: underline; word-break: break-word; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown .tweb-md-table-wrap { overflow-x: auto; margin: 4px 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown table { border-collapse: collapse; width: 100%; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown th, .tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block__markdown td { border: 1px solid rgba(127,127,127,.35); padding: 3px 6px; text-align: left; vertical-align: top; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-repeat { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-repeat__item { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-repeat__empty { font-size: 12px; opacity: .62; padding: 6px 2px; }
.tweb-plugin-message[data-plugin-renderer="a2ui"] .iui-block--a2ui .a2ui-mount { min-width: 0; }
`;

export function createA2UIRenderer(
  config: Record<string, any> = {},
  hooks: {
    onSurfaceCreated?: (surface: A2UISurface, renderContext: MessageRenderContext) => void;
    onSurfaceDisposed?: (surface: A2UISurface) => void;
    onAction?: (payload: A2UIActionPayload, renderContext: MessageRenderContext) => void;
    onSubmission?: (submission: StructuredSubmission, renderContext: MessageRenderContext) => void;
    onHostAction?: (payload: A2UIHostActionPayload, renderContext: MessageRenderContext) => void;
    onIntelligentAction?: (payload: Record<string, any>, renderContext: MessageRenderContext) => void;
    getAccountId?: () => any;
  } = {}
): MessageRenderer {
  const sendActionAsMessage = config.sendActionAsMessage !== false;
  const sourceCache: SourceCache = new Map();
  let cachedText: string | undefined;
  let cachedMode: 'none' | 'legacy' | 'envelope' = 'none';
  let cachedParsed: ParsedA2UI | null = null;
  let cachedEnvelope: IntelligentEnvelope | null = null;

  const refreshCache = (text: string): 'none' | 'legacy' | 'envelope' => {
    if(text !== cachedText) {
      cachedText = text;
      let envelope: IntelligentEnvelope | null = null;
      try {
        envelope = parseIntelligentEnvelope(text);
      } catch {
        envelope = null;
      }
      if(envelope) {
        cachedEnvelope = envelope;
        cachedParsed = null;
        cachedMode = 'envelope';
      } else {
        cachedEnvelope = null;
        cachedParsed = parseA2UIPayload(text);
        cachedMode = cachedParsed ? 'legacy' : 'none';
      }
    }
    return cachedMode;
  };

  const renderEnvelope = (renderContext: MessageRenderContext, envelope: IntelligentEnvelope) => {
    const container = document.createElement('div');
    container.className = 'a2ui-mount intelligent-ui-mount';
    const trustedHtmlBotIds = Array.isArray(config.trustedHtmlBotIds) ? config.trustedHtmlBotIds : undefined;
    const handle = createEnvelopeController(renderContext, envelope, hooks, {
      sendActionAsMessage,
      trustedHtmlBotIds,
      sourceCache,
      fetchTimeoutMs: typeof config.fetchTimeoutMs === 'number' ? config.fetchTimeoutMs : undefined,
      sseReconnectBaseMs: typeof config.sseReconnectBaseMs === 'number' ? config.sseReconnectBaseMs : undefined,
      sseReconnectMaxMs: typeof config.sseReconnectMaxMs === 'number' ? config.sseReconnectMaxMs : undefined,
      fetchImpl: typeof config.fetchImpl === 'function' ? config.fetchImpl : undefined
    });
    container.appendChild(handle.node);
    return {
      node: container,
      update: (nextContext: MessageRenderContext) => {
        let next: IntelligentEnvelope | null = null;
        try {
          next = parseIntelligentEnvelope(nextContext.text);
        } catch {
          next = null;
        }
        if(!next) return false;
        if(next.id !== handle.getCurrentEnvelope().id) return false;
        return handle.update(nextContext, next);
      },
      dispose: () => {
        handle.dispose();
        container.replaceChildren();
      }
    };
  };

  return {
    id: 'a2ui',
    title: 'A2UI / Intelligent UI',
    pluginId: 'a2ui',
    priority: typeof config.priority === 'number' ? config.priority : 100,
    match: (renderContext) => refreshCache(renderContext.text) !== 'none',
    render: (renderContext) => {
      const mode = refreshCache(renderContext.text);
      if(mode === 'envelope' && cachedEnvelope) return renderEnvelope(renderContext, cachedEnvelope);
      if(mode !== 'legacy' || !cachedParsed) return undefined;
      const parsed = cachedParsed;

      const container = document.createElement('div');
      container.className = 'a2ui-mount';
      const message = renderContext.message;

      let surface: A2UISurface;
      surface = new A2UISurface({
        parsed,
        messageId: renderContext.messageId,
        peerId: renderContext.peerId ?? message?.peerId,
        mid: renderContext.mid ?? message?.mid,
        container,
        catalog: getCatalogDefinition(parsed.catalogId) ?? (isIntelligentCatalog(parsed.catalogId) ? INTELLIGENT_UI_CATALOG : undefined) ?? undefined,
        onAction: (currentSurface, name, context, meta) => {
          const capture: StructuredSubmission | undefined = meta?.submission;
          const payload: A2UIActionPayload = {
            surfaceId: currentSurface.surfaceId,
            catalogId: currentSurface.catalogId,
            name,
            context,
            origin: String(meta?.origin ?? 'user'),
            messageId: renderContext.messageId,
            submissionId: capture?.submissionId,
            submittedAt: capture?.at,
            version: capture?.version,
            snapshot: capture?.snapshot,
            submission: capture
          };
          hooks.onAction?.(payload, renderContext);
          if(sendActionAsMessage && renderContext.actions?.sendText) {
            void Promise.resolve(renderContext.actions.sendText(
              formatA2UIActionMessage(payload),
              {source: 'a2ui', surfaceId: payload.surfaceId, action: name, context}
            )).catch(() => false);
          }
          return {ok: true, emit: true, name, context, submissionId: payload.submissionId};
        },
        onSubmission: (submission) => {
          hooks.onSubmission?.(submission, renderContext);
        },
        onHostAction: (payload) => {
          hooks.onHostAction?.(payload, renderContext);
        }
      });

      hooks.onSurfaceCreated?.(surface, renderContext);

      return {
        node: container,
        update: (nextContext: MessageRenderContext) => {
          const nextMode = refreshCache(nextContext.text);
          if(nextMode !== 'legacy' || !cachedParsed) return false;
          const nextParsed = cachedParsed;
          if(nextParsed.surfaceId !== surface.surfaceId) return false;
          const nextCatalog = nextParsed.catalogId || surface.catalogId;
          if(isIntelligentCatalog(nextCatalog) !== surface.intelligent) return false;
          if(nextParsed.raw === surface.parsed.raw) return true;
          surface.applyParsed(nextParsed);
          return true;
        },
        dispose: () => {
          hooks.onSurfaceDisposed?.(surface);
          surface.dispose();
          container.replaceChildren();
        }
      };
    }
  };
}

export function apply(ctx: Context, config: Record<string, any> = {}): void {
  injectPluginStyle(ctx, 'a2ui', STYLE);

  const surfaces = new Map<string, A2UISurface>();
  const surfaceKeys = new WeakMap<A2UISurface, string>();
  const keyOf = (surfaceId: string, messageId?: string) => `${messageId ?? 'message'}:${surfaceId}`;
  const keyForSurface = (surface: A2UISurface) => surface.messageId !== undefined ?
    keyOf(surface.surfaceId, surface.messageId) :
    `#${surface.instanceId}:${surface.surfaceId}`;

  const service = {
    protocolVersion: PROTOCOL_VERSION,
    catalogId: CATALOG_ID,
    catalog: BASIC_CATALOG,
    catalogs: CATALOGS,
    intelligentCatalogId: INTELLIGENT_CATALOG_ID,
    intelligentCatalog: INTELLIGENT_UI_CATALOG,
    promptSummary: buildCatalogPromptSummary(INTELLIGENT_CATALOG_ID),
    buildPromptSummary(catalogId?: string) {
      return buildCatalogPromptSummary(catalogId ?? INTELLIGENT_CATALOG_ID);
    },
    getCatalog(catalogId: string) {
      return getCatalogDefinition(catalogId);
    },
    parse: parseA2UIPayload,
    parseEnvelope: parseIntelligentEnvelope,
    htmlSandboxCsp: HTML_SANDBOX_CSP,
    trustedHtmlBotIds: TRUSTED_HTML_BOT_IDS,
    listSurfaces(): A2UISurfaceSummary[] {
      return [...surfaces.values()].map((surface) => ({
        surfaceId: surface.surfaceId,
        catalogId: surface.catalogId,
        messageId: surface.messageId,
        dataModel: surface.dataModel,
        components: surface.components.size,
        draftModel: surface.dataModel,
        lastSubmittedModel: surface.lastSubmittedModel
      }));
    },
    getSurface(surfaceId: string, messageId?: string): A2UISurface | undefined {
      if(messageId !== undefined) return surfaces.get(keyOf(surfaceId, messageId));
      for(const surface of surfaces.values()) {
        if(surface.surfaceId === surfaceId) return surface;
      }
      return undefined;
    },
    updateSurfaceData(surfaceId: string, patch: Record<string, any>, messageId?: string): boolean {
      const surface = service.getSurface(surfaceId, messageId);
      if(!surface || !patch || typeof patch !== 'object') return false;
      surface.update(patch);
      return true;
    },
    triggerSurfaceAction(
      surfaceId: string,
      name: string,
      context: Record<string, any> = {},
      messageId?: string
    ) {
      const surface = service.getSurface(surfaceId, messageId);
      if(!surface) return {ok: false, emit: false, reason: 'surface-not-found'};
      return surface.triggerAction(name, context, {origin: 'plugin'});
    },
    listSubmissions(surfaceId?: string, messageId?: string): StructuredSubmission[] {
      if(surfaceId !== undefined) {
        const surface = service.getSurface(surfaceId, messageId);
        return surface ? [...surface.submissions] : [];
      }
      return [...surfaces.values()].flatMap((surface) => surface.submissions);
    },
    getLastSubmission(surfaceId: string, messageId?: string): StructuredSubmission | null {
      return service.getSurface(surfaceId, messageId)?.lastSubmission ?? null;
    },
    listHostEvents(surfaceId?: string, messageId?: string): HostActionPayload[] {
      if(surfaceId !== undefined) {
        const surface = service.getSurface(surfaceId, messageId);
        return surface ? [...surface.hostEvents] : [];
      }
      return [...surfaces.values()].flatMap((surface) => surface.hostEvents);
    }
  };

  (ctx as any).provide('a2ui', service);

  const renderers = ctx.get('messageRenderers');
  if(!renderers) throw new Error('a2ui: messageRenderers service is missing');

  const renderer = createA2UIRenderer(config, {
    onSurfaceCreated: (surface) => {
      const key = keyForSurface(surface);
      surfaceKeys.set(surface, key);
      surfaces.set(key, surface);
    },
    onSurfaceDisposed: (surface) => {
      const key = surfaceKeys.get(surface) ?? keyForSurface(surface);
      if(surfaces.get(key) === surface) surfaces.delete(key);
      surfaceKeys.delete(surface);
    },
    onAction: (payload) => {
      ctx.emit('tweb/a2ui-action', payload);
      ctx.emit('session/a2ui-action', payload);
    },
    onSubmission: (submission) => {
      ctx.emit('tweb/intelligent-ui-submission', submission);
      ctx.emit('session/intelligent-ui-submission', submission);
    },
    onHostAction: (payload) => {
      ctx.emit('tweb/intelligent-ui-host-action', payload);
      ctx.emit('session/intelligent-ui-host-action', payload);
    },
    onIntelligentAction: (payload) => {
      ctx.emit('tweb/intelligent-ui-action', payload as any);
      ctx.emit('session/intelligent-ui-action', payload as any);
    },
    getAccountId: () => {
      try {
        const account = (ctx as any).get?.('app.account');
        const id = account?.getMyId?.();
        if(id !== undefined && id !== null && id !== '') return id;
      } catch {}
      try {
        const root = (ctx as any).get?.('app.rootScope');
        const id = root?.myId ?? root?.getMyId?.();
        if(id !== undefined && id !== null && id !== '') return id;
      } catch {}
      return undefined;
    }
  });

  ctx.effect(() => renderers.register(renderer), 'a2ui:renderer');
  ctx.effect(() => () => {
    for(const surface of surfaces.values()) {
      try { surface.dispose(); } catch {}
    }
    surfaces.clear();
  }, 'a2ui:surfaces');
}

export const manifest = {
  id: 'a2ui',
  name: 'A2UI / Intelligent UI 交互卡片渲染',
  version: '0.4.0',
  description: '识别旧 ```a2ui/{"a2ui":…} 交互卡片与 Intelligent UI 混排外层（markdown / 沙箱 HTML / A2UI 块）；支持 Slider/SegmentedControl/NumberField/BudgetSummary/Table/List/Repeat、@expr/visible/@item/@index、HTML CSP 沙箱与提交确认。',
  inject: ['messageRenderers'],
  order: 30,
  visibility: 'external' as const,
  provides: ['a2ui'],
  tags: ['message-renderer', 'a2ui', 'intelligent-ui', 'interactive'],
  defaultConfig: {priority: 100, sendActionAsMessage: true, trustedHtmlBotIds: [...TRUSTED_HTML_BOT_IDS]}
};

export const a2uiPlugin: BuiltinPlugin = {
  manifest,
  component: {name: 'a2ui', inject: manifest.inject, apply},
  defaultConfig: manifest.defaultConfig
};
