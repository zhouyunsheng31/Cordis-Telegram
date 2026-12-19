/*
 * P2a: composes the expanded composer toolbar's bottom action row through the
 * `composer.toolbar` / `composer.toolbar.extra` UI slots.
 * Kept separate from the heavy editor module so slot behaviour is unit-testable
 * without loading the whole composer graph.
 */
import {appendSlotList, resolveSlotFirstNode} from '@/plugin/tweb/uiSlotsBridge';

export const DEFAULT_TOOLBAR_BUTTON_ORDER = ['ai', 'plus', 'list', 'table', 'link', 'code', 'math'];

export function appendToolbarSlotButtons(
  container: HTMLElement,
  options: {buttons: Record<string, HTMLElement>; order?: string[]}
): void {
  const buttons = options.buttons;
  const order = options.order ?? DEFAULT_TOOLBAR_BUTTON_ORDER;
  const hostComponents = {
    toolbarButton: (props: Record<string, any>, _ctx: any, contribution: any) => {
      const hidden = contribution?.pluginConfig?.hiddenKeys;
      if(Array.isArray(hidden) && hidden.includes(props.button)) return null;
      return buttons[props.button] ?? null;
    }
  };

  for(const key of order) {
    const original = buttons[key];
    if(!original) continue;
    const resolved = resolveSlotFirstNode('composer.toolbar', {key, buttons, hostComponents});
    if(resolved === undefined) {
      container.append(original);
      continue;
    }
    if(resolved.node === null) continue;
    container.append(resolved.node);
  }

  appendSlotList(container, 'composer.toolbar.extra', {buttons, hostComponents});
}
