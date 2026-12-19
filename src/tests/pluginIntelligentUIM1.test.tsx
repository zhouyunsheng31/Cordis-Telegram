import {afterEach, describe, expect, test, vi} from 'vitest';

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
import {computeBudgetSummary, pricePerUnit} from '@/plugin/plugins/a2ui/intelligent/compute';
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
  const host = new TwebPluginHost({silent: true, getRootScope: () => scope});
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

async function waitFor(check: () => boolean, timeout = 8000, label = 'condition') {
  const started = Date.now();
  while(!check()) {
    if(Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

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

function setInput(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('input', {bubbles: true}));
}

function getButton(element: Element, nodeId: string) {
  return element.querySelector(`button[data-node-id="${nodeId}"]`) as HTMLButtonElement;
}

function configuratorPayload(overrides: {cpuPrice?: number; title?: string; extra?: boolean; dataModel?: any} = {}) {
  const cpuPrice = overrides.cpuPrice ?? 20;
  const components: any[] = [
    {id: 'root', component: 'Column', children: ['title', 'hint', 'cpu', 'memory', 'storage', 'budget', 'remainingText', 'comparison', 'nameField', 'actions', ...(overrides.extra ? ['extra'] : [])], gap: 10},
    {id: 'title', component: 'Heading', text: overrides.title ?? '配置器', level: 2},
    {id: 'hint', component: 'Text', text: '模拟估价，非真实报价', tone: 'muted', size: 'caption'},
    {id: 'cpu', component: 'Slider', label: 'CPU', min: 1, max: 8, step: 1, unit: '核', value: {'@path': '/cpu'}},
    {id: 'memory', component: 'SegmentedControl', label: '内存', options: [
      {value: 2, label: '2 GB'}, {value: 4, label: '4 GB'}, {value: 8, label: '8 GB'}, {value: 16, label: '16 GB'}
    ], value: {'@path': '/memory'}},
    {id: 'storage', component: 'NumberField', label: '存储', min: 20, max: 200, step: 20, unit: 'GB', value: {'@path': '/storage'}},
    {
      id: 'budget',
      component: 'BudgetSummary',
      title: '模拟月估价',
      budget: {'@path': '/budget'},
      currency: '¥',
      period: '/ 月',
      items: [
        {key: 'cpu', label: 'CPU', unit: '核', path: '/cpu', unitPrice: cpuPrice},
        {key: 'memory', label: '内存', unit: 'GB', path: '/memory', unitPrice: 6},
        {key: 'storage', label: '存储', unit: 'GB', path: '/storage', unitPrice: 0.2}
      ],
      derivedPaths: {total: '/derived/total', remaining: '/derived/remaining', over: '/derived/over', overBudget: '/derived/overBudget'}
    },
    {id: 'remainingText', component: 'Text', text: {'@path': '/derived/remaining'}, prefix: '剩余 ¥', tone: 'muted'},
    {
      id: 'comparison',
      component: 'Table',
      caption: '方案对比',
      columns: [{key: 'plan', label: '方案'}, {key: 'cpu', label: 'CPU', align: 'end'}, {key: 'memory', label: '内存', align: 'end'}, {key: 'cost', label: '月费', align: 'end'}],
      rows: [
        {plan: '初始建议', cpu: '2 核', memory: '4 GB', cost: '¥72'},
        {plan: '当前选择', cpu: {'@path': '/cpu'}, memory: {'@path': '/memory'}, cost: {'@path': '/derived/total'}}
      ]
    },
    {id: 'nameField', component: 'TextField', label: '配置名', placeholder: '给这套配置起个名字', value: {'@path': '/name'}},
    {id: 'actions', component: 'Row', children: ['copy', 'submit']},
    {
      id: 'copy',
      component: 'Button',
      text: '复制配置',
      variant: 'tonal',
      action: {
        host: 'copy',
        context: {
          cpu: {'@path': '/cpu'}, memory: {'@path': '/memory'}, storage: {'@path': '/storage'},
          total: {'@path': '/derived/total'}, budget: {'@path': '/budget'}
        },
        template: 'CPU {cpu} 核 / 内存 {memory} GB / 存储 {storage} GB / 月费 ¥{total} / 预算 ¥{budget}'
      }
    },
    {
      id: 'submit',
      component: 'Button',
      text: '帮我选',
      variant: 'primary',
      busyText: '分析中…',
      action: {
        event: {
          name: 'analyze_config',
          context: {
            cpu: {'@path': '/cpu'}, memory: {'@path': '/memory'}, storage: {'@path': '/storage'},
            budget: {'@path': '/budget'}, total: {'@path': '/derived/total'},
            remaining: {'@path': '/derived/remaining'}, overBudget: {'@path': '/derived/overBudget'}
          }
        }
      }
    }
  ];
  if(overrides.extra) {
    components.push({id: 'extra', component: 'Text', text: '报价版本 v2', tone: 'accent'});
  }
  return {
    a2ui: {
      version: 'v1.0',
      surfaceId: 'configurator',
      messages: [{
        createSurface: {
          surfaceId: 'configurator',
          catalogId: 'intelligent.ui.v1',
          dataModel: overrides.dataModel ?? {cpu: 2, memory: 4, storage: 40, budget: 100, name: ''},
          components
        }
      }]
    }
  };
}

function todoPayload() {
  return {
    a2ui: {
      version: 'v1.0',
      surfaceId: 'todos',
      messages: [{
        createSurface: {
          surfaceId: 'todos',
          catalogId: 'intelligent.ui.v1',
          dataModel: {
            filter: 'all',
            todos: [
              {id: 't1', title: '写周报', done: false, date: '2026-12-20', note: '给方妍'},
              {id: 't2', title: '买牛奶', done: true, date: '', note: ''}
            ]
          },
          components: [
            {id: 'root', component: 'Column', children: ['title', 'filter', 'list'], gap: 10},
            {id: 'title', component: 'Heading', text: '今天的待办', level: 3},
            {id: 'filter', component: 'SegmentedControl', label: '显示', options: [
              {value: 'all', label: '全部'}, {value: 'active', label: '未完成'}, {value: 'done', label: '已完成'}
            ], value: {'@path': '/filter'}},
            {id: 'list', component: 'List', bind: '/todos', filter: {'@path': '/filter'}, title: '清单', itemTitleField: 'title', itemDoneField: 'done', itemDateField: 'date', itemNoteField: 'note', addLabel: '添加待办', placeholder: '新的待办…', emptyText: '还没有待办', countLabel: '今日'}
          ]
        }
      }]
    }
  };
}

function budget(element: Element) {
  return element.querySelector('[data-node-id="budget"]') as HTMLElement;
}

function clickSegment(element: Element, nodeId: string, label: string) {
  const root = element.querySelector(`[data-node-id="${nodeId}"]`);
  const items = [...(root?.querySelectorAll('.iui-seg__item') ?? [])] as HTMLElement[];
  const target = items.find((item) => item.textContent?.trim() === label);
  expect(target, `segment ${label}`).toBeTruthy();
  const radio = target!.querySelector('input[type="radio"]') as HTMLInputElement | null;
  if(radio) radio.click(); else target!.click();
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

describe('Intelligent UI M1 client', () => {
  test('configurator: live local binding, drag without model calls, copy and submit latest snapshot', async() => {
    const {host, scope} = await bootHost();
    const actions: any[] = [];
    const submissions: any[] = [];
    const hostActions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));
    host.root.on('tweb/intelligent-ui-submission' as any, (payload: any) => submissions.push(payload));
    host.root.on('tweb/intelligent-ui-host-action' as any, (payload: any) => hostActions.push(payload));

    const {element} = await mountText(JSON.stringify(configuratorPayload()), {peerId: 1, mid: 101});
    await waitFor(() => !!element.querySelector('[data-node-id="cpu"] [role="slider"]') &&
      !!element.querySelector('[data-node-id="memory"] .iui-seg__item') &&
      !!element.querySelector('[data-node-id="storage"] input'), 10000, 'intelligent controls loaded');
    await flush();
    // Initial 2 cores / 4 GB / 40 GB = ¥72, remaining ¥28.
    expect(element.querySelector('.a2ui-surface')?.getAttribute('data-intelligent')).toBe('1');
    expect(budget(element).dataset.total).toBe('72');
    expect(budget(element).dataset.remaining).toBe('28');
    expect(budget(element).dataset.overBudget).toBe('false');
    expect(budget(element).querySelector('[data-role="budget-status"]')?.textContent).toContain('剩余 ¥28');
    expect(budget(element).querySelector('[data-role="budget-total"]')?.textContent).toContain('¥72');
    expect(element.querySelector('[data-node-id="remainingText"]')?.textContent).toBe('剩余 ¥28');
    const table = element.querySelector('[data-node-id="comparison"] table') as HTMLTableElement;
    expect(table).toBeTruthy();
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table.textContent).toContain('方案对比');
    expect(table.textContent).toContain('初始建议');
    const currentRowCells = () => [...table.querySelectorAll('tbody tr')[1].querySelectorAll('td')].map((cell) => cell.textContent);
    expect(currentRowCells()).toEqual(['当前选择', '2', '4', '72']);

    // Slider: 2 -> 4 cores via keyboard on the Ark UI thumb.
    const thumb = element.querySelector('[data-node-id="cpu"] [role="slider"]') as HTMLElement;
    expect(thumb.getAttribute('aria-valuenow')).toBe('2');
    thumb.focus();
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', code: 'ArrowRight', bubbles: true}));
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', code: 'ArrowRight', bubbles: true}));
    await waitFor(() => budget(element).dataset.total === '112', 2000, 'CPU=4 total 112');
    expect(budget(element).dataset.over).toBe('12');
    expect(budget(element).dataset.remaining).toBe('-12');
    expect(budget(element).dataset.overBudget).toBe('true');
    expect(budget(element).querySelector('[data-role="budget-status"]')?.textContent).toBe('超出 ¥12');
    expect(element.querySelector('[data-node-id="remainingText"]')?.textContent).toBe('剩余 ¥-12');
    expect(currentRowCells()).toEqual(['当前选择', '4', '4', '112']);

    // SegmentedControl: 4 GB -> 2 GB => ¥100, exactly the budget.
    clickSegment(element, 'memory', '2 GB');
    await waitFor(() => budget(element).dataset.total === '100', 2000, 'memory=2 total 100');
    expect(budget(element).dataset.remaining).toBe('0');
    expect(budget(element).dataset.over).toBe('0');
    expect(budget(element).dataset.overBudget).toBe('false');
    expect(budget(element).querySelector('[data-role="budget-status"]')?.textContent).toContain('刚好用完');
    expect(currentRowCells()).toEqual(['当前选择', '4', '2', '100']);

    // NumberField: keyboard step +20 -> storage 60 -> 104 (over 4), then -20 back to 40 -> 100.
    const numberInput = element.querySelector('[data-node-id="storage"] input') as HTMLInputElement;
    numberInput.focus();
    numberInput.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', code: 'ArrowUp', bubbles: true}));
    await waitFor(() => budget(element).dataset.total === '104', 2000, 'storage=60 total 104');
    expect(numberInput.value).toBe('60');
    numberInput.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', code: 'ArrowDown', bubbles: true}));
    await waitFor(() => budget(element).dataset.total === '100', 2000, 'storage=40 total 100');
    expect(numberInput.value).toBe('40');

    // NumberField exact typed input also updates live.
    setInput(numberInput, '60');
    await waitFor(() => budget(element).dataset.total === '104', 2000, 'typed storage=60 total 104');
    setInput(numberInput, '40');
    await waitFor(() => budget(element).dataset.total === '100', 2000, 'typed storage=40 total 100');

    // Continuous 20 slider changes never trigger an action or model call.
    thumb.focus();
    const currentValue = () => Number(thumb.getAttribute('aria-valuenow'));
    let moved = 0;
    let lastValue = currentValue();
    for(let i = 0; i < 20; i++) {
      const key = currentValue() >= 5 ? 'ArrowLeft' : 'ArrowRight';
      thumb.dispatchEvent(new KeyboardEvent('keydown', {key, code: key, bubbles: true}));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if(currentValue() !== lastValue) {
        moved += 1;
        lastValue = currentValue();
      }
    }
    expect(moved).toBe(20);
    expect(currentValue()).toBe(4);
    expect(actions).toHaveLength(0);
    expect(scope.sent).toHaveLength(0);
    await waitFor(() => budget(element).dataset.total === '100', 2000, 'back to 100 after 20 moves');

    // Host copy uses current values and never sends a chat message.
    getButton(element, 'copy').click();
    await waitFor(() => hostActions.length === 1, 2000, 'copy host action');
    expect(hostActions[0]).toMatchObject({
      host: 'copy',
      surfaceId: 'configurator',
      messageId: '1:101',
      context: {cpu: 4, memory: 2, storage: 40, total: 100, budget: 100},
      text: 'CPU 4 核 / 内存 2 GB / 存储 40 GB / 月费 ¥100 / 预算 ¥100'
    });
    expect(scope.sent).toHaveLength(0);
    expect(actions).toHaveLength(0);

    // Submit carries the latest values, a unique submission id and a version.
    const submit = getButton(element, 'submit');
    expect(submit.textContent).toBe('帮我选');
    submit.click();
    await flush();
    await waitFor(() => actions.length === 1, 2000, 'submit action');
    expect(actions[0]).toMatchObject({
      surfaceId: 'configurator',
      catalogId: 'intelligent.ui.v1',
      name: 'analyze_config',
      messageId: '1:101',
      context: {
        cpu: 4, memory: 2, storage: 40, budget: 100,
        total: 100, remaining: 0, overBudget: false
      }
    });
    expect(typeof actions[0].submissionId).toBe('string');
    expect(actions[0].submissionId.length).toBeGreaterThan(6);
    expect(actions[0].version).toBe(1);
    expect(actions[0].snapshot).toMatchObject({cpu: 4, memory: 2, storage: 40, budget: 100});
    expect(scope.sent).toHaveLength(1);
    expect(scope.sent[0]).toEqual({
      peerId: 1,
      text: formatA2UIActionMessage(actions[0])
    });
    expect(submissions).toHaveLength(1);
    expect(submissions[0].submissionId).toBe(actions[0].submissionId);
    expect(submissions[0].snapshot.cpu).toBe(4);

    // Duplicate click while the same submission is pending is ignored.
    submit.click();
    await flush();
    expect(actions).toHaveLength(1);
    expect(scope.sent).toHaveLength(1);

    // Structured submission is available through the service for M2.
    const service = host.getService<any>('a2ui');
    const stored = service.listSubmissions('configurator', '1:101');
    expect(stored).toHaveLength(1);
    expect(stored[0].context.total).toBe(100);
    expect(service.getLastSubmission('configurator', '1:101')?.submissionId).toBe(actions[0].submissionId);

    // Committed snapshot is separate from the local draft: editing after submit
    // changes the draft, not the submitted snapshot.
    thumb.focus();
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', code: 'ArrowRight', bubbles: true}));
    await waitFor(() => budget(element).dataset.total === '120', 2000, 'draft cpu=5 after submit');
    const surface = service.getSurface('configurator', '1:101');
    expect(surface.dataModel.cpu).toBe(5);
    expect(surface.lastSubmittedModel.cpu).toBe(4);
    expect(surface.lastSubmittedModel.derived.total).toBe(100);
    expect(surface.lastSubmission.snapshot.cpu).toBe(4);
    expect(surface.lastSubmission.snapshot.derived.total).toBe(100);
    expect(surface.submissions).toHaveLength(1);
  });

  test('todo dynamic list: add/remove/toggle/conditional display/count, stable ids and isolation', async() => {
    const {host} = await bootHost();
    const {element} = await mountText(JSON.stringify(todoPayload()), {peerId: 1, mid: 201});
    await waitFor(() => !!element.querySelector('[data-node-id="list"] [data-role="list-item"]') &&
      !!element.querySelector('[data-node-id="filter"] .iui-seg__item'), 10000, 'todo list loaded');
    await flush();

    const list = () => element.querySelector('[data-node-id="list"]') as HTMLElement;
    const count = () => list().querySelector('[data-role="list-count"]') as HTMLElement;
    const row = (id: string) => list().querySelector(`[data-role="list-item"][data-item-id="${id}"]`) as HTMLElement | null;
    expect(count().dataset.total).toBe('2');
    expect(count().dataset.done).toBe('1');
    expect(count().dataset.active).toBe('1');
    expect(list().querySelectorAll('[data-role="list-item"]')).toHaveLength(2);

    // Conditional display: t1 has a date hint, t2 (date empty) does not.
    expect(row('t1')!.querySelector('[data-role="date-hint"]')).toBeTruthy();
    expect(row('t2')!.querySelector('[data-role="date-hint"]')).toBeNull();
    expect((row('t1')!.querySelector('[data-role="item-date"]') as HTMLInputElement).value).toBe('2026-12-20');

    // Clearing the date hides the hint while the item remains.
    const dateInput = row('t1')!.querySelector('[data-role="item-date"]') as HTMLInputElement;
    setInput(dateInput, '');
    await flush();
    expect(row('t1')).toBeTruthy();
    expect(row('t1')!.querySelector('[data-role="date-hint"]')).toBeNull();

    // Toggle t1 done -> counts update; t2 stays done.
    (row('t1')!.querySelector('[data-role="item-done"]') as HTMLInputElement).click();
    await flush();
    expect(count().dataset.done).toBe('2');
    expect(count().dataset.active).toBe('0');
    expect(row('t1')!.dataset.done).toBe('true');

    // Filter to active -> empty state; counts still reflect all items.
    clickSegment(element, 'filter', '未完成');
    await flush();
    expect(list().querySelectorAll('[data-role="list-item"]')).toHaveLength(0);
    expect(list().querySelector('[data-role="list-empty"]')).toBeTruthy();
    expect(count().dataset.total).toBe('2');
    expect(count().dataset.done).toBe('2');
    clickSegment(element, 'filter', '全部');
    await flush();
    expect(list().querySelectorAll('[data-role="list-item"]')).toHaveLength(2);

    // Add a new todo via the input + button.
    const addInput = list().querySelector('[data-role="list-add-input"]') as HTMLInputElement;
    setInput(addInput, '新的待办');
    (list().querySelector('[data-role="list-add"]') as HTMLButtonElement).click();
    await flush();
    expect(count().dataset.total).toBe('3');
    expect(count().dataset.active).toBe('1');
    expect(count().dataset.done).toBe('2');
    expect(addInput.value).toBe('');
    const added = row('item-1');
    expect(added).toBeTruthy();
    expect((added!.querySelector('[data-role="item-title"]') as HTMLInputElement).value).toBe('新的待办');

    // Delete t2; t1 and the added item keep their DOM nodes (stable key by id).
    const addedNode = row('item-1');
    const t1Node = row('t1');
    (row('t2')!.querySelector('[data-role="item-remove"]') as HTMLButtonElement).click();
    await flush();
    expect(row('t2')).toBeNull();
    expect(row('item-1')).toBe(addedNode);
    expect(row('t1')).toBe(t1Node);
    expect(count().dataset.total).toBe('2');
    expect(count().dataset.done).toBe('1');
    expect(count().dataset.active).toBe('1');

    // A second message with the same surfaceId but different messageId is isolated.
    const second = await mountText(JSON.stringify(todoPayload()), {peerId: 1, mid: 202});
    await waitFor(() => !!second.element.querySelector('[data-node-id="list"] [data-role="list-item"]'), 10000, 'second list loaded');
    const secondList = () => second.element.querySelector('[data-node-id="list"]') as HTMLElement;
    const secondCount = () => secondList().querySelector('[data-role="list-count"]') as HTMLElement;
    expect(secondCount().dataset.total).toBe('2');
    expect(secondCount().dataset.done).toBe('1');
    expect(secondList().querySelectorAll('[data-role="list-item"]')).toHaveLength(3 - 1);
    expect(secondList().querySelector('[data-item-id="item-1"]')).toBeNull();
    // Mutating the second does not touch the first.
    const secondAdd = secondList().querySelector('[data-role="list-add-input"]') as HTMLInputElement;
    setInput(secondAdd, '第二条消息的待办');
    (secondList().querySelector('[data-role="list-add"]') as HTMLButtonElement).click();
    await flush();
    expect(secondCount().dataset.total).toBe('3');
    expect(count().dataset.total).toBe('2');
    expect(row('item-1')).toBe(addedNode);

    // Scroll-unmount/remount restores the draft from session storage for message 1.
    controllers[0].dispose();
    controllers.shift();
    element.remove();
    const remounted = await mountText(JSON.stringify(todoPayload()), {peerId: 1, mid: 201});
    await waitFor(() => !!remounted.element.querySelector('[data-node-id="list"] [data-role="list-item"]'), 10000, 'remounted list loaded');
    const remountList = remounted.element.querySelector('[data-node-id="list"]') as HTMLElement;
    const remountCount = remountList.querySelector('[data-role="list-count"]') as HTMLElement;
    expect(remountCount.dataset.total).toBe('2');
    expect(remountCount.dataset.done).toBe('1');
    expect(remountCount.dataset.active).toBe('1');
    expect(remountList.querySelector('[data-item-id="t2"]')).toBeNull();
    expect(remountList.querySelector('[data-item-id="item-1"]')).toBeTruthy();
    expect((remountList.querySelector('[data-item-id="t1"] [data-role="date-hint"]'))).toBeNull();
  });

  test('stable update preserves focus, typed draft, slider value and merges new components', async() => {
    const {host} = await bootHost();
    const actions: any[] = [];
    host.root.on('tweb/a2ui-action' as any, (payload: any) => actions.push(payload));

    const firstText = JSON.stringify(configuratorPayload());
    const {element, controller} = await mountText(firstText, {peerId: 1, mid: 301});
    await waitFor(() => !!element.querySelector('[data-node-id="cpu"] [role="slider"]') &&
      !!element.querySelector('[data-node-id="nameField"] input'), 10000, 'controls loaded');
    await flush();

    const thumb = element.querySelector('[data-node-id="cpu"] [role="slider"]') as HTMLElement;
    thumb.focus();
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', code: 'ArrowRight', bubbles: true}));
    thumb.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', code: 'ArrowRight', bubbles: true}));
    await waitFor(() => budget(element).dataset.total === '112', 2000, 'cpu 4');

    const nameInput = element.querySelector('[data-node-id="nameField"] input') as HTMLInputElement;
    nameInput.focus();
    setInput(nameInput, '常驻小服务');
    await flush();
    expect(document.activeElement).toBe(nameInput);

    const memoryRoot = element.querySelector('[data-node-id="memory"]') as HTMLElement;
    const budgetRoot = element.querySelector('[data-node-id="budget"]') as HTMLElement;

    // Same message content update: new revision, same surfaceId, changed title,
    // changed CPU price and an added component. Draft values must survive.
    const nextPayload = configuratorPayload({title: '配置器 v2', cpuPrice: 21, extra: true, dataModel: {cpu: 8, memory: 4, storage: 40, budget: 100, name: ''}});
    const updated = controller.update({
      sourceRevision: 2,
      source: {_: 'textWithEntities', text: JSON.stringify(nextPayload), entities: []},
      phase: 'final'
    });
    expect(updated).toBe(true);
    await flush();

    // Same DOM nodes: stable mount and stable component IDs.
    expect(element.querySelector('[data-node-id="cpu"] [role="slider"]')).toBe(thumb);
    expect(element.querySelector('[data-node-id="memory"]')).toBe(memoryRoot);
    expect(element.querySelector('[data-node-id="nameField"] input')).toBe(nameInput);
    expect(element.querySelector('[data-node-id="budget"]')).toBe(budgetRoot);
    expect(document.activeElement).toBe(nameInput);
    expect(nameInput.value).toBe('常驻小服务');
    expect(element.querySelector('h2')?.textContent).toBe('配置器 v2');
    expect(element.querySelector('[data-node-id="extra"]')?.textContent).toContain('报价版本 v2');

    // Draft overlays the new base model: cpu 4 (dirty), memory 2 (dirty), name typed.
    await waitFor(() => budget(element).dataset.total === '116', 2000, 'new price 21 with draft values');
    expect(budget(element).dataset.total).toBe('116');
    expect(thumb.getAttribute('aria-valuenow')).toBe('4');
    expect(actions).toHaveLength(0);

    // Partial updateComponents without createSurface merges by component id,
    // and component versions are monotonic: a stale version is ignored.
    const partial = (title: string, version: number) => JSON.stringify({
      a2ui: {
        version: 'v1.0',
        surfaceId: 'configurator',
        messages: [{
          updateComponents: {
            surfaceId: 'configurator',
            components: [{id: 'title', component: 'Heading', text: title, level: 2, version}]
          }
        }]
      }
    });
    expect(controller.update({
      sourceRevision: 3,
      source: {_: 'textWithEntities', text: partial('标题 v3', 3), entities: []},
      phase: 'final'
    })).toBe(true);
    await flush();
    expect(element.querySelector('h2')?.textContent).toBe('标题 v3');
    expect(element.querySelector('[data-node-id="nameField"] input')).toBe(nameInput);
    expect(nameInput.value).toBe('常驻小服务');

    expect(controller.update({
      sourceRevision: 4,
      source: {_: 'textWithEntities', text: partial('过期的版本', 2), entities: []},
      phase: 'final'
    })).toBe(true);
    await flush();
    expect(element.querySelector('h2')?.textContent).toBe('标题 v3');
    expect(element.querySelector('[data-node-id="budget"]')).toBe(budgetRoot);
    expect(budget(element).dataset.total).toBe('116');
  });

  test('legacy loom.basic.v1 surface updates in place without losing typed text', async() => {
    const {host} = await bootHost();
    const make = (title: string, extra: boolean) => ({
      a2ui: {
        version: 'v1.0',
        surfaceId: 'legacy-update',
        messages: [{
          createSurface: {
            surfaceId: 'legacy-update',
            catalogId: 'loom.basic.v1',
            dataModel: {name: '', minutes: 30},
            components: [
              {id: 'root', component: 'Column', children: ['title', ...(extra ? ['extra'] : []), 'nameField', 'submit']},
              {id: 'title', component: 'Heading', text: title, level: 2},
              ...(extra ? [{id: 'extra', component: 'Text', text: '新增说明'}] : []),
              {id: 'nameField', component: 'TextField', label: '称呼', value: {'@path': '/name'}},
              {
                id: 'submit',
                component: 'Button',
                text: '提交',
                action: {event: {name: 'submit', context: {name: {'@path': '/name'}}}}
              }
            ]
          }
        }]
      }
    });
    const {element, controller} = await mountText(JSON.stringify(make('旧标题', false)), {peerId: 1, mid: 401});
    const input = element.querySelector('input[data-field="nameField"]') as HTMLInputElement;
    input.focus();
    setInput(input, '小明');
    await flush();
    const surface = element.querySelector('.a2ui-surface');

    controller.update({
      sourceRevision: 2,
      source: {_: 'textWithEntities', text: JSON.stringify(make('新标题', true)), entities: []},
      phase: 'final'
    });
    await flush();
    expect(element.querySelector('.a2ui-surface')).toBe(surface);
    expect(element.querySelector('input[data-field="nameField"]')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('小明');
    expect(element.querySelector('h2.a2ui-heading')?.textContent).toBe('新标题');
    expect(element.querySelector('.a2ui-text')?.textContent).toContain('新增说明');
  });

  test('local pricePerUnit formula and pricePerUnit map props compute totals without a model call', async() => {
    expect(pricePerUnit(4, 20)).toBe(80);
    expect(pricePerUnit(40, 0.2)).toBe(8);
    const computation = computeBudgetSummary({
      bindings: {cpu: '/cpu', memory: '/memory', storage: '/storage'},
      pricePerUnit: {cpu: 20, memory: 6, storage: 0.2},
      budget: {'@path': '/budget'},
      derivedPaths: {total: '/derived/total', remaining: '/derived/remaining'}
    }, {cpu: 4, memory: 2, storage: 40, budget: 100});
    expect(computation.total).toBe(100);
    expect(computation.remaining).toBe(0);
    expect(computation.over).toBe(0);
    expect(computation.isOver).toBe(false);
    const over = computeBudgetSummary({
      items: [
        {key: 'cpu', label: 'CPU', unit: '核', path: '/cpu', unitPrice: 20},
        {key: 'memory', label: '内存', unit: 'GB', path: '/memory', unitPrice: 6},
        {key: 'storage', label: '存储', unit: 'GB', path: '/storage', unitPrice: 0.2}
      ],
      budget: 100
    }, {cpu: 4, memory: 4, storage: 40});
    expect(over.total).toBe(112);
    expect(over.over).toBe(12);
    expect(over.remaining).toBe(-12);
    expect(over.isOver).toBe(true);
  });

  test('catalog prompt summary and service metadata expose Intelligent UI components', async() => {
    const {host} = await bootHost();
    const service = host.getService<any>('a2ui');
    expect(service.catalogId).toBe('loom.basic.v1');
    expect(service.intelligentCatalogId).toBe('intelligent.ui.v1');
    expect(service.getCatalog('loom.basic.v1')).toBeTruthy();
    expect(service.getCatalog('intelligent.ui.v1')).toBeTruthy();
    expect(service.getCatalog('unknown')).toBeNull();
    const summary = service.promptSummary as string;
    for(const name of ['Slider', 'SegmentedControl', 'NumberField', 'BudgetSummary', 'Table', 'List', 'TextField']) {
      expect(summary).toContain(`- ${name}(`);
    }
    expect(summary).toContain('intelligent.ui.v1');
    expect(summary).toContain('{"@path"');
    expect(service.buildPromptSummary('loom.basic.v1')).toContain('loom.basic.v1');
  });
});
