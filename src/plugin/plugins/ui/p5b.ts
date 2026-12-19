/*
 * P5b (P5.2) built-in UI slot plugins: message render pipeline coverage.
 *
 * Every plugin is external + declarative (`host` node) and falls back to the
 * original tweb renderer when disabled/unloaded; `show:false` hides that part.
 * The host bridge component is supplied by the real integration point and
 * delegates to the original builder, keeping the default DOM unchanged.
 *
 *  - bubble.reply / bubble.forward / bubble.sender / bubble.avatar
 *  - bubble.media / bubble.sticker / bubble.roundVideo
 *  - bubble.poll / bubble.botKeyboard / bubble.dice / bubble.geo / bubble.webpage
 *  - bubble.service / bubble.reactions / bubble.gift / bubble.richMessage
 *  - date.separator / bubble.scheduledBadge / bubble.comments / bubble.pinnedBadge
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

type BubbleHostSpec = {
  id: string;
  name: string;
  description: string;
  slot: string;
  component: string;
  tags?: string[];
};

function createBubbleHostPlugin(spec: BubbleHostSpec): BuiltinPlugin {
  return createUISlotPlugin({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    tags: spec.tags ?? ['bubble', 'p5b'],
    contributions: [{
      slot: spec.slot,
      id: spec.slot,
      title: spec.name,
      priority: 100,
      schema: {type: 'host', component: spec.component, props: {part: spec.slot}}
    }]
  });
}

const BUBBLE_HOST_SPECS: BubbleHostSpec[] = [
  {id: 'ui.bubble.reply', name: '消息回复头', description: '消息气泡的回复/引用头（slot bubble.reply，host 组件 reply）；禁用回落原 MessageRender.setReply。', slot: 'bubble.reply', component: 'reply'},
  {id: 'ui.bubble.forward', name: '消息转发头', description: '消息气泡的转发来源头部（slot bubble.forward，host 组件 forward）；禁用回落原转发头构建。', slot: 'bubble.forward', component: 'forward'},
  {id: 'ui.bubble.media', name: '消息媒体内容', description: '照片/视频/文档/专辑/付费媒体内容（slot bubble.media，host 组件 media）；禁用回落原媒体分支。', slot: 'bubble.media', component: 'media'},
  {id: 'ui.bubble.sticker', name: '消息贴纸', description: '消息贴纸渲染（slot bubble.sticker，host 组件 sticker）；禁用回落原 wrapSticker。', slot: 'bubble.sticker', component: 'sticker'},
  {id: 'ui.bubble.roundVideo', name: '圆形视频消息', description: '圆形视频气泡内容与播放控件（slot bubble.roundVideo，host 组件 roundVideo）；禁用回落原 wrapRoundVideoBubble。', slot: 'bubble.roundVideo', component: 'roundVideo'},
  {id: 'ui.bubble.poll', name: '投票消息', description: '投票消息内容（slot bubble.poll，host 组件 poll）；禁用回落原懒加载 PollMessageContent。', slot: 'bubble.poll', component: 'poll'},
  {id: 'ui.bubble.botKeyboard', name: '消息 Bot 键盘', description: '消息内联 Bot 键盘（slot bubble.botKeyboard，host 组件 botKeyboard）；禁用回落原 createInlineReplyMarkup。', slot: 'bubble.botKeyboard', component: 'botKeyboard'},
  {id: 'ui.bubble.dice', name: '骰子消息', description: '骰子/老虎机消息与结果文案（slot bubble.dice，host 组件 dice）；禁用回落原 wrapDice 分支。', slot: 'bubble.dice', component: 'dice'},
  {id: 'ui.bubble.geo', name: '地理位置消息', description: '地理位置/场所/实时位置（slot bubble.geo，host 组件 geo）；禁用回落原 wrapGeo。', slot: 'bubble.geo', component: 'geo'},
  {id: 'ui.bubble.webpage', name: '网页预览卡片', description: '网页预览、Game 与 Instant View 卡片（slot bubble.webpage，host 组件 webpage）；禁用回落原 WebPageBox 分支。', slot: 'bubble.webpage', component: 'webpage'},
  {id: 'ui.bubble.service', name: '服务消息气泡', description: '服务消息（入群、改名、礼物等）（slot bubble.service，host 组件 service）；禁用回落原服务消息分支。', slot: 'bubble.service', component: 'service'},
  {id: 'ui.bubble.reactions', name: '消息回应条', description: '消息回应/ReactionsElement（slot bubble.reactions，host 组件 reactions）；禁用回落原回应条。', slot: 'bubble.reactions', component: 'reactions'},
  {id: 'ui.bubble.gift', name: '礼物消息', description: '星礼/高级礼物服务消息（slot bubble.gift，host 组件 gift）；禁用回落原 StarGiftBubble 等分支。', slot: 'bubble.gift', component: 'gift'},
  {id: 'ui.bubble.richMessage', name: '富消息', description: 'RichMessage 富消息气泡（slot bubble.richMessage，host 组件 richMessage）；禁用回落原 RichMessageBubble。', slot: 'bubble.richMessage', component: 'richMessage'},
  {id: 'ui.bubble.avatar', name: '气泡头像', description: '气泡内发送者/转发头像（slot bubble.avatar，host 组件 avatar）；禁用回落原 avatarNew。', slot: 'bubble.avatar', component: 'avatar'},
  {id: 'ui.bubble.sender', name: '气泡发送者标题', description: '气泡发送者名称/标题（slot bubble.sender，host 组件 sender）；禁用回落原 createTitle。', slot: 'bubble.sender', component: 'sender'},
  {id: 'ui.date.separator', name: '日期分隔条', description: '聊天日期分隔条（slot date.separator，host 组件 dateSeparator）；禁用回落原 createDateBubble。', slot: 'date.separator', component: 'dateSeparator', tags: ['chat', 'date', 'p5b']},
  {id: 'ui.bubble.scheduledBadge', name: '定时重复徽标', description: '定时消息重复周期徽标（slot bubble.scheduledBadge，host 组件 scheduledBadge）；禁用回落原 makeScheduleRepeatPeriod。', slot: 'bubble.scheduledBadge', component: 'scheduledBadge'},
  {id: 'ui.bubble.comments', name: '评论/回复页脚', description: '消息评论/回复页脚（slot bubble.comments，host 组件 comments）；禁用回落原 MessageRender.renderReplies。', slot: 'bubble.comments', component: 'comments'},
  {id: 'ui.bubble.pinnedBadge', name: '置顶标记', description: '气泡置顶图标（slot bubble.pinnedBadge，host 组件 pinnedBadge）；禁用回落原 time-pinned 图标。', slot: 'bubble.pinnedBadge', component: 'pinnedBadge'}
];

export const BUBBLE_PART_HOST_PLUGINS: BuiltinPlugin[] = BUBBLE_HOST_SPECS.map(createBubbleHostPlugin);

export const BUBBLE_PART_PLUGIN_IDS = BUBBLE_HOST_SPECS.map((spec) => spec.id);

export const P5B_UI_PLUGINS: BuiltinPlugin[] = [...BUBBLE_PART_HOST_PLUGINS];

export {createBubbleHostPlugin};
