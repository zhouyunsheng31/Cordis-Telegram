/*
 * Kernel feature flags. The plugin kernel is on by default; `?plugins=0`
 * (or `?plugins=off`) turns it off before any plugin code loads.
 */

export function getPluginsSearchParam(search?: string): string | null {
  try {
    const source = search ?? (typeof location !== 'undefined' ? location.search : '');
    return new URLSearchParams(source).get('plugins');
  } catch {
    return null;
  }
}

export function isPluginsEnabled(search?: string): boolean {
  const value = getPluginsSearchParam(search);
  if(value === null) return true;
  const normalized = value.trim().toLowerCase();
  return !(normalized === '0' || normalized === 'off' || normalized === 'false' || normalized === 'no');
}

/** `?plugins=markdown,a2ui` limits enabled plugins; null/1/* means all. */
export function getPluginUrlSelection(search?: string): string[] | null {
  const value = getPluginsSearchParam(search);
  if(value === null) return null;
  const normalized = value.trim().toLowerCase();
  if(!normalized || normalized === '1' || normalized === 'all' || normalized === 'on' || normalized === 'true') return null;
  if(normalized === '0' || normalized === 'off' || normalized === 'false' || normalized === 'no') return [];
  return value.split(',').map((part) => part.trim()).filter(Boolean);
}
