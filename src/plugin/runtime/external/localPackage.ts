/*
 * Local external plugin package handling (P4a).
 *
 * A local package is plain data: `{manifest, source}` (in the repo, the
 * `examples/external-plugins/<id>/{manifest.json,dist/main.js}` files). P4b
 * static signed indexes will hand the same shape with `origin`, `integrity`
 * and `signature`; the actual signature/index verification is intentionally
 * not implemented here — `verifyPackage` is the host hook where it plugs in.
 */

import {ExternalRuntimeError} from '../../sdk/external/errors';
import {isPlainObject} from '../../sdk/external/json';
import {validateExternalPluginManifest} from '../../sdk/external/manifest';
import type {
  ExternalPackageOrigin,
  ExternalPluginManifest,
  ExternalPluginPackage,
  ExternalPluginSignature
} from '../../sdk/external/types';

export function normalizeExternalPackage(raw: any, options: {hostVersion?: string} = {}): ExternalPluginPackage {
  if(!isPlainObject(raw)) {
    throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'external plugin package must be an object with {manifest, source}');
  }
  const known = new Set(['manifest', 'source', 'origin', 'integrity', 'signature']);
  for(const key of Object.keys(raw)) {
    if(!known.has(key)) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', `unknown external plugin package field "${key}"`);
    }
  }
  const manifest = validateExternalPluginManifest(raw.manifest, options);
  if(typeof raw.source !== 'string' || !raw.source.trim()) {
    throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'external plugin package source must be a non-empty string (entry script contents)');
  }
  const pkg: ExternalPluginPackage = {
    manifest,
    source: raw.source
  };
  if(raw.origin !== undefined) {
    pkg.origin = normalizeOrigin(raw.origin);
  }
  if(raw.integrity !== undefined) {
    if(!isPlainObject(raw.integrity)) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package integrity must be an object');
    }
    if(raw.integrity.sha256 !== undefined && (typeof raw.integrity.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(raw.integrity.sha256))) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package integrity.sha256 must be a 64-char hex digest');
    }
    pkg.integrity = {sha256: raw.integrity.sha256};
  }
  if(raw.signature !== undefined) {
    if(!isPlainObject(raw.signature)) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package signature must be an object');
    }
    const signature = raw.signature as any;
    if(signature.algorithm !== 'ed25519') {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package signature.algorithm must be "ed25519" (P4b static index extension)');
    }
    if(typeof signature.value !== 'string' || !signature.value) {
      throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package signature.value must be a non-empty string');
    }
    const normalized: ExternalPluginSignature = {algorithm: 'ed25519', value: signature.value};
    if(signature.publisherKeyId !== undefined) {
      if(typeof signature.publisherKeyId !== 'string') {
        throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package signature.publisherKeyId must be a string');
      }
      normalized.publisherKeyId = signature.publisherKeyId;
    }
    pkg.signature = normalized;
  }
  return pkg;
}

function normalizeOrigin(raw: any): ExternalPackageOrigin {
  if(!isPlainObject(raw)) {
    throw new ExternalRuntimeError('E_MANIFEST_INVALID', 'package origin must be an object');
  }
  if(raw.kind === 'local') {
    return {kind: 'local', ...(typeof raw.label === 'string' ? {label: raw.label.slice(0, 120)} : {})};
  }
  if(raw.kind === 'static-index') {
    return {
      kind: 'static-index',
      ...(typeof raw.url === 'string' ? {url: raw.url.slice(0, 500)} : {}),
      ...(typeof raw.indexEntryId === 'string' ? {indexEntryId: raw.indexEntryId.slice(0, 200)} : {})
    };
  }
  if(raw.kind === 'builtin') return {kind: 'builtin'};
  throw new ExternalRuntimeError('E_MANIFEST_INVALID', `unknown package origin kind "${String(raw.kind)}"`);
}

/** Compute a SHA-256 hex digest when WebCrypto is available; undefined otherwise. */
export async function computePackageHash(manifest: ExternalPluginManifest, source: string): Promise<string | undefined> {
  try {
    const subtle = (globalThis as any).crypto?.subtle;
    if(!subtle || typeof TextEncoder === 'undefined') return undefined;
    const canonicalManifest = JSON.stringify(manifest);
    const payload = new TextEncoder().encode(`${canonicalManifest}\n${source}`);
    const digest = await subtle.digest('SHA-256', payload);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}
