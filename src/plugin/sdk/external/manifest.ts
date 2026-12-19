/*
 * P2b external plugin manifest validation / normalization.
 *
 * Trust level is never taken from the manifest: fields such as visibility,
 * trust, grant or grantedVisibility are rejected. `runtime` must be `quickjs`;
 * a manifest asking for `native` (or anything else) is refused. Declarations
 * are closed and bounded so a malformed manifest fails before anything runs.
 */

import {isValidRange, isValidVersion, satisfiesVersionRange} from '../../semver';
import {ExternalRuntimeError} from './errors';
import {isJsonValue, isPlainObject, stringifyWithLimit, utf8ByteLength} from './json';
import {
  checkPermissionName,
  requiredPermissionForUISlot
} from './permissions';
import {DECLARATIVE_ALLOWED_HOST_COMPONENTS, validateDeclarativeSchema} from './schema';
import {
  EXTERNAL_PLUGIN_RUNTIME,
  EXTERNAL_PLUGIN_SCHEMA_VERSION
} from './types';
import type {
  ExternalCommandContribution,
  ExternalPluginContributes,
  ExternalPluginManifest,
  ExternalRendererContribution,
  ExternalRendererMatchRule,
  ExternalSettingsContribution,
  ExternalSettingsField
} from './types';
import type {UISlotManifestContribution} from '../../ui/types';

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const CONTRIBUTION_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const ENTRY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_LIST_ITEMS = 24;
const MAX_CONFIG_BYTES = 16 * 1024;

const ALLOWED_MANIFEST_KEYS = new Set([
  'schemaVersion', 'id', 'name', 'version', 'apiVersion', 'runtime', 'entry',
  'description', 'author', 'license', 'homepage', 'publisherKeyId',
  'contributes', 'permissions', 'optionalPermissions', 'defaultConfig', 'configSchema'
]);

const TRUST_FIELD_KEYS = new Set([
  'visibility', 'trust', 'trusted', 'grantedVisibility', 'grant', 'grants',
  'internal', 'trustedLevel', 'runtimeLevel'
]);

function invalid(message: string, details?: Record<string, any>): never {
  throw new ExternalRuntimeError('E_MANIFEST_INVALID', message, details);
}

function checkString(value: any, field: string, maxLength: number, minLength = 0): string {
  if(typeof value !== 'string') invalid(`manifest.${field} must be a string`);
  if(value.length < minLength) invalid(`manifest.${field} is required`);
  if(value.length > maxLength) invalid(`manifest.${field} exceeds ${maxLength} characters`);
  return value;
}

