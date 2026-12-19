/*
 * Ed25519 signature verification for the P4b static plugin index.
 *
 * WebCrypto only (crypto.subtle), fail-closed: missing crypto, malformed key,
 * malformed signature or failed verification all return {ok:false, reason}.
 * Signatures are detached Ed25519 signatures (base64 or hex) over the exact
 * package bytes (the UTF-8 body of the package JSON resource).
 *
 * Public keys are supplied by the host (trusted publisher key registry), never
 * read from the index/package itself. Accepted public key inputs:
 *  - CryptoKey (Ed25519 public key)
 *  - JsonWebKey (kty: 'OKP', crv: 'Ed25519')
 *  - string: PEM SPKI (`-----BEGIN PUBLIC KEY-----`), base64/hex SPKI DER,
 *    or base64/hex raw 32-byte Ed25519 public key.
 */

export type TrustedPublisherKey = {
  keyId: string;
  publicKey: string | JsonWebKey | CryptoKey;
  algorithm?: 'ed25519';
  format?: 'auto' | 'raw' | 'spki' | 'pem' | 'jwk';
};

export type TrustedPublisherKeyInput =
  | TrustedPublisherKey
  | Record<string, string | JsonWebKey | CryptoKey | undefined>;

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const HEX_RE = /^[0-9a-f]+$/i;
const SPKI_PREFIX = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];

function normalizeBase64(value: string): string {
  const compact = value.replace(/\s+/g, '');
  if(BASE64URL_RE.test(compact)) {
    const padded = compact.replace(/-/g, '+').replace(/_/g, '/');
    return padded + '='.repeat((4 - (padded.length % 4)) % 4);
  }
  const padded = compact + '='.repeat((4 - (compact.length % 4)) % 4);
  return padded;
}

