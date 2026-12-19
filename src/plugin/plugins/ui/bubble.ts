/*
 * Built-in UI plugins: message bubble tail parts.
 * Each one owns a piece of the bubble metadata and falls back to tweb's
 * original renderer when disabled (or when no contribution claims the slot).
 */
import type {BuiltinPlugin} from '../../types';
import {createUISlotPlugin} from './plugin';

export const bubbleTimePlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.bubble.time',
  name: '气泡尾部时间',
  description: '消息气泡尾部时间文本（slot bubble.time，host 组件 time）；禁用后回落原 makeTimeOf。',
  tags: ['bubble'],
  contributions: [{
    slot: 'bubble.time',
    id: 'time',
    title: '默认时间文本',
    priority: 100,
    schema: {type: 'host', component: 'time'}
  }]
});

export const bubbleEditedPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.bubble.edited',
  name: '气泡编辑/导入徽标',
  description: '气泡时间中的 edited / updated / imported 徽标（slot bubble.edited，host 组件 timeBadge）。',
  tags: ['bubble'],
  contributions: [{
    slot: 'bubble.edited',
    id: 'badge',
    title: '默认时间徽标',
    priority: 100,
    schema: {type: 'host', component: 'timeBadge'}
  }]
});

export const bubbleViewsPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.bubble.views',
  name: '频道帖浏览数',
  description: '频道帖时间中的浏览数与图标（slot bubble.views，host 组件 views）。',
  tags: ['bubble'],
  contributions: [{
    slot: 'bubble.views',
    id: 'views',
    title: '默认浏览数',
    priority: 100,
    schema: {type: 'host', component: 'views'}
  }]
});

export const bubbleStatusPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.bubble.status',
  name: '消息发送/已读状态',
  description: '气泡时间里的 sending / sent / read / error 状态图标（slot bubble.status，host 组件 sendingStatus）。',
  tags: ['bubble'],
  contributions: [{
    slot: 'bubble.status',
    id: 'status',
    title: '默认状态图标',
    priority: 100,
    schema: {type: 'host', component: 'sendingStatus'}
  }]
});

export const bubbleRepliesPlugin: BuiltinPlugin = createUISlotPlugin({
  id: 'ui.bubble.replies',
  name: '气泡回复数标记',
  description: '群组消息气泡时间中的回复数标记（slot bubble.replies，host 组件 replies）。',
  tags: ['bubble'],
  contributions: [{
    slot: 'bubble.replies',
    id: 'replies',
    title: '默认回复数',
    priority: 100,
    schema: {type: 'host', component: 'replies'}
  }]
});

export const BUBBLE_UI_PLUGINS: BuiltinPlugin[] = [
  bubbleTimePlugin,
  bubbleEditedPlugin,
  bubbleViewsPlugin,
  bubbleStatusPlugin,
  bubbleRepliesPlugin
];
