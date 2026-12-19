vi.mock('@lib/richTextProcessor/wrapRichText', () => ({
  default: (text: string) => {
    const fragment = document.createDocumentFragment();
    fragment.append(document.createTextNode(text));
    return fragment;
  }
}));

import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {formatA2UIActionMessage} from '@/plugin/plugins/a2ui';
import {parseA2UIPayload} from '@/plugin/plugins/a2ui/protocol';
import {coerceTextFieldValue} from '@/plugin/plugins/a2ui/surface';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';

function createFakeScope() {
  const listeners = new Map<string, Set<(...args: any[]) => any>>();
  const sent: any[] = [];
  const scope: any = {
    sent,
    managers: {
      appMessagesManager: {
        sendText: vi.fn(async (options: any) => {
          sent.push(options);
        })
      }
    },
    myId: 42,
    addEventListener: vi.fn((event: string, listener: (...args: any[]) => any) => {
      if(!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    }),
    removeEventListener: vi.fn(),
    getMyId: vi.fn(() => 42)
  };
  return scope;
}

let hosts: TwebPluginHost[] = [];
let controllers: Array<{dispose: () => void}> = [];

async function bootHost() {
  resetPluginRuntime();
  const scope = createFakeScope();
  const host = new TwebPluginHost({
    silent: true,
    getRootScope: () => scope
  });
  for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
  await host.boot();
  hosts.push(host);
  setActivePluginHost(host);
  return {host, scope};
}

const flush = async() => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const M0_PAYLOAD = {
  a2ui: {
    version: 'v1.0',
    surfaceId: 'learning-prefs',
    messages: [{
      createSurface: {
        surfaceId: 'learning-prefs',
        catalogId: 'loom.basic.v1',
        dataModel: {name: '', dailyMinutes: 30},
        components: [
          {id: 'root', component: 'Column', children: ['title', 'intro', 'nameField', 'minutesField', 'submit']},
          {id: 'title', component: 'Heading', text: '登记学习偏好', level: 2},
          {id: 'intro', component: 'Text', text: '请填写你的称呼和每天计划学习的分钟数。', tone: 'muted'},
          {id: 'nameField', component: 'TextField', label: '称呼', placeholder: '你的名字', value: {'@path': '/name'}},
          {
            id: 'minutesField',
            component: 'TextField',
            label: '每天学习分钟数',
            placeholder: '30',
            inputMode: 'numeric',
            value: {'@path': '/dailyMinutes'}
          },
          {
            id: 'submit',
            component: 'Button',
            text: '提交',
            variant: 'primary',
            action: {
              event: {
                name: 'submit_preferences',
                context: {
                  name: {'@path': '/name'},
                  dailyMinutes: {'@path': '/dailyMinutes'}
                }
              }
            }
          }
        ]
      }
    }]
  }
};

const M0_TEXT = JSON.stringify(M0_PAYLOAD);

async function mountText(text: string, message: any = {peerId: 1, mid: 2}) {
  const {createSolidMessageText} = await import('@components/chat/bubbleParts/solidMessageText');
  const element = document.createElement('div');
  document.body.appendChild(element);
  const controller = createSolidMessageText(element, {
    sourceRevision: 1,
    source: {_: 'textWithEntities', text, entities: []},
    phase: 'final'
  }, {message: () => message});
  controllers.push(controller);
  return {element, controller};
}

function typeInto(element: Element, field: string, value: string) {
  const input = element.querySelector(`input[data-field="${field}"]`) as HTMLInputElement;
  expect(input, `field ${field}`).toBeTruthy();
  input.value = value;
  input.dispatchEvent(new Event('input', {bubbles: true}));
  return input;
}

function clickButton(element: Element) {
  const button = element.querySelector('button.a2ui-btn') as HTMLButtonElement;
  expect(button).toBeTruthy();
  button.click();
}

afterEach(async() => {
  for(const controller of controllers) {
    try { controller.dispose(); } catch {}
  }
  controllers = [];
  resetPluginRuntime();
  for(const host of hosts.reverse()) {
    try { await host.dispose(); } catch {}
  }
  hosts = [];
  document.body.innerHTML = '';
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
});

describe('Intelligent UI M0 client replay', () => {
  test('renders the M0 form through SolidMessageText + PluginMessageMount and submits edited values', async() => {
    const {host, scope} = await bootHost();
    const actions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));

    const {element} = await mountText(M0_TEXT, {peerId: 1, mid: 2});

    expect(element.querySelector('.tweb-plugin-message[data-plugin-renderer="a2ui"]')).toBeTruthy();
    const surface = element.querySelector('.a2ui-surface') as HTMLElement;
    expect(surface).toBeTruthy();
    expect(surface.dataset.surfaceId).toBe('learning-prefs');
    expect(surface.dataset.catalogId).toBe('loom.basic.v1');
    expect(element.querySelector('h2.a2ui-heading')?.textContent).toBe('登记学习偏好');
    expect(element.querySelector('.a2ui-text')?.textContent).toContain('每天计划学习');

    const nameInput = element.querySelector('input[data-field="nameField"]') as HTMLInputElement;
    const minutesInput = element.querySelector('input[data-field="minutesField"]') as HTMLInputElement;
    expect(nameInput.value).toBe('');
    expect(minutesInput.value).toBe('30');
    expect(minutesInput.getAttribute('inputmode')).toBe('numeric');
    expect(element.querySelector('button.a2ui-btn')?.textContent).toBe('提交');

    typeInto(element, 'nameField', '小明');
    typeInto(element, 'minutesField', '45');
    clickButton(element);
    await flush();

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      surfaceId: 'learning-prefs',
      catalogId: 'loom.basic.v1',
      name: 'submit_preferences',
      context: {name: '小明', dailyMinutes: 45},
      origin: 'user',
      messageId: '1:2'
    });
    expect(typeof actions[0].context.dailyMinutes).toBe('number');
    expect(scope.sent).toHaveLength(1);
    expect(scope.sent[0]).toEqual({
      peerId: 1,
      text: formatA2UIActionMessage(actions[0])
    });
    expect(scope.sent[0].text).toBe('[A2UI:learning-prefs] submit_preferences {"name":"小明","dailyMinutes":45}');
  });

  test('keeps numeric TextField bindings typed consistently without coercing inputMode strings', async() => {
    const {host, scope} = await bootHost();
    const actions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));

    const payload = {
      a2ui: {
        version: 'v1.0',
        surfaceId: 'types',
        messages: [{
          createSurface: {
            surfaceId: 'types',
            catalogId: 'loom.basic.v1',
            dataModel: {count: 3, minutesText: '10', code: '007', postal: '02138', label: 'abc', emptyNum: '', explicitText: '10'},
            components: [
              {id: 'root', component: 'Column', children: ['countField', 'minutesField', 'codeField', 'postalField', 'labelField', 'emptyField', 'explicitField', 'submit']},
              {id: 'countField', component: 'TextField', label: '数量', value: {'@path': '/count'}},
              {id: 'minutesField', component: 'TextField', label: '分钟', inputMode: 'numeric', value: {'@path': '/minutesText'}},
              {id: 'codeField', component: 'TextField', label: '编码', inputMode: 'numeric', value: {'@path': '/code'}},
              {id: 'postalField', component: 'TextField', label: '邮编', inputMode: 'numeric', value: {'@path': '/postal'}},
              {id: 'labelField', component: 'TextField', label: '标签', value: {'@path': '/label'}},
              {id: 'emptyField', component: 'TextField', label: '空数字', inputMode: 'numeric', value: {'@path': '/emptyNum'}},
              {id: 'explicitField', component: 'TextField', label: '显式数字', valueType: 'number', value: {'@path': '/explicitText'}},
              {
                id: 'submit',
                component: 'Button',
                text: '提交',
                action: {
                  event: {
                    name: 'submit',
                    context: {
                      count: {'@path': '/count'},
                      minutesText: {'@path': '/minutesText'},
                      code: {'@path': '/code'},
                      postal: {'@path': '/postal'},
                      label: {'@path': '/label'},
                      emptyNum: {'@path': '/emptyNum'},
                      explicitText: {'@path': '/explicitText'}
                    }
                  }
                }
              }
            ]
          }
        }]
      }
    };
    const {element} = await mountText(JSON.stringify(payload), {peerId: 1, mid: 3});

    // inputMode="numeric" is a keyboard hint only: numeric-looking strings stay
    // strings (leading zeros preserved), and an explicit valueType="number"
    // normalizes its numeric-looking initial string so submit type is stable.
    const minutesInput = element.querySelector('input[data-field="minutesField"]') as HTMLInputElement;
    const postalInput = element.querySelector('input[data-field="postalField"]') as HTMLInputElement;
    const codeInput = element.querySelector('input[data-field="codeField"]') as HTMLInputElement;
    const explicitInput = element.querySelector('input[data-field="explicitField"]') as HTMLInputElement;
    expect(minutesInput.value).toBe('10');
    expect(postalInput.value).toBe('02138');
    expect(codeInput.value).toBe('007');
    expect(explicitInput.value).toBe('10');

    clickButton(element);
    await flush();
    expect(actions[0].context).toEqual({
      count: 3,
      minutesText: '10',
      code: '007',
      postal: '02138',
      label: 'abc',
      emptyNum: '',
      explicitText: 10
    });
    expect(typeof actions[0].context.minutesText).toBe('string');
    expect(typeof actions[0].context.explicitText).toBe('number');

    typeInto(element, 'countField', '8');
    typeInto(element, 'minutesField', '20');
    typeInto(element, 'codeField', '009');
    typeInto(element, 'postalField', '00123');
    typeInto(element, 'labelField', '小明');
    typeInto(element, 'emptyField', '12');
    clickButton(element);
    await flush();
    expect(actions[1].context).toEqual({
      count: 8,
      minutesText: '20',
      code: '009',
      postal: '00123',
      label: '小明',
      emptyNum: '12',
      explicitText: 10
    });
    expect(typeof actions[1].context.count).toBe('number');
    expect(typeof actions[1].context.minutesText).toBe('string');
    expect(typeof actions[1].context.code).toBe('string');
    expect(typeof actions[1].context.postal).toBe('string');
    // inputMode stays a keyboard hint: a field whose bound value was an empty
    // string and has no explicit valueType still stores text as a string.
    expect(typeof actions[1].context.emptyNum).toBe('string');

    // Invalid numeric input is preserved as text, and numeric intent survives it.
    typeInto(element, 'countField', 'abc');
    clickButton(element);
    await flush();
    expect(actions[2].context.count).toBe('abc');
    typeInto(element, 'countField', '9');
    clickButton(element);
    await flush();
    expect(actions[3].context.count).toBe(9);

    // Clearing a numeric field stores "" (never 0) and a later number still stores a number.
    typeInto(element, 'countField', '');
    clickButton(element);
    await flush();
    expect(actions[4].context.count).toBe('');
    typeInto(element, 'countField', '12');
    clickButton(element);
    await flush();
    expect(actions[5].context.count).toBe(12);
    expect(actions[5].context.minutesText).toBe('20');
    expect(actions[5].context.postal).toBe('00123');

    // Explicit numeric declaration: empty stays empty, decimal works, invalid stays string.
    typeInto(element, 'explicitField', '');
    clickButton(element);
    await flush();
    expect(actions[6].context.explicitText).toBe('');
    typeInto(element, 'explicitField', '2.5');
    clickButton(element);
    await flush();
    expect(actions[7].context.explicitText).toBe(2.5);
    typeInto(element, 'explicitField', '2.5x');
    clickButton(element);
    await flush();
    expect(actions[8].context.explicitText).toBe('2.5x');

    expect(coerceTextFieldValue('45', true)).toBe(45);
    expect(coerceTextFieldValue(' 45.5 ', true)).toBe(45.5);
    expect(coerceTextFieldValue('007', true)).toBe(7);
    expect(coerceTextFieldValue('', true)).toBe('');
    expect(coerceTextFieldValue('45abc', true)).toBe('45abc');
    expect(coerceTextFieldValue('007', false)).toBe('007');
    expect(scope.sent.length).toBe(9);
  });

  test('isolates two messages by message and surface, including messages sharing a surfaceId', async() => {
    const {host, scope} = await bootHost();
    const actions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));

    const makePayload = (surfaceId: string, name: string, minutes: number) => ({
      a2ui: {
        version: 'v1.0',
        surfaceId,
        messages: [{
          createSurface: {
            surfaceId,
            catalogId: 'loom.basic.v1',
            dataModel: {name, dailyMinutes: minutes},
            components: [
              {id: 'root', component: 'Column', children: ['nameField', 'minutesField', 'submit']},
              {id: 'nameField', component: 'TextField', label: '称呼', value: {'@path': '/name'}},
              {id: 'minutesField', component: 'TextField', label: '分钟', inputMode: 'numeric', value: {'@path': '/dailyMinutes'}},
              {
                id: 'submit',
                component: 'Button',
                text: '提交',
                action: {
                  event: {
                    name: 'submit',
                    context: {name: {'@path': '/name'}, dailyMinutes: {'@path': '/dailyMinutes'}}
                  }
                }
              }
            ]
          }
        }]
      }
    });

    const a = await mountText(JSON.stringify(makePayload('surface-a', '', 30)), {peerId: 1, mid: 10});
    const b = await mountText(JSON.stringify(makePayload('surface-b', '', 30)), {peerId: 1, mid: 11});
    typeInto(a.element, 'nameField', '甲');
    typeInto(a.element, 'minutesField', '10');
    typeInto(b.element, 'nameField', '乙');
    typeInto(b.element, 'minutesField', '20');
    clickButton(a.element);
    clickButton(b.element);
    await flush();

    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({
      surfaceId: 'surface-a',
      messageId: '1:10',
      context: {name: '甲', dailyMinutes: 10}
    });
    expect(actions[1]).toMatchObject({
      surfaceId: 'surface-b',
      messageId: '1:11',
      context: {name: '乙', dailyMinutes: 20}
    });
    expect(scope.sent.map((entry: any) => entry.text)).toEqual([
      '[A2UI:surface-a] submit {"name":"甲","dailyMinutes":10}',
      '[A2UI:surface-b] submit {"name":"乙","dailyMinutes":20}'
    ]);

    // Same surfaceId, two different messages (different messageId): state must not leak.
    const c = await mountText(JSON.stringify(makePayload('shared-surface', '', 30)), {peerId: 1, mid: 20});
    const d = await mountText(JSON.stringify(makePayload('shared-surface', '', 30)), {peerId: 1, mid: 21});
    typeInto(c.element, 'nameField', '丙');
    typeInto(c.element, 'minutesField', '33');
    typeInto(d.element, 'nameField', '丁');
    typeInto(d.element, 'minutesField', '44');
    clickButton(c.element);
    clickButton(d.element);
    await flush();

    expect(actions).toHaveLength(4);
    expect(actions[2]).toMatchObject({
      surfaceId: 'shared-surface',
      messageId: '1:20',
      context: {name: '丙', dailyMinutes: 33}
    });
    expect(actions[3]).toMatchObject({
      surfaceId: 'shared-surface',
      messageId: '1:21',
      context: {name: '丁', dailyMinutes: 44}
    });
    const service = host.getService<any>('a2ui');
    const sharedSummaries = service.listSurfaces().filter((entry: any) => entry.surfaceId === 'shared-surface');
    expect(sharedSummaries).toHaveLength(2);
    expect(sharedSummaries.map((entry: any) => entry.messageId).sort()).toEqual(['1:20', '1:21']);
    expect(service.getSurface('shared-surface', '1:20')?.getData('/dailyMinutes')).toBe(33);
    expect(service.getSurface('shared-surface', '1:21')?.getData('/dailyMinutes')).toBe(44);

    // Even without a messageId in context, two rendered surfaces stay separate in the
    // service registry (previously the second overwrote the first).
    const e = await mountText(JSON.stringify(makePayload('shared-no-id', '', 30)), {});
    const f = await mountText(JSON.stringify(makePayload('shared-no-id', '', 30)), {});
    expect(e.element.querySelectorAll('.a2ui-surface')).toHaveLength(1);
    expect(f.element.querySelectorAll('.a2ui-surface')).toHaveLength(1);
    const noIdSummaries = service.listSurfaces().filter((entry: any) => entry.surfaceId === 'shared-no-id');
    expect(noIdSummaries).toHaveLength(2);
    const eInputId = (e.element.querySelector('input[data-field="nameField"]') as HTMLInputElement).id;
    const fInputId = (f.element.querySelector('input[data-field="nameField"]') as HTMLInputElement).id;
    expect(eInputId).not.toBe(fInputId);
  });

  test('degrades invalid payloads, plain text, unknown components and disabled plugin without white screen', async() => {
    const {host} = await bootHost();

    // Unknown child component: error card for that node, siblings still render.
    const unknownPayload = {
      a2ui: {
        version: 'v1.0',
        surfaceId: 'unknown-child',
        messages: [{
          createSurface: {
            surfaceId: 'unknown-child',
            catalogId: 'loom.basic.v1',
            components: [
              {id: 'root', component: 'Column', children: ['title', 'mystery', 'tail']},
              {id: 'title', component: 'Heading', text: '已知标题'},
              {id: 'mystery', component: 'AlienWidget', text: '???'},
              {id: 'tail', component: 'Text', text: '仍然可见'}
            ]
          }
        }]
      }
    };
    const unknown = await mountText(JSON.stringify(unknownPayload), {peerId: 1, mid: 30});
    expect(unknown.element.querySelector('.a2ui-surface')).toBeTruthy();
    expect(unknown.element.querySelector('h2.a2ui-heading')?.textContent).toBe('已知标题');
    expect(unknown.element.querySelector('.a2ui-error')?.textContent).toContain('未注册组件：AlienWidget');
    expect(unknown.element.textContent).toContain('仍然可见');

    // Unknown root component: no white screen, clear error card.
    const unknownRootPayload = {
      a2ui: {
        version: 'v1.0',
        surfaceId: 'unknown-root',
        messages: [{
          createSurface: {
            surfaceId: 'unknown-root',
            catalogId: 'loom.basic.v1',
            components: [{id: 'root', component: 'AlienRoot'}]
          }
        }]
      }
    };
    const unknownRoot = await mountText(JSON.stringify(unknownRootPayload), {peerId: 1, mid: 31});
    expect(unknownRoot.element.querySelector('.a2ui-surface')).toBeTruthy();
    expect(unknownRoot.element.querySelector('.a2ui-error')?.textContent).toContain('未注册组件：AlienRoot');

    // Invalid fenced JSON falls back to the regular Markdown renderer.
    const badFence = await mountText('```a2ui\n{"a2ui": {"surfaceId": "x", "messages": [\n```', {peerId: 1, mid: 32});
    expect(badFence.element.querySelector('.a2ui-surface')).toBeNull();
    expect(badFence.element.querySelector('.tweb-plugin-message[data-plugin-renderer="markdown"]')).toBeTruthy();
    expect(badFence.element.textContent).toContain('a2ui');

    // Plain text and ordinary JSON must not be mistaken for A2UI.
    const plain = await mountText('普通文本消息，没有结构。', {peerId: 1, mid: 33});
    expect(plain.element.querySelector('.a2ui-surface')).toBeNull();
    expect(plain.element.querySelector('.tweb-plugin-message')).toBeNull();
    expect(plain.element.textContent).toContain('普通文本消息，没有结构。');

    const ordinaryJson = await mountText('{"hello": "world"}', {peerId: 1, mid: 34});
    expect(ordinaryJson.element.querySelector('.a2ui-surface')).toBeNull();
    expect(ordinaryJson.element.textContent).toContain('{"hello": "world"}');

    const truncated = M0_TEXT.slice(0, 140);
    expect(parseA2UIPayload(truncated)).toBeNull();
    const truncatedView = await mountText(truncated, {peerId: 1, mid: 36});
    expect(truncatedView.element.querySelector('.a2ui-surface')).toBeNull();
    expect(truncatedView.element.textContent).toContain('"a2ui"');

    expect(parseA2UIPayload('{"a2ui": {"version": "v1.0"}}')).toBeNull();
    expect(parseA2UIPayload('{"hello": "world"}')).toBeNull();
    expect(parseA2UIPayload('```a2ui\n[1,2,3]\n```')).toBeNull();
    expect(parseA2UIPayload('```a2ui\n{"a2ui": {"surfaceId": "x", "messages": [\n```')).toBeNull();

    // Disabling the a2ui plugin falls back to the original text path, re-enabling restores it.
    const live = await mountText(M0_TEXT, {peerId: 1, mid: 35});
    expect(live.element.querySelector('.a2ui-surface')).toBeTruthy();
    await host.disable('a2ui');
    expect(live.element.querySelector('.a2ui-surface')).toBeNull();
    expect(live.element.textContent).toContain('"dailyMinutes":30');
    const fencedWhileDisabled = await mountText('```a2ui\n' + M0_TEXT + '\n```', {peerId: 1, mid: 37});
    expect(fencedWhileDisabled.element.querySelector('.a2ui-surface')).toBeNull();
    expect(fencedWhileDisabled.element.querySelector('.tweb-plugin-message[data-plugin-renderer="markdown"]')).toBeTruthy();
    await host.enable('a2ui');
    expect(live.element.querySelector('.a2ui-surface')).toBeTruthy();
  });
});