export function decodeBase64(value: string): Uint8Array | null {
  try {
    const normalized = normalizeBase64(value);
    if(!BASE64_RE.test(normalized)) return null;
    if(typeof atob === 'function') {
      const binary = atob(normalized);
      const bytes = new Uint8Array(binary.length);
      for(let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    const buffer = (globalThis as any).Buffer;
    if(buffer) return new Uint8Array(buffer.from(normalized, 'base64'));
    return null;
  } catch {
    return null;
  }
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for(const byte of bytes) binary += String.fromCharCode(byte);
  if(typeof btoa === 'function') return btoa(binary);
  const buffer = (globalThis as any).Buffer;
  if(buffer) return buffer.from(bytes).toString('base64');
  return '';
}

export function decodeHex(value: string): Uint8Array | null {
  if(typeof value !== 'string' || value.length % 2 !== 0 || !HEX_RE.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for(let i = 0; i < bytes.length; i++) bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function decodeSignature(value: unknown): Uint8Array | null {
  if(typeof value !== 'string') return null;
  const trimmed = value.trim();
  if(!trimmed || trimmed.length > 256) return null;
  if(trimmed.length === 128 && HEX_RE.test(trimmed)) {
    const hex = decodeHex(trimmed);
    if(hex?.length === 64) return hex;
  }
  const decoded = decodeBase64(trimmed);
  if(decoded && decoded.length === 64) return decoded;
  return null;
}

function pemToDer(value: string): Uint8Array | null {
  const match = /-----BEGIN PUBLIC KEY-----([\s\S]*?)-----END PUBLIC KEY-----/.exec(value);
  if(!match) return null;
  return decodeBase64(match[1]);
}

function subtleCrypto(): SubtleCrypto | undefined {
  try {
    return (globalThis as any).crypto?.subtle;
  } catch {
    return undefined;
  }
}

export async function importEd25519PublicKey(
  publicKey: TrustedPublisherKey['publicKey'],
  format: TrustedPublisherKey['format'] = 'auto'
): Promise<CryptoKey> {
  const subtle = subtleCrypto();
  if(!subtle) throw new Error('WebCrypto subtle is unavailable');
  const algorithm = {name: 'Ed25519'} as any;

  if(typeof publicKey === 'object' && publicKey && typeof (publicKey as any).type === 'string' && (publicKey as any).algorithm) {
    return publicKey as CryptoKey;
  }
  if(typeof publicKey === 'object' && publicKey && !(publicKey instanceof Uint8Array)) {
    return subtle.importKey('jwk', publicKey as JsonWebKey, algorithm, false, ['verify']);
  }
  if(typeof publicKey !== 'string' || !publicKey.trim()) throw new Error('public key is empty');

  let bytes: Uint8Array | null = null;
  let mode: 'raw' | 'spki' = format === 'raw' ? 'raw' : 'spki';

  if(format === 'pem' || (format === 'auto' && publicKey.includes('BEGIN PUBLIC KEY'))) {
    bytes = pemToDer(publicKey);
    mode = 'spki';
  } else if(publicKey.length % 2 === 0 && HEX_RE.test(publicKey.trim())) {
    bytes = decodeHex(publicKey.trim());
  } else {
    bytes = decodeBase64(publicKey);
  }
  if(!bytes || !bytes.length) throw new Error('public key is not valid base64/hex/PEM');

  if(format === 'auto') {
    if(bytes.length === 32) mode = 'raw';
    else if(bytes.length > 32 && SPKI_PREFIX.every((byte, index) => bytes![index] === byte)) mode = 'spki';
    else mode = 'spki';
  } else if(format === 'raw' && bytes.length !== 32) {
    throw new Error(`raw Ed25519 public key must be 32 bytes (got ${bytes.length})`);
  }

  return subtle.importKey(mode, bytes as BufferSource, algorithm, false, ['verify']);
}

export type Ed25519VerifyResult = {
  ok: boolean;
  reason?: string;
};

/** Verify a detached Ed25519 signature over the exact data bytes. */
export async function verifyEd25519Signature(
  publicKey: TrustedPublisherKey['publicKey'],
  signature: string | Uint8Array,
  data: Uint8Array,
  options: {format?: TrustedPublisherKey['format']} = {}
): Promise<Ed25519VerifyResult> {
  try {
    const subtle = subtleCrypto();
    if(!subtle) return {ok: false, reason: 'WebCrypto subtle is unavailable (Ed25519 requires crypto.subtle)'};
    const key = await importEd25519PublicKey(publicKey, options.format ?? 'auto');
    let signatureBytes: Uint8Array | null;
    if(signature instanceof Uint8Array) signatureBytes = signature;
    else signatureBytes = decodeSignature(signature);
    if(!signatureBytes || signatureBytes.length !== 64) {
      return {ok: false, reason: 'ed25519 signature must be a 64-byte base64/hex value'};
    }
    if(!data || typeof data !== 'object' || !ArrayBuffer.isView(data)) {
      return {ok: false, reason: 'signed data must be bytes'};
    }
    const valid = await subtle.verify('Ed25519', key, signatureBytes as BufferSource, data as BufferSource);
    return valid ? {ok: true} : {ok: false, reason: 'ed25519 signature verification failed'};
  } catch(error) {
    return {ok: false, reason: error instanceof Error ? error.message : String(error)};
  }
}

/** SHA-256 hex digest of bytes; throws when WebCrypto is unavailable. */
export async function sha256HexBytes(data: Uint8Array): Promise<string> {
  const subtle = subtleCrypto();
  if(!subtle) throw new Error('WebCrypto subtle is unavailable');
  const digest = await subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function utf8Encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function normalizeTrustedPublisherKeys(input: unknown): TrustedPublisherKey[] {
  if(input === undefined || input === null) return [];
  if(!Array.isArray(input)) throw new Error('trustedPublisherKeys must be an array');
  const result: TrustedPublisherKey[] = [];
  for(const item of input) {
    if(!item || typeof item !== 'object') continue;
    const raw = item as any;
    const keyId = String(raw.keyId ?? raw.id ?? '').trim();
    if(!keyId || keyId.length > 128) continue;
    const publicKey = raw.publicKey ?? raw.key;
    if(publicKey === undefined || publicKey === null) continue;
    result.push({
      keyId,
      publicKey,
      algorithm: 'ed25519',
      ...(raw.format && ['auto', 'raw', 'spki', 'pem', 'jwk'].includes(raw.format) ? {format: raw.format} : {})
    });
  }
  return result;
}
