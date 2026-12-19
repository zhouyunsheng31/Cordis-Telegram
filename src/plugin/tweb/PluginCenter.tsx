/*
 * P3b Plugin Center panel (Solid component).
 *
 * Lists built-in + external plugins with live state, ResolvedPluginPlan
 * diagnostics/sources, persisted enable/disable + reload, external capability
 * grant/revoke (explicit confirmation click; never auto-granted), and local
 * external package install/uninstall through the P2b runtime.
 */

import {createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import {
  collectPluginCenterState,
  grantExternalPermission,
  installExternalPackage,
  parseExternalPackageJson,
  reloadPluginState,
  revokeExternalPermission,
  setPluginEnabledState,
  uninstallExternalPackage,
  type PluginCenterEntry,
  type PluginCenterState,
  type ExternalPluginCenterEntry
} from './pluginCenterModel';
import {getActivePluginHost} from '../runtime';

export type PluginCenterProps = {
  host?: any;
  onClose?: () => void;
};

const PANEL_CSS = `
.tweb-plugin-center-overlay { position: fixed; inset: 0; z-index: 100000; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; padding: 16px; }
.tweb-plugin-center { width: min(860px, 100%); max-height: 88vh; overflow: auto; background: var(--surface-color, #fff); color: var(--primary-text-color, #222); border-radius: 12px; padding: 16px 18px; box-shadow: 0 12px 40px rgba(0,0,0,.35); font-size: 14px; }
.tweb-plugin-center h2 { margin: 0 0 6px; font-size: 18px; }
.tweb-plugin-center h3 { margin: 16px 0 6px; font-size: 15px; }
.tweb-plugin-center .plugin-center-meta { opacity: .8; font-size: 12px; margin-bottom: 8px; }
.tweb-plugin-center .plugin-center-row { border-top: 1px solid rgba(127,127,127,.25); padding: 8px 0; display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; }
.tweb-plugin-center .plugin-center-row-main { flex: 1; min-width: 0; }
.tweb-plugin-center .plugin-center-title { font-weight: 600; }
.tweb-plugin-center .plugin-center-sub { opacity: .75; font-size: 12px; margin-top: 2px; overflow-wrap: anywhere; }
.tweb-plugin-center .plugin-center-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.tweb-plugin-center button { cursor: pointer; border: 1px solid rgba(127,127,127,.45); background: transparent; color: inherit; border-radius: 6px; padding: 3px 9px; font-size: 12px; }
.tweb-plugin-center button[disabled] { cursor: default; opacity: .5; }
.tweb-plugin-center .plugin-center-badge { display: inline-block; font-size: 11px; padding: 0 5px; border-radius: 4px; margin-left: 5px; border: 1px solid rgba(127,127,127,.4); }
.tweb-plugin-center .plugin-center-badge.is-on { color: #1b8a3c; border-color: #1b8a3c66; }
.tweb-plugin-center .plugin-center-badge.is-off { color: #8a5a1b; border-color: #8a5a1b66; }
.tweb-plugin-center .plugin-center-badge.is-error { color: #c62828; border-color: #c6282866; }
.tweb-plugin-center .plugin-center-diagnostic { font-size: 12px; padding: 2px 0; }
.tweb-plugin-center .plugin-center-diagnostic.is-error { color: #c62828; }
.tweb-plugin-center .plugin-center-diagnostic.is-warning { color: #8a5a1b; }
.tweb-plugin-center textarea { width: 100%; min-height: 86px; font-family: monospace; font-size: 12px; box-sizing: border-box; }
.tweb-plugin-center .plugin-center-message { margin: 6px 0; font-size: 12px; color: #c62828; white-space: pre-wrap; }
.tweb-plugin-center .plugin-center-ok { color: #1b8a3c; }
`;

function stateClass(entry: PluginCenterEntry): string {
  if(entry.error || entry.state === 'failed') return 'is-error';
  return entry.enabled ? 'is-on' : 'is-off';
}

export function PluginCenter(props: PluginCenterProps) {
  const [revision, setRevision] = createSignal(0);
  const [message, setMessage] = createSignal<string>('');
  const [packageText, setPackageText] = createSignal('');
  const [pendingGrant, setPendingGrant] = createSignal<string>('');
  const [busy, setBusy] = createSignal<string>('');
  const host = () => props.host ?? getActivePluginHost();

  const refresh = () => setRevision((value) => value + 1);
  const onHostChanged = () => refresh();

  const activeHost = host();
  if(activeHost && typeof activeHost.subscribe === 'function') {
    const off = activeHost.subscribe(onHostChanged);
    onCleanup(off);
  }

  const state = createMemo<PluginCenterState>(() => {
    revision();
    return collectPluginCenterState(host());
  });

  const summary = createMemo(() => {
    const s = state();
    return `kernel ${s.kernelEnabled ? 'enabled' : 'disabled'} · profile ${s.profile}` +
      (s.bundles.length ? ` · bundles ${s.bundles.join(',')}` : '') +
      (s.layers.length ? ` · layers ${s.layers.join(' → ')}` : '') +
      (s.safeMode ? ' · safe mode' : '') +
      (s.fallback ? ` · fallback ${s.fallback}` : '') +
      ` · ${s.counts.enabled}/${s.counts.total} enabled` +
      (s.counts.external ? ` · ${s.counts.external} external` : '') +
      (s.counts.error ? ` · ${s.counts.error} error(s)` : '');
  });

  const run = async (label: string, action: () => Promise<{ok: boolean; error?: string}>) => {
    setMessage('');
    setBusy(label);
    try {
      const result = await action();
      if(!result.ok && result.error) setMessage(result.error);
      refresh();
      return result;
    } catch(error) {
      setMessage(error instanceof Error ? error.message : String(error));
      return {ok: false};
    } finally {
      setBusy('');
    }
  };

  const togglePlugin = (entry: PluginCenterEntry) => run(`toggle:${entry.id}`, () =>
    setPluginEnabledState(host(), entry.id, !entry.enabled)
  );
  const reloadPlugin = (id: string) => run(`reload:${id}`, () => reloadPluginState(host(), id));

  const confirmGrant = (entry: ExternalPluginCenterEntry, permission: string) =>
    run(`grant:${entry.id}:${permission}`, async () => {
      const result = await grantExternalPermission(host(), entry.id, permission);
      setPendingGrant('');
      return result;
    });

  const revokePermission = (entry: ExternalPluginCenterEntry, permission: string) =>
    run(`revoke:${entry.id}:${permission}`, () => revokeExternalPermission(host(), entry.id, permission));

  const installPackage = () => run('install', async () => {
    const parsed = parseExternalPackageJson(packageText());
    if(!parsed.ok) return {ok: false, error: parsed.error ?? 'invalid plugin package'};
    const result = await installExternalPackage(host(), parsed.pkg);
    if(result.ok) {
      setPackageText('');
      setMessage('已安装（未授予任何权限，请在下方逐项确认授予）');
    }
    return result;
  });

  const uninstallPlugin = (id: string) => run(`uninstall:${id}`, () => uninstallExternalPackage(host(), id));

  return (
    <div class="tweb-plugin-center" data-plugin-center="root">
      <style>{PANEL_CSS}</style>
      <div style={{display: 'flex', 'justify-content': 'space-between', 'align-items': 'flex-start', gap: '8px'}}>
        <div>
          <h2>插件中心 <small>Plugin Center</small></h2>
          <div class="plugin-center-meta" data-plugin-center="plan-summary">{summary()}</div>
        </div>
        <Show when={props.onClose}>
          <button type="button" class="plugin-center-close" onClick={() => props.onClose?.()} aria-label="Close">关闭</button>
        </Show>
      </div>

      <Show when={message()}>
        <div class="plugin-center-message" data-plugin-center="message">{message()}</div>
      </Show>

      <Show when={state().kernelActive} fallback={<div data-plugin-center="inactive">插件内核未加载（?plugins=0 或内核不可用）。</div>}>
        <h3>ResolvedPluginPlan 诊断（{state().diagnostics.length}）</h3>
        <div data-plugin-center="diagnostics">
          <Show when={!state().diagnostics.length}>
            <div class="plugin-center-sub">无诊断信息。</div>
          </Show>
          <For each={state().diagnostics}>{(diagnostic) => (
            <div class={`plugin-center-diagnostic is-${diagnostic.severity}`} data-diagnostic-code={diagnostic.code}>
              [{diagnostic.severity}] {diagnostic.code}
              {diagnostic.pluginId ? ` (${diagnostic.pluginId})` : ''}
              {diagnostic.layer ? ` @${diagnostic.layer}` : ''}: {diagnostic.message}
            </div>
          )}</For>
          <Show when={state().cycles.length}>
            <div class="plugin-center-sub">cycles: {state().cycles.map((cycle) => cycle.join(' → ')).join(' | ')}</div>
          </Show>
        </div>

        <h3>内置插件（{state().counts.builtin}）</h3>
        <div data-plugin-center="builtin-list">
          <For each={state().builtin}>{(entry) => (
            <div class="plugin-center-row" data-plugin-id={entry.id}>
              <div class="plugin-center-row-main">
                <div class="plugin-center-title">
                  {entry.name}
                  <span class="plugin-center-badge">{entry.group}</span>
                  <span class={`plugin-center-badge ${stateClass(entry)}`} data-plugin-state={entry.state}>{entry.state}</span>
                  <span class="plugin-center-badge">{entry.visibility}</span>
                  <Show when={entry.required}><span class="plugin-center-badge is-off">required</span></Show>
                </div>
                <div class="plugin-center-sub">
                  <code>{entry.id}</code> · v{entry.version}
                  {entry.enabledSource ? ` · source:${entry.enabledSource}` : ''}
                  {entry.disabledReason ? ` · disabled:${entry.disabledReason}` : ''}
                  {entry.error ? ` · error:${entry.error}` : ''}
                  {entry.missing?.length ? ` · missing:${entry.missing.join(',')}` : ''}
                </div>
                <Show when={Object.keys(entry.configSources).length}>
                  <div class="plugin-center-sub">
                    config sources: {Object.entries(entry.configSources).map(([path, source]) => `${path}=${source}`).join(', ')}
                  </div>
                </Show>
              </div>
              <div class="plugin-center-actions">
                <button
                  type="button"
                  class="plugin-center-toggle"
                  disabled={busy() === `toggle:${entry.id}` || (entry.required && entry.enabled)}
                  onClick={() => togglePlugin(entry)}
                >{entry.enabled ? '禁用' : '启用'}</button>
                <button
                  type="button"
                  class="plugin-center-reload"
                  disabled={!entry.enabled || busy() === `reload:${entry.id}`}
                  onClick={() => reloadPlugin(entry.id)}
                >重载</button>
              </div>
            </div>
          )}</For>
        </div>

        <h3>外部插件与权限（{state().counts.external}）</h3>
        <div data-plugin-center="external-list">
          <Show when={!state().external.length}>
            <div class="plugin-center-sub">未安装外部插件。可在下方粘贴本地包 JSON 安装；安装默认不授予任何权限。</div>
          </Show>
          <For each={state().external}>{(entry) => (
            <div class="plugin-center-row" data-external-plugin-id={entry.id}>
              <div class="plugin-center-row-main">
                <div class="plugin-center-title">
                  {entry.name}
                  <span class="plugin-center-badge">external</span>
                  <span class={`plugin-center-badge ${entry.error ? 'is-error' : (entry.enabled ? 'is-on' : 'is-off')}`} data-plugin-state={entry.state}>{entry.state}</span>
                  <Show when={entry.transport}><span class="plugin-center-badge">{entry.transport}</span></Show>
                </div>
                <div class="plugin-center-sub">
                  <code>{entry.id}</code> · v{entry.version} · origin:{entry.origin} · verification:{entry.verification}
                  {entry.packageHash ? ` · hash:${entry.packageHash.slice(0, 12)}…` : ''}
                  {entry.error ? ` · error:${entry.error}` : ''}
                  {entry.lastError ? ` · last:${entry.lastError}` : ''}
                </div>
                <div class="plugin-center-sub">
                  commands: {entry.commandCount} · renderers: {entry.rendererCount} · ui: {entry.uiContributionCount}
                </div>
                <div data-external-permissions={entry.id}>
                  <Show when={!entry.permissions.length}>
                    <div class="plugin-center-sub">该插件未声明权限。</div>
                  </Show>
                  <For each={entry.permissions}>{(permission) => (
                    <div class="plugin-center-row" data-permission={permission.permission} data-granted={permission.granted ? '1' : '0'}>
                      <div class="plugin-center-row-main">
                        <div class="plugin-center-title">
                          {permission.label}
                          <span class="plugin-center-badge">{permission.risk}</span>
                          <Show when={permission.required}><span class="plugin-center-badge is-off">required</span></Show>
                          <span class={`plugin-center-badge ${permission.granted ? 'is-on' : 'is-off'}`}>{permission.granted ? '已授予' : '未授予'}</span>
                        </div>
                        <div class="plugin-center-sub">
                          <code>{permission.permission}</code> · {permission.description}
                        </div>
                      </div>
                      <div class="plugin-center-actions">
                        <Show when={permission.granted} fallback={(
                          <Show
                            when={pendingGrant() === `${entry.id}\u0000${permission.permission}`}
                            fallback={(
                              <button
                                type="button"
                                class="plugin-center-grant"
                                disabled={busy().startsWith('grant:')}
                                onClick={() => setPendingGrant(`${entry.id}\u0000${permission.permission}`)}
                              >授予…</button>
                            )}
                          >
                            <button
                              type="button"
                              class="plugin-center-confirm-grant"
                              disabled={busy().startsWith('grant:')}
                              onClick={() => confirmGrant(entry, permission.permission)}
                            >确认授予</button>
                            <button type="button" class="plugin-center-cancel-grant" onClick={() => setPendingGrant('')}>取消</button>
                          </Show>
                        )}>
                          <button
                            type="button"
                            class="plugin-center-revoke"
                            disabled={busy().startsWith('revoke:')}
                            onClick={() => revokePermission(entry, permission.permission)}
                          >撤销</button>
                        </Show>
                      </div>
                    </div>
                  )}</For>
                </div>
              </div>
              <div class="plugin-center-actions">
                <button
                  type="button"
                  class="plugin-center-toggle"
                  disabled={busy() === `toggle:${entry.id}`}
                  onClick={() => {
                    const info = state().plugins.find((item) => item.id === entry.id);
                    if(info) togglePlugin(info);
                  }}
                >{entry.enabled ? '禁用' : '启用'}</button>
                <button
                  type="button"
                  class="plugin-center-reload"
                  disabled={!entry.enabled || busy() === `reload:${entry.id}`}
                  onClick={() => reloadPlugin(entry.id)}
                >重载</button>
                <button
                  type="button"
                  class="plugin-center-uninstall"
                  disabled={busy() === `uninstall:${entry.id}`}
                  onClick={() => uninstallPlugin(entry.id)}
                >卸载</button>
              </div>
            </div>
          )}</For>
        </div>

        <h3>安装本地外部插件包</h3>
        <div data-plugin-center="installer">
          <div class="plugin-center-sub">粘贴 <code>{'{manifest, source}'}</code> JSON；安装调用 P2b runtime，权限默认全部拒绝，不自动授予。</div>
          <textarea
            class="plugin-center-package-input"
            placeholder='{"manifest": {...}, "source": "..."}'
            value={packageText()}
            onInput={(event) => setPackageText(event.currentTarget.value)}
          />
          <div style={{'margin-top': '6px'}}>
            <button
              type="button"
              class="plugin-center-install"
              disabled={busy() === 'install'}
              onClick={installPackage}
            >安装本地包（不授权限）</button>
          </div>
        </div>
      </Show>
    </div>
  );
}

export default PluginCenter;
