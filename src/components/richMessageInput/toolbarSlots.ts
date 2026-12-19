/*
 * P2a: composes the expanded composer toolbar's bottom action row through the
 * `composer.toolbar` / `composer.toolbar.extra` UI slots.
 * Kept separate from the heavy editor module so slot behaviour is unit-testable
 * without loading the whole composer graph.
 */
import {appendSlotList, resolveSlotFirstNode} from '@/plugin/tweb/uiSlotsBridge';

export const DEFAULT_TOOLBAR_BUTTON_ORDER = ['ai', 'plus', 'list', 'table', 'link', 'code', 'math'];

export type ToolbarExternalCommandRequest = {
  pluginId: string;
  commandId: string;
  selectionText: string;
};

export type ToolbarExternalCommandResult = {
  ok: boolean;
  node?: Node | null;
  error?: string;
};

export type ToolbarExternalCommandHandler = (
  request: ToolbarExternalCommandRequest
) => Promise<ToolbarExternalCommandResult> | ToolbarExternalCommandResult | void;

export type AppendToolbarSlotButtonsOptions = {
  buttons: Record<string, HTMLElement>;
  order?: string[];
  /** Selected text snapshot getter (never message history); clipped by the host runtime. */
  getSelectionText?: () => string;
  /** Runs an external plugin command for a declarative toolbar button. */
  runExternalCommand?: ToolbarExternalCommandHandler;
  /** Optional host container where the declarative result card is shown. */
  resultContainer?: HTMLElement;
};

export function appendToolbarSlotButtons(
  container: HTMLElement,
  options: AppendToolbarSlotButtonsOptions
): void {
  const buttons = options.buttons;
  const order = options.order ?? DEFAULT_TOOLBAR_BUTTON_ORDER;
  const externalCommandButton = (props: Record<string, any>, _ctx: any, contribution: any) => {
    const pluginId = contribution?.pluginId;
    const commandId = typeof props?.command === 'string' ? props.command : '';
    if(!options.runExternalCommand || typeof pluginId !== 'string' || !pluginId || !commandId) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tweb-external-toolbar-button';
    button.dataset.externalPlugin = pluginId;
    button.dataset.externalCommand = commandId;
    const label = String(props?.label ?? props?.title ?? commandId);
    button.textContent = label;
    if(props?.title !== undefined) button.title = String(props.title);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      let selectionText = '';
      try {
        selectionText = String(options.getSelectionText?.() ?? '');
      } catch {}
      Promise.resolve(options.runExternalCommand!({pluginId, commandId, selectionText})).then((result) => {
        const resultContainer = options.resultContainer;
        if(!resultContainer) return;
        if(result && result.ok && result.node) {
          resultContainer.replaceChildren(result.node);
          resultContainer.hidden = false;
        } else {
          resultContainer.replaceChildren();
          resultContainer.hidden = true;
        }
      }).catch((error) => {
        try {
          console.warn('[tweb-plugins] external toolbar command failed', error);
        } catch {}
      });
    });
    return button;
  };
  const hostComponents = {
    toolbarButton: (props: Record<string, any>, _ctx: any, contribution: any) => {
      const hidden = contribution?.pluginConfig?.hiddenKeys;
      if(Array.isArray(hidden) && hidden.includes(props.button)) return null;
      return buttons[props.button] ?? null;
    },
    externalCommandButton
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
