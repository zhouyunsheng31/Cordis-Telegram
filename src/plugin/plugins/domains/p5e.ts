/*
 * Provider plugins: P5e (P5.5) kernel-gap and remaining-domain services
 * (16 plugins). Same P3a/P5a pattern: trusted `app-service` provider, injects
 * declared core services, constructs the real domain service from
 * `src/plugin/domains/p5e.ts`, registers dispose on its fiber and provides
 * the Service Definition token.
 */
import type {BuiltinPlugin} from '../../types';
import type {DomainServiceDefinition} from '../../services/defs/domains';
import {P5E_DOMAIN_DEFINITIONS, type P5eDomainDefinition} from '../../services/defs/p5e';
import {
  createBoostsDomain, normalizeBoostsConfig,
  createGroupCallsDomain, normalizeGroupCallsConfig,
  createLangPackDomain, normalizeLangPackConfig,
  createPremiumDomain, normalizePremiumConfig,
  createProfilesDomain, normalizeProfilesConfig,
  createRtmpDomain, normalizeRtmpConfig,
  createStarsBalanceDomain, normalizeStarsBalanceConfig,
  createStorageCacheDomain, normalizeStorageCacheConfig,
  createStorageIndexedDBDomain, normalizeStorageIndexedDBConfig,
  createStorageRuntimeDomain, normalizeStorageRuntimeConfig,
  createStoriesAlbumsDomain, normalizeStoriesAlbumsConfig,
  createStoriesStealthDomain, normalizeStoriesStealthConfig,
  createStoriesViewerDomain, normalizeStoriesViewerConfig,
  createTelemetryDomain, normalizeTelemetryConfig,
  createThemesDomain, normalizeThemeCoreConfig,
  createWorkerPortDomain, normalizeWorkerPortConfig
} from '../../domains/p5e';
import {defineDomainServicePlugin} from './plugin';

type Spec = {
  id: string;
  name: string;
  description: string;
  tags: string[];
  defaultConfig: Record<string, any>;
  create: (deps: any) => any;
};

