import {appendToolbarSlotButtons, DEFAULT_TOOLBAR_BUTTON_ORDER} from '@components/richMessageInput/toolbarSlots';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';
import type {BuiltinPlugin} from '@/plugin/types';

let host: TwebPluginHost | undefined;

beforeEach(() => {
  resetPluginRuntime();
});

afterEach(async() => {
  if(host) {
    await host.dispose();
    host = undefined;
  }
  resetPluginRuntime();
  document.body.innerHTML = '';
});

async function bootHost(extra: BuiltinPlugin[] = []) {
  resetPluginRuntime();
  const nextHost = new TwebPluginHost({silent: true, getRootScope: () => ({managers: {}} as any)});
  for(const plugin of [...BUILTIN_PLUGINS, ...extra]) nextHost.registerPlugin(plugin);
  await nextHost.boot();
  setActivePluginHost(nextHost);
  return nextHost;
}

function makeButtons() {
  const buttons: Record<string, HTMLElement> = {};
  for(const key of DEFAULT_TOOLBAR_BUTTON_ORDER) {
    const button = document.createElement('button');
    button.dataset.key = key;
    buttons[key] = button;
  }
  return buttons;
}

function assemble() {
  const container = document.createElement('div');
  const buttons = makeButtons();
  appendToolbarSlotButtons(container, {buttons});
  return {container, buttons};
}

test('composer.toolbar slot plugins own toolbar buttons, hide via config, and fall back when disabled', async() => {
  host = await bootHost();

  const base = assemble();
  expect(base.container.children.length).toBe(7);
  expect([...base.container.children].map((el) => (el as HTMLElement).dataset.key)).toEqual(DEFAULT_TOOLBAR_BUTTON_ORDER);

  await host.setPluginConfig('ui.composer.toolbar.insert', {hiddenKeys: ['link', 'math']});
  const hidden = assemble();
  expect(hidden.container.children.length).toBe(5);
  expect([...hidden.container.children].map((el) => (el as HTMLElement).dataset.key))
  .toEqual(['ai', 'plus', 'list', 'table', 'code']);

  await host.disable('ui.composer.toolbar.insert');
  const fallback = assemble();
  expect(fallback.container.children.length).toBe(7);
  expect([...fallback.container.children].map((el) => (el as HTMLElement).dataset.key)).toEqual(DEFAULT_TOOLBAR_BUTTON_ORDER);

  await host.setPluginConfig('ui.composer.toolbar.ai', {hiddenKeys: ['ai']});
  const noAi = assemble();
  expect(noAi.container.children.length).toBe(6);
  expect(noAi.container.querySelector('[data-key="ai"]')).toBeNull();
});

test('composer.toolbar.extra appends declarative buttons in priority order', async() => {
  const makeExtra = (id: string, priority: number, text: string): BuiltinPlugin => ({
    manifest: {
      id, name: id, version: '1.0.0', visibility: 'external', order: 200,
      contributes: {ui: [{
        slot: 'composer.toolbar.extra',
        id,
        priority,
        schema: {type: 'element', tag: 'button', className: `extra-${id}`, text}
      }]}
    },
    component: {name: id, inject: [], apply() {}}
  });
  host = await bootHost([makeExtra('ext.extra-low', 1, 'low'), makeExtra('ext.extra-high', 5, 'high')]);
  const {container} = assemble();
  const children = [...container.children].slice(7) as HTMLElement[];
  expect(children.map((el) => el.textContent)).toEqual(['high', 'low']);
});
