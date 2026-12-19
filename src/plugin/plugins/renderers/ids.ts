/** Stable ids of the P5.2 message renderer plugins. */
export const EXTRA_RENDERER_PLUGIN_IDS = [
  'renderer.code-highlight',
  'renderer.instant-view',
  'renderer.placeholder',
  'renderer.quote'
] as const;

export type ExtraRendererPluginId = typeof EXTRA_RENDERER_PLUGIN_IDS[number];
