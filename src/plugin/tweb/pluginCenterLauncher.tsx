/*
 * P3b: opens the Plugin Center as a modal overlay on the current document.
 * Used by the settings row (`ui.settings.pluginCenter`) and the debug API.
 */

import {render} from 'solid-js/web';
import {PluginCenter} from './PluginCenter';
import {getActivePluginHost} from '../runtime';

export type OpenedPluginCenter = {
  element: HTMLElement;
  close: () => void;
};

let current: OpenedPluginCenter | undefined;

export function openPluginCenter(hostOverride?: any): OpenedPluginCenter | undefined {
  if(typeof document === 'undefined') return undefined;
  if(current) {
    current.close();
    current = undefined;
  }
  const host = hostOverride ?? getActivePluginHost();
  const element = document.createElement('div');
  element.className = 'tweb-plugin-center-overlay';
  element.dataset.pluginCenter = 'overlay';
  document.body.appendChild(element);

  let closed = false;
  let disposeSolid: (() => void) | undefined;
  const close = () => {
    if(closed) return;
    closed = true;
    try {
      disposeSolid?.();
    } catch {}
    element.remove();
    if(current?.element === element) current = undefined;
  };
  disposeSolid = render(() => (
    <PluginCenter host={host} onClose={close} />
  ), element);
  element.addEventListener('mousedown', (event) => {
    if(event.target === element) close();
  });
  current = {element, close};
  return current;
}

export function closePluginCenter(): void {
  current?.close();
  current = undefined;
}
