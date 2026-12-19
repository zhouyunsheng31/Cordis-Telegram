import type {BuiltinPlugin} from '../../types';
import type {UISlotManifestContribution} from '../../ui/types';

export type UISlotPluginSpec = {
  id: string;
  name: string;
  description: string;
  contributions: UISlotManifestContribution[];
  defaultConfig?: Record<string, any>;
  tags?: string[];
};

/**
 * Built-in UI plugins are declarative and external-tier:
 *  - manifest.visibility = 'external', inject only the external
 *    `uiContributions` API;
 *  - contributions live in `manifest.contributes.ui` and carry schema/data
 *    only (no callbacks), auto-registered by the host while the plugin is
 *    active and removed when it is disabled / pending / disposed.
 */
export function createUISlotPlugin(spec: UISlotPluginSpec): BuiltinPlugin {
  const defaultConfig = {show: true, ...(spec.defaultConfig ?? {})};
  const manifest = {
    id: spec.id,
    name: spec.name,
    version: '0.1.0',
    description: spec.description,
    inject: ['uiContributions'],
    order: 120,
    tags: ['ui', 'ui-slot', ...(spec.tags ?? [])],
    visibility: 'external' as const,
    defaultConfig,
    contributes: {ui: spec.contributions}
  };
  return {
    manifest,
    component: {
      name: spec.id,
      inject: manifest.inject,
      apply() {}
    },
    defaultConfig
  };
}