const SPECS: Spec[] = [
  {
    id: 'svc.langpack',
    name: '语言包域（lang.pack）',
    description: '当前语言、语言包与字符串缓存（LRU/TTL + 去重）、语言列表与元数据缓存（lang.pack）。',
    tags: ['i18n', 'langpack', 'kernel-gap'],
    defaultConfig: normalizeLangPackConfig(),
    create: (deps) => createLangPackDomain(deps)
  },
  {
    id: 'svc.themes',
    name: '主题核心域（theme.core）',
    description: '主题列表/壁纸缓存与去重、当前主题与夜间模式判定、主题名称归一化（theme.core）。',
    tags: ['theme', 'kernel-gap'],
    defaultConfig: normalizeThemeCoreConfig(),
    create: (deps) => createThemesDomain(deps)
  },
  {
    id: 'svc.storage-indexeddb',
    name: 'IndexedDB 存储域（storage.indexeddb）',
    description: '带 TTL 的 IndexedDB KV 存储，IndexedDB 不可用时回落内存；keys/clear/统计（storage.indexeddb）。',
    tags: ['storage', 'indexeddb', 'kernel-gap'],
    defaultConfig: normalizeStorageIndexedDBConfig(),
    create: (deps) => createStorageIndexedDBDomain(deps)
  },
  {
    id: 'svc.storage-cache',
    name: 'CacheStorage 缓存域（storage.cache）',
    description: '带 TTL 的 CacheStorage/内存双层响应缓存，put/match/delete/keys/clear 与统计（storage.cache）。',
    tags: ['storage', 'cache', 'kernel-gap'],
    defaultConfig: normalizeStorageCacheConfig(),
    create: (deps) => createStorageCacheDomain(deps)
  },
  {
    id: 'svc.storage-runtime',
    name: '运行时键值域（storage.runtime）',
    description: '命名空间化 JSON KV、配额与键数上限、导入导出、存储于 app.storage（storage.runtime）。',
    tags: ['storage', 'runtime', 'kernel-gap'],
    defaultConfig: normalizeStorageRuntimeConfig(),
    create: (deps) => createStorageRuntimeDomain(deps)
  },
  {
    id: 'svc.worker-port',
    name: 'Worker 端口桥域（worker.port）',
    description: 'MessagePort 端点连接、请求/响应协议与超时、事件发送、处理器注册与清理（worker.port）。',
    tags: ['worker', 'port', 'kernel-gap'],
    defaultConfig: normalizeWorkerPortConfig(),
    create: (deps) => createWorkerPortDomain(deps)
  },
  {
    id: 'svc.telemetry',
    name: '遥测日志域（telemetry.log）',
    description: '环形结构化日志、级别过滤、计数器、计时统计、订阅与清理（telemetry.log）。',
    tags: ['telemetry', 'logging', 'kernel-gap'],
    defaultConfig: normalizeTelemetryConfig(),
    create: (deps) => createTelemetryDomain(deps)
  },
  {
    id: 'svc.stories-viewer',
    name: '故事查看器状态域（stories.viewer）',
    description: '故事队列状态机（open/next/prev/index/pause）、音量与速度偏好持久化、浏览历史（stories.viewer）。',
    tags: ['stories', 'viewer', 'state'],
    defaultConfig: normalizeStoriesViewerConfig(),
    create: (deps) => createStoriesViewerDomain(deps)
  },
  {
    id: 'svc.stories-albums',
    name: '故事相册域（stories.albums）',
    description: '相册 CRUD 与故事增删、按 cacheType（Stories/Pinned/Archive）用 insertStory 排序、持久化（stories.albums）。',
    tags: ['stories', 'albums'],
    defaultConfig: normalizeStoriesAlbumsConfig(),
    create: (deps) => createStoriesAlbumsDomain(deps)
  },
  {
    id: 'svc.stories-stealth',
    name: '故事隐身模式域（stories.stealth）',
    description: '隐身冷却开启/关闭、到期判定、剩余时间与历史持久化（stories.stealth）。',
    tags: ['stories', 'stealth'],
    defaultConfig: normalizeStoriesStealthConfig(),
    create: (deps) => createStoriesStealthDomain(deps)
  },
  {
    id: 'svc.group-calls',
    name: '群通话域（group.calls）',
    description: '群通话/全量通话/运行中通话/活跃通话缓存与去重、参与者缓存与保存、通话输入构造（group.calls）。',
    tags: ['calls', 'group-calls'],
    defaultConfig: normalizeGroupCallsConfig(),
    create: (deps) => createGroupCallsDomain(deps)
  },
  {
    id: 'svc.rtmp',
    name: 'RTMP 推流域（call.rtmp）',
    description: '直播分享链接、stream channel scale 校验/分片时长、推流地址缓存去重、录制开始/停止（call.rtmp）。',
    tags: ['calls', 'rtmp'],
    defaultConfig: normalizeRtmpConfig(),
    create: (deps) => createRtmpDomain(deps)
  },
  {
    id: 'svc.premium',
    name: 'Premium 域（pay.premium）',
    description: 'Premium 推广/礼物码选项缓存与去重、Premium 状态判定（pay.premium）。',
    tags: ['payments', 'premium'],
    defaultConfig: normalizePremiumConfig(),
    create: (deps) => createPremiumDomain(deps)
  },
  {
    id: 'svc.stars-balance',
    name: 'Stars 余额域（stars.balance）',
    description: 'Stars 余额本地账本、乐观更新/增量、历史与持久化、余额事件（stars.balance）。',
    tags: ['payments', 'stars'],
    defaultConfig: normalizeStarsBalanceConfig(),
    create: (deps) => createStarsBalanceDomain(deps)
  },
  {
    id: 'svc.profiles',
    name: '用户/群资料域（user.profiles）',
    description: 'getUserFull/getChatFull TTL 缓存与 in-flight 去重、失效与缓存查询（user.profiles）。',
    tags: ['users', 'profiles'],
    defaultConfig: normalizeProfilesConfig(),
    create: (deps) => createProfilesDomain(deps)
  },
  {
    id: 'svc.boosts',
    name: 'Boost 域（boost.core）',
    description: '频道/群 Boost 状态与列表/我的 Boost 缓存去重、等级进度汇总（boost.core）。',
    tags: ['chats', 'boosts'],
    defaultConfig: normalizeBoostsConfig(),
    create: (deps) => createBoostsDomain(deps)
  }
];

const DEFINITION_BY_PLUGIN_ID = new Map<string, P5eDomainDefinition>(
  P5E_DOMAIN_DEFINITIONS.map((definition) => [definition.pluginId, definition])
);

export const P5E_DOMAIN_PLUGINS: BuiltinPlugin[] = SPECS.map((spec, index) => {
  const definition = DEFINITION_BY_PLUGIN_ID.get(spec.id);
  if(!definition) throw new Error(`P5e domain plugin "${spec.id}" has no service definition`);
  return defineDomainServicePlugin({
    definition: definition as DomainServiceDefinition,
    name: spec.name,
    description: spec.description,
    order: 90 + index,
    tags: spec.tags,
    defaultConfig: spec.defaultConfig,
    create: (deps) => spec.create(deps)
  });
});

export const P5E_DOMAIN_PLUGIN_LIST_IDS: string[] = P5E_DOMAIN_PLUGINS.map((plugin) => plugin.manifest.id);

export {P5E_DOMAIN_PLUGIN_IDS} from './p5eIds';
