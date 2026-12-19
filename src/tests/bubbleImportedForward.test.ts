import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import lang from '@/lang';
import '@helpers/peerIdPolyfill';
import type {Message, MessageFwdHeader} from '@layer';
import {TwebPluginHost} from '@/plugin/host';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';
import {resetPluginRuntime, setActivePluginHost} from '@/plugin/runtime';

let MessageRender: typeof import('@components/chat/messageRender').MessageRender;
let ChatBubblesClass: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  const {bubbles} = await loadChatBubbles();
  ChatBubblesClass = bubbles.default;
  MessageRender = (await import('@components/chat/messageRender')).MessageRender;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const PEER_ID = 777 as PeerId;

function renderTime(pFlags: MessageFwdHeader.messageFwdHeader['pFlags']) {
  const message = {
    _: 'message',
    mid: 41,
    peerId: PEER_ID,
    fromId: PEER_ID,
    date: 1794680560,
    pFlags: {},
    message: 'hello',
    fwd_from: {_: 'messageFwdHeader', pFlags, from_name: 'Alice Carter', date: 1551778867}
  } as any as Message.message;

  return MessageRender.setTime({
    chat: {getPostAuthor: (): undefined => undefined, isAnyGroup: false} as any,
    chatType: ChatType.Chat,
    message,
    isOut: false,
    middleware: getMiddleware().get()
  });
}

test('an imported message says so beside its time and first in the time\'s tooltip', () => {
  const time = renderTime({imported: true});
  const shown = time.querySelector('.time-inner');
  const marks = time.querySelectorAll('.time-imported');

  expect(marks).toHaveLength(2);
  expect(marks[0].parentElement).toBe(time);
  expect(marks[1].parentElement).toBe(shown);
  marks.forEach((mark) => expect(mark.textContent).toBe(lang.ImportedMessage));
  expect(shown.getAttribute('title').split('\n')[0]).toBe(lang.ImportedInfo);
});

test('a forward from an account that hides itself says nothing of an import', () => {
  const time = renderTime({});

  expect(time.querySelector('.time-imported')).toBeNull();
  expect(time.querySelector('.time-inner').getAttribute('title')).not.toContain(lang.ImportedInfo);
});


