/*
 * Lightweight runtime bridge between tweb UI hot paths (composer toolbar) and
 * the active plugin host's external plugin runtime. Kept free of Cordis imports
 * so UI modules do not pull the kernel chunk when no host is active.
 */

import {getActivePluginHost} from '../runtime';

export function getExternalPluginRuntime(): any | undefined {
  const host = getActivePluginHost();
  if(!host) return undefined;
  try {
    const runtime = host.getExternalRuntime?.();
    if(runtime && typeof runtime.runCommand === 'function') return runtime;
  } catch {}
  return undefined;
}

export async function runExternalToolbarCommand(request: {
  pluginId: string;
  commandId: string;
  selectionText: string;
}): Promise<{ok: boolean; node?: Node | null; error?: string}> {
  const runtime = getExternalPluginRuntime();
  if(!runtime) return {ok: false, error: 'external runtime is not available'};
  try {
    const result = await runtime.runCommand(request.pluginId, request.commandId, {
      selectionText: request.selectionText
    });
    if(result?.ok) return {ok: true, node: result.node ?? null};
    return {ok: false, error: result?.error?.message ?? 'external command failed'};
  } catch(error) {
    return {ok: false, error: error instanceof Error ? error.message : String(error)};
  }
}