function normalizePermissionList(raw: any, field: string): string[] {
  if(raw === undefined || raw === null) return [];
  if(!Array.isArray(raw)) invalid(`manifest.${field} must be an array of capability strings`);
  if(raw.length > MAX_LIST_ITEMS) invalid(`manifest.${field} has too many entries (max ${MAX_LIST_ITEMS})`);
  const result: string[] = [];
  const seen = new Set<string>();
  for(const item of raw) {
    if(typeof item !== 'string') invalid(`manifest.${field} entries must be strings`);
    const check = checkPermissionName(item);
    if(!check.allowed) {
      const code = check.code === 'E_PERMISSION_FORBIDDEN' ? 'E_PERMISSION_FORBIDDEN' : 'E_MANIFEST_INVALID';
      throw new ExternalRuntimeError(code, `manifest.${field}: ${check.reason}`, {
        permission: item,
        code: check.code
      });
    }
    if(seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

function validateCommands(raw: any): ExternalCommandContribution[] {
  if(raw === undefined) return [];
  if(!Array.isArray(raw)) invalid('manifest.contributes.commands must be an array');
  if(raw.length > 16) invalid('manifest.contributes.commands has too many entries (max 16)');
  const seen = new Set<string>();
  return raw.map((item, index) => {
    if(!isPlainObject(item)) invalid(`manifest.contributes.commands[${index}] must be an object`);
    const id = checkString(item.id, `contributes.commands[${index}].id`, 64, 1);
    if(!CONTRIBUTION_ID_RE.test(id)) invalid(`manifest.contributes.commands[${index}].id "${id}" is invalid`);
    if(seen.has(id)) invalid(`duplicate command id "${id}" in manifest.contributes.commands`);
    seen.add(id);
    const title = checkString(item.title, `contributes.commands[${index}].title`, 80, 1);
    const input = item.input === undefined ? 'none' : item.input;
    if(input !== 'none' && input !== 'selection') {
      invalid(`manifest.contributes.commands[${index}].input must be "none" or "selection"`);
    }
    const command: ExternalCommandContribution = {id, title, input};
    if(item.description !== undefined) {
      command.description = checkString(item.description, `contributes.commands[${index}].description`, 240);
    }
    return command;
  });
}

function validateRendererMatch(raw: any, index: number): ExternalRendererMatchRule {
  if(!isPlainObject(raw)) invalid(`manifest.contributes.renderers[${index}].match must be an object`);
  const allowed = new Set(['textPrefix', 'textIncludes']);
  for(const key of Object.keys(raw)) {
    if(key === 'regex' || key === 'regexFlags') {
      invalid(`manifest.contributes.renderers[${index}].match.regex is not supported in v0 (host-side regex could block the UI; use textPrefix/textIncludes)`);
    }
    if(!allowed.has(key)) invalid(`manifest.contributes.renderers[${index}].match.${key} is not supported`);
  }
  const rule: ExternalRendererMatchRule = {};
  let hasMatcher = false;
  if(raw.textPrefix !== undefined) {
    rule.textPrefix = checkString(raw.textPrefix, `contributes.renderers[${index}].match.textPrefix`, 128, 1);
    hasMatcher = true;
  }
  if(raw.textIncludes !== undefined) {
    rule.textIncludes = checkString(raw.textIncludes, `contributes.renderers[${index}].match.textIncludes`, 128, 1);
    hasMatcher = true;
  }
  if(!hasMatcher) invalid(`manifest.contributes.renderers[${index}].match needs textPrefix or textIncludes`);
  return rule;
}

function validateRenderers(raw: any): ExternalRendererContribution[] {
  if(raw === undefined) return [];
  if(!Array.isArray(raw)) invalid('manifest.contributes.renderers must be an array');
  if(raw.length > 8) invalid('manifest.contributes.renderers has too many entries (max 8)');
  const seen = new Set<string>();
  return raw.map((item, index) => {
    if(!isPlainObject(item)) invalid(`manifest.contributes.renderers[${index}] must be an object`);
    const id = checkString(item.id, `contributes.renderers[${index}].id`, 64, 1);
    if(!CONTRIBUTION_ID_RE.test(id)) invalid(`manifest.contributes.renderers[${index}].id "${id}" is invalid`);
    if(seen.has(id)) invalid(`duplicate renderer id "${id}" in manifest.contributes.renderers`);
    seen.add(id);
    const renderer: ExternalRendererContribution = {
      id,
      match: validateRendererMatch(item.match, index)
    };
    if(item.title !== undefined) renderer.title = checkString(item.title, `contributes.renderers[${index}].title`, 80);
    if(item.priority !== undefined) {
      if(typeof item.priority !== 'number' || !Number.isFinite(item.priority) || item.priority < -1000 || item.priority > 1000) {
        invalid(`manifest.contributes.renderers[${index}].priority must be a finite number between -1000 and 1000`);
      }
      renderer.priority = item.priority;
    }
    return renderer;
  });
}

function schemaContainsHostNode(node: any): boolean {
  if(!node || typeof node !== 'object') return false;
  if(node.type === 'host') return true;
  if(Array.isArray(node.children)) {
    for(const child of node.children) {
      if(schemaContainsHostNode(child)) return true;
    }
  }
  return false;
}

function validateUIContributions(raw: any): UISlotManifestContribution[] {
  if(raw === undefined) return [];
  if(!Array.isArray(raw)) invalid('manifest.contributes.ui must be an array');
  if(raw.length > 16) invalid('manifest.contributes.ui has too many entries (max 16)');
  const seen = new Set<string>();
  return raw.map((item, index) => {
    if(!isPlainObject(item)) invalid(`manifest.contributes.ui[${index}] must be an object`);
    if('render' in item || typeof item.render === 'function' || 'tokens' in item || typeof item.tokens === 'function') {
      invalid(`manifest.contributes.ui[${index}] must be declarative schema/data; native callbacks are not allowed`);
    }
    const id = checkString(item.id, `contributes.ui[${index}].id`, 64, 1);
    if(!CONTRIBUTION_ID_RE.test(id)) invalid(`manifest.contributes.ui[${index}].id "${id}" is invalid`);
    const slot = checkString(item.slot, `contributes.ui[${index}].slot`, 64, 1);
    if(!requiredPermissionForUISlot(slot)) {
      invalid(`manifest.contributes.ui[${index}].slot "${slot}" is not an allowed external UI slot`);
    }
    if(!('schema' in item) || item.schema === undefined) {
      invalid(`manifest.contributes.ui[${index}] needs a declarative schema (use null to claim and render nothing)`);
    }
    const key = `${slot}\u0000${id}`;
    if(seen.has(key)) invalid(`duplicate UI contribution "${id}" in slot "${slot}"`);
    seen.add(key);

    let keyValue: string | undefined;
    if(item.key !== undefined) {
      keyValue = checkString(item.key, `contributes.ui[${index}].key`, 64, 1);
    }
    if((slot === 'composer.toolbar' || slot === 'settings.page' || slot === 'sidebar.section') && !keyValue) {
      invalid(`manifest.contributes.ui[${index}] slot "${slot}" is keyed and needs a key`);
    }
    if(item.priority !== undefined) {
      if(typeof item.priority !== 'number' || !Number.isFinite(item.priority) || item.priority < -1000 || item.priority > 1000) {
        invalid(`manifest.contributes.ui[${index}].priority must be a finite number between -1000 and 1000`);
      }
    }
    if(item.order !== undefined) {
      if(typeof item.order !== 'number' || !Number.isFinite(item.order) || Math.abs(item.order) > 100000) {
        invalid(`manifest.contributes.ui[${index}].order must be a finite number`);
      }
    }
    if(item.title !== undefined) checkString(item.title, `contributes.ui[${index}].title`, 80);
    if(item.when !== undefined) {
      if(!isPlainObject(item.when) || !isJsonValue(item.when, 8)) {
        invalid(`manifest.contributes.ui[${index}].when must be a plain JSON predicate`);
      }
      const serialized = stringifyWithLimit(item.when, 2048);
      if(!serialized) invalid(`manifest.contributes.ui[${index}].when is too large`);
    }
    if(schemaContainsHostNode(item.schema) && slot !== 'composer.toolbar.extra') {
      invalid(`manifest.contributes.ui[${index}]: host components are only allowed in composer.toolbar.extra in v0`);
    }
    try {
      validateDeclarativeSchema(item.schema, {
        allowHostComponents: true,
        allowedHostComponents: DECLARATIVE_ALLOWED_HOST_COMPONENTS
      });
    } catch(error) {
      invalid(`manifest.contributes.ui[${index}] has an invalid declarative schema: ${error instanceof Error ? error.message : String(error)}`);
    }

    const contribution: any = {
      id,
      slot,
      schema: item.schema
    };
    if(keyValue !== undefined) contribution.key = keyValue;
    if(item.priority !== undefined) contribution.priority = item.priority;
    if(item.order !== undefined) contribution.order = item.order;
    if(item.title !== undefined) contribution.title = item.title;
    if(item.when !== undefined) contribution.when = item.when;
    return contribution as UISlotManifestContribution;
  });
}

function validateSettingsContribution(raw: any): ExternalSettingsContribution | undefined {
  if(raw === undefined) return undefined;
  if(!isPlainObject(raw)) invalid('manifest.contributes.settings must be an object');
  const result: ExternalSettingsContribution = {};
  if(raw.title !== undefined) result.title = checkString(raw.title, 'contributes.settings.title', 80);
  if(raw.description !== undefined) result.description = checkString(raw.description, 'contributes.settings.description', 240);
  if(raw.fields !== undefined) {
    if(!Array.isArray(raw.fields)) invalid('manifest.contributes.settings.fields must be an array');
    if(raw.fields.length > 24) invalid('manifest.contributes.settings.fields has too many entries (max 24)');
    result.fields = raw.fields.map((field: any, index: number): ExternalSettingsField => {
      if(!isPlainObject(field)) invalid(`manifest.contributes.settings.fields[${index}] must be an object`);
      const key = checkString(field.key, `contributes.settings.fields[${index}].key`, 64, 1);
      const type = field.type;
      if(type !== 'text' && type !== 'number' && type !== 'boolean' && type !== 'select') {
        invalid(`manifest.contributes.settings.fields[${index}].type must be text/number/boolean/select`);
      }
      const out: ExternalSettingsField = {key, type};
      if(field.title !== undefined) out.title = checkString(field.title, `contributes.settings.fields[${index}].title`, 80);
      if(field.description !== undefined) out.description = checkString(field.description, `contributes.settings.fields[${index}].description`, 240);
      if(field.default !== undefined) {
        if(!isJsonValue(field.default, 8)) invalid(`contributes.settings.fields[${index}].default must be JSON data`);
        out.default = field.default;
      }
      if(field.options !== undefined) {
        if(!Array.isArray(field.options) || field.options.length > 32 || !field.options.every((o: any) => typeof o === 'string' && o.length <= 64)) {
          invalid(`contributes.settings.fields[${index}].options must be an array of short strings`);
        }
        out.options = [...field.options];
      }
      return out;
    });
  }
  return result;
}

function validateContributes(raw: any): ExternalPluginContributes {
  if(raw === undefined) return {};
  if(!isPlainObject(raw)) invalid('manifest.contributes must be an object');
  const allowed = new Set(['ui', 'commands', 'renderers', 'settings']);
  for(const key of Object.keys(raw)) {
    if(!allowed.has(key)) invalid(`manifest.contributes.${key} is not supported`);
  }
  const contributes: ExternalPluginContributes = {};
  const ui = validateUIContributions(raw.ui);
  if(ui.length) contributes.ui = ui;
  const commands = validateCommands(raw.commands);
  if(commands.length) contributes.commands = commands;
  const renderers = validateRenderers(raw.renderers);
  if(renderers.length) contributes.renderers = renderers;
  const settings = validateSettingsContribution(raw.settings);
  if(settings) contributes.settings = settings;
  return contributes;
}

function checkDeclaredPermissionsForContributions(
  contributes: ExternalPluginContributes,
  declared: Set<string>
): void {
  for(const contribution of contributes.ui ?? []) {
    const required = requiredPermissionForUISlot(contribution.slot);
    if(required && !declared.has(required)) {
      invalid(`manifest.contributes.ui slot "${contribution.slot}" requires declaring permission "${required}"`);
    }
  }
  if(contributes.renderers?.length) {
    for(const required of ['ui.render:message', 'message.read:matched']) {
      if(!declared.has(required)) {
        invalid(`manifest.contributes.renderers requires declaring permission "${required}"`);
      }
    }
  }
  if(contributes.commands?.length) {
    for(const required of ['commands.register', 'ui.render:message']) {
      if(!declared.has(required)) {
        invalid(`manifest.contributes.commands requires declaring permission "${required}"`);
      }
    }
    if(contributes.commands.some((command) => command.input === 'selection') && !declared.has('message.read:selected')) {
      invalid('selection commands require declaring permission "message.read:selected"');
    }
  }
}

export type ValidateExternalManifestOptions = {
  hostVersion?: string;
};

export function validateExternalPluginManifest(
  raw: any,
  options: ValidateExternalManifestOptions = {}
): ExternalPluginManifest {
  if(!isPlainObject(raw)) invalid('manifest must be a plain JSON object');

  const rawAny = raw as Record<string, any>;
  for(const key of Object.keys(rawAny)) {
    if(TRUST_FIELD_KEYS.has(key)) {
      throw new ExternalRuntimeError(
        'E_MANIFEST_TRUST_FIELD',
        `manifest.${key} is not allowed: trust level and permissions are decided by the host, never by the manifest`,
        {field: key}
      );
    }
    if(!ALLOWED_MANIFEST_KEYS.has(key)) invalid(`unknown manifest field "${key}"`);
  }

  const manifestBytes = utf8ByteLength((() => {
    try {
      return JSON.stringify(raw) ?? '';
    } catch {
      return 'x'.repeat(MAX_MANIFEST_BYTES + 1);
    }
  })());
  if(manifestBytes > MAX_MANIFEST_BYTES) invalid(`manifest exceeds ${MAX_MANIFEST_BYTES} bytes`);

  if(rawAny.schemaVersion !== EXTERNAL_PLUGIN_SCHEMA_VERSION) {
    invalid(`manifest.schemaVersion must be ${EXTERNAL_PLUGIN_SCHEMA_VERSION}`);
  }

  if(typeof rawAny.id !== 'string' || !PLUGIN_ID_RE.test(rawAny.id)) {
    invalid('manifest.id must match /^[a-z0-9][a-z0-9._-]{0,79}$/i');
  }
  if(rawAny.runtime !== EXTERNAL_PLUGIN_RUNTIME) {
    throw new ExternalRuntimeError(
      'E_RUNTIME_UNSUPPORTED',
      `manifest.runtime "${String(rawAny.runtime)}" is not supported; external plugins must declare runtime "${EXTERNAL_PLUGIN_RUNTIME}" (trusted native runtime cannot be requested by a manifest)`,
      {runtime: rawAny.runtime}
    );
  }
  if(typeof rawAny.version !== 'string' || !isValidVersion(rawAny.version)) {
    invalid('manifest.version must be a valid semver version');
  }
  if(typeof rawAny.apiVersion !== 'string' || !isValidRange(rawAny.apiVersion)) {
    invalid('manifest.apiVersion must be a valid semver range');
  }
  const hostVersion = options.hostVersion ?? '1.0.0';
  if(!satisfiesVersionRange(hostVersion, rawAny.apiVersion)) {
    throw new ExternalRuntimeError(
      'E_API_VERSION_UNSUPPORTED',
      `plugin "${rawAny.id}" requires host API ${rawAny.apiVersion}, host provides ${hostVersion}`,
      {apiVersion: rawAny.apiVersion, hostVersion}
    );
  }
  if(typeof rawAny.entry !== 'string' || !ENTRY_RE.test(rawAny.entry) || rawAny.entry.startsWith('/') || rawAny.entry.includes('..')) {
    invalid('manifest.entry must be a safe relative package path (e.g. dist/main.js)');
  }
  checkString(rawAny.name, 'name', 100, 1);

  const permissions = normalizePermissionList(rawAny.permissions, 'permissions');
  const optionalPermissions = normalizePermissionList(rawAny.optionalPermissions, 'optionalPermissions');
  const declared = new Set([...permissions, ...optionalPermissions]);
  const contributes = validateContributes(rawAny.contributes);
  checkDeclaredPermissionsForContributions(contributes, declared);

  if(rawAny.defaultConfig !== undefined) {
    if(!isPlainObject(rawAny.defaultConfig) || !isJsonValue(rawAny.defaultConfig, 16)) {
      invalid('manifest.defaultConfig must be plain JSON data');
    }
    if(!stringifyWithLimit(rawAny.defaultConfig, MAX_CONFIG_BYTES)) {
      invalid(`manifest.defaultConfig exceeds ${MAX_CONFIG_BYTES} bytes`);
    }
  }
  if(rawAny.configSchema !== undefined) {
    if(!isPlainObject(rawAny.configSchema) || !isJsonValue(rawAny.configSchema, 16)) {
      invalid('manifest.configSchema must be plain JSON data');
    }
    if(!stringifyWithLimit(rawAny.configSchema, MAX_CONFIG_BYTES)) {
      invalid(`manifest.configSchema exceeds ${MAX_CONFIG_BYTES} bytes`);
    }
  }

  const normalized: ExternalPluginManifest = {
    schemaVersion: 1,
    id: rawAny.id,
    name: rawAny.name,
    version: rawAny.version,
    apiVersion: rawAny.apiVersion,
    runtime: EXTERNAL_PLUGIN_RUNTIME,
    entry: rawAny.entry,
    contributes,
    permissions,
    optionalPermissions
  };
  if(rawAny.description !== undefined) normalized.description = checkString(rawAny.description, 'description', 500);
  if(rawAny.author !== undefined) normalized.author = checkString(rawAny.author, 'author', 120);
  if(rawAny.license !== undefined) normalized.license = checkString(rawAny.license, 'license', 60);
  if(rawAny.homepage !== undefined) normalized.homepage = checkString(rawAny.homepage, 'homepage', 240);
  if(rawAny.publisherKeyId !== undefined) normalized.publisherKeyId = checkString(rawAny.publisherKeyId, 'publisherKeyId', 120);
  if(rawAny.defaultConfig !== undefined) normalized.defaultConfig = JSON.parse(JSON.stringify(rawAny.defaultConfig));
  if(rawAny.configSchema !== undefined) normalized.configSchema = JSON.parse(JSON.stringify(rawAny.configSchema));

  return normalized;
}
