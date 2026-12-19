export {
  STATIC_INDEX_SCHEMA_VERSION,
  STATIC_INDEX_MAX_BYTES,
  STATIC_INDEX_MAX_ENTRIES,
  STATIC_INDEX_MAX_REVOCATIONS,
  parseStaticIndex,
  normalizeStaticIndex,
  resolveIndexEntryUrl,
  isEntryRevoked,
  isAnyVersionRevoked
} from './staticIndex';
export type {StaticPluginIndex, StaticIndexEntry, StaticIndexRevocation} from './staticIndex';
export {
  verifyEd25519Signature,
  importEd25519PublicKey,
  sha256HexBytes,
  decodeBase64,
  encodeBase64,
  decodeHex,
  decodeSignature,
  normalizeTrustedPublisherKeys
} from './signature';
export type {TrustedPublisherKey, TrustedPublisherKeyInput, Ed25519VerifyResult} from './signature';
export {
  StaticPluginIndexManager,
  EXTERNAL_INDEX_ROLLBACK_META_KEY,
  EXTERNAL_INDEX_STATE_META_KEY
} from './pluginIndexManager';
export type {
  ExternalStaticIndexOptions,
  StaticIndexInstallOptions,
  StaticIndexInstallResult,
  StaticIndexRollbackResult,
  StaticIndexSyncAction,
  StaticIndexListEntry,
  StaticIndexStatus
} from './pluginIndexManager';