describe('P2a bubble UI slot plugins with real MessageRender / ChatBubbles', () => {
  let host: TwebPluginHost | undefined;

  afterEach(async() => {
    if(host) {
      await host.dispose();
      host = undefined;
    }
    resetPluginRuntime();
  });

  function renderMessageTime(overrides: Record<string, any> = {}) {
    const message = {
      _: 'message',
      mid: 42,
      peerId: PEER_ID,
      fromId: PEER_ID,
      date: 1794680560,
      pFlags: {},
      message: 'hello',
      ...overrides
    } as any as Message.message;
    return MessageRender.setTime({
      chat: {getPostAuthor: (): undefined => undefined, isAnyGroup: false} as any,
      chatType: ChatType.Chat,
      message,
      isOut: false,
      middleware: getMiddleware().get()
    });
  }

  function makeBubbleHarness() {
    return Object.assign(Object.create(ChatBubblesClass.prototype), {
      chat: {threadId: undefined, isAnyGroup: true}
    }) as any;
  }

  function makeBubbleWithTime() {
    const bubble = document.createElement('div');
    const time = document.createElement('span');
    time.classList.add('time');
    bubble.append(time);
    return bubble;
  }

  test('built-in bubble plugins match the original DOM, hide via config and fall back when disabled', async() => {
    resetPluginRuntime();
    host = new TwebPluginHost({silent: true, getRootScope: () => ({managers: {}} as any)});
    for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
    await host.boot();
    setActivePluginHost(host);

    const overrides = {
      edit_date: 1794680999,
      views: 1234,
      forwards: 5,
      fwd_from: {_: 'messageFwdHeader', pFlags: {imported: true}, from_name: 'Alice Carter', date: 1551778867}
    };

    const withPlugins = renderMessageTime(overrides);
    expect(withPlugins.querySelectorAll('.time-edited')).toHaveLength(2);
    expect(withPlugins.querySelectorAll('.time-imported')).toHaveLength(2);
    expect(withPlugins.querySelectorAll('.post-views')).toHaveLength(2);

    resetPluginRuntime();
    const fallback = renderMessageTime(overrides);
    expect(withPlugins.outerHTML).toBe(fallback.outerHTML);

    setActivePluginHost(host);
    await host.setPluginConfig('ui.bubble.edited', {show: false});
    const noEdited = renderMessageTime(overrides);
    expect(noEdited.querySelector('.time-edited')).toBeNull();
    expect(noEdited.querySelector('.time-imported')).toBeNull();

    await host.disable('ui.bubble.edited');
    const restoredBadges = renderMessageTime(overrides);
    expect(restoredBadges.querySelectorAll('.time-edited')).toHaveLength(2);
    expect(restoredBadges.querySelectorAll('.time-imported')).toHaveLength(2);

    await host.setPluginConfig('ui.bubble.views', {show: false});
    const noViews = renderMessageTime(overrides);
    expect(noViews.querySelector('.post-views')).toBeNull();
    expect(noViews.querySelector('.time-icon-views')).toBeNull();

    await host.setPluginConfig('ui.bubble.time', {show: false});
    const noTime = renderMessageTime({message: 'plain'});
    expect(noTime.querySelector('.time-inner')?.textContent || '').toBe('');

    await host.disable('ui.bubble.time');
    const restoredTime = renderMessageTime({message: 'plain'});
    expect((restoredTime.querySelector('.time-inner')?.textContent || '').trim().length).toBeGreaterThan(0);
    expect(restoredTime.querySelector('.time-inner')).toBeTruthy();
  });

  test('status and replies slot plugins claim new nodes and fall back after disable', async() => {
    resetPluginRuntime();
    host = new TwebPluginHost({silent: true, getRootScope: () => ({managers: {}} as any)});
    for(const plugin of BUILTIN_PLUGINS) host.registerPlugin(plugin);
    await host.boot();
    setActivePluginHost(host);
    const harness = makeBubbleHarness();

    const bubble1 = makeBubbleWithTime();
    harness.setBubbleSendingStatus(bubble1, 'read');
    const icon1 = bubble1.querySelector('.time-sending-status') as HTMLElement;
    expect(icon1).toBeTruthy();
    expect(icon1.classList.contains('time-sending-status')).toBe(true);

    await host.setPluginConfig('ui.bubble.status', {show: false});
    const bubble2 = makeBubbleWithTime();
    harness.setBubbleSendingStatus(bubble2, 'read');
    expect(bubble2.querySelector('.time-sending-status')).toBeNull();

    await host.disable('ui.bubble.status');
    const bubble3 = makeBubbleWithTime();
    harness.setBubbleSendingStatus(bubble3, 'read');
    expect(bubble3.querySelector('.time-sending-status')).toBeTruthy();

    const repliesBubble = makeBubbleWithTime();
    harness.setBubbleRepliesCount(repliesBubble, 12);
    expect(repliesBubble.querySelector('.time-replies')).toBeTruthy();
    expect(repliesBubble.querySelector('.time-replies')?.textContent).toContain('12');

    await host.setPluginConfig('ui.bubble.replies', {show: false});
    const hiddenReplies = makeBubbleWithTime();
    harness.setBubbleRepliesCount(hiddenReplies, 12);
    expect(hiddenReplies.querySelector('.time-replies')).toBeNull();

    await host.disable('ui.bubble.replies');
    const fallbackReplies = makeBubbleWithTime();
    harness.setBubbleRepliesCount(fallbackReplies, 12);
    expect(fallbackReplies.querySelector('.time-replies')).toBeTruthy();
    expect(fallbackReplies.querySelector('.time-replies')?.textContent).toContain('12');
  });
});
