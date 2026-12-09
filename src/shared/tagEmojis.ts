export type TagEmojiCategoryId = 'status' | 'faces' | 'hands';

export interface TagEmojiDef {
  id: string;
  label: string;
  category: TagEmojiCategoryId;
}

export interface TagEmojiCategory {
  id: TagEmojiCategoryId;
  label: string;
  iconId: string;
  items: TagEmojiDef[];
}

export const TAG_EMOJI_CATEGORIES: TagEmojiCategory[] = [
  {
    id: 'status',
    label: '状态',
    iconId: 'fire',
    items: [
      { id: 'fire', label: '紧急 / 热门', category: 'status' },
      { id: 'check-mark-button', label: '已完成', category: 'status' },
      { id: 'star', label: '重点', category: 'status' },
      { id: 'eyes', label: '关注中', category: 'status' },
      { id: 'pushpin', label: '固定', category: 'status' },
      { id: 'construction', label: '进行中', category: 'status' },
      { id: 'light-bulb', label: '灵感', category: 'status' },
      { id: 'high-voltage', label: '高优', category: 'status' },
      { id: 'red-exclamation-mark', label: '重要提醒', category: 'status' },
      { id: 'red-question-mark', label: '待确认', category: 'status' },
      { id: 'bullseye', label: '目标', category: 'status' },
      { id: 'bookmark', label: '稍后读', category: 'status' },
      { id: 'alarm-clock', label: '限时提醒', category: 'status' },
      { id: 'rocket', label: '上线 / 冲刺', category: 'status' },
      { id: 'bug', label: '缺陷 / Bug', category: 'status' },
      { id: 'wrench', label: '调试 / 修复', category: 'status' },
      { id: 'memo', label: '笔记 / 文档', category: 'status' },
      { id: 'locked', label: '隐私 / 锁定', category: 'status' },
    ],
  },
  {
    id: 'faces',
    label: '表情',
    iconId: 'grinning-face-with-smiling-eyes',
    items: [
      { id: 'slightly-smiling-face', label: '微笑', category: 'faces' },
      { id: 'smiling-face-with-smiling-eyes', label: '开心', category: 'faces' },
      { id: 'grinning-face-with-smiling-eyes', label: '大笑', category: 'faces' },
      { id: 'smiling-face-with-heart-eyes', label: '喜欢', category: 'faces' },
      { id: 'flushed-face', label: '惊讶', category: 'faces' },
      { id: 'smiling-face-with-sunglasses', label: '酷', category: 'faces' },
      { id: 'grinning-face-with-sweat', label: '汗颜', category: 'faces' },
      { id: 'loudly-crying-face', label: '大哭', category: 'faces' },
      { id: 'relieved-face', label: '释然', category: 'faces' },
      { id: 'thinking-face', label: '思考', category: 'faces' },
      { id: 'sleeping-face', label: '稍后 / 休眠', category: 'faces' },
      { id: 'grinning-squinting-face', label: '爆笑', category: 'faces' },
      { id: 'partying-face', label: '庆祝', category: 'faces' },
      { id: 'face-with-tears-of-joy', label: '笑哭', category: 'faces' },
      { id: 'exploding-head', label: '震撼', category: 'faces' },
      { id: 'face-screaming-in-fear', label: '惊恐', category: 'faces' },
      { id: 'face-with-spiral-eyes', label: '晕眩', category: 'faces' },
      { id: 'pouting-face', label: '生气', category: 'faces' },
    ],
  },
  {
    id: 'hands',
    label: '手势',
    iconId: 'thumbs-up',
    items: [
      { id: 'thumbs-up', label: '点赞', category: 'hands' },
      { id: 'clapping-hands', label: '鼓掌', category: 'hands' },
      { id: 'waving-hand', label: '打招呼', category: 'hands' },
      { id: 'ok-hand', label: 'OK', category: 'hands' },
      { id: 'victory-hand', label: '胜利', category: 'hands' },
      { id: 'folded-hands', label: '拜托 / 感谢', category: 'hands' },
      { id: 'handshake', label: '合作', category: 'hands' },
      { id: 'call-me-hand', label: '666', category: 'hands' },
      { id: 'index-pointing-up', label: '注意', category: 'hands' },
      { id: 'raising-hands', label: '欢呼', category: 'hands' },
      { id: 'flexed-biceps', label: '加油', category: 'hands' },
      { id: 'writing-hand', label: '记录', category: 'hands' },
      { id: 'party-popper', label: '礼花', category: 'hands' },
      { id: 'fireworks', label: '烟花', category: 'hands' },
      { id: 'sparkles', label: '闪亮', category: 'hands' },
      { id: 'hundred-points', label: '满分', category: 'hands' },
      { id: 'trophy', label: '奖杯', category: 'hands' },
      { id: 'wrapped-gift', label: '礼物', category: 'hands' },
    ],
  },
];

export const ALL_TAG_EMOJIS: TagEmojiDef[] = TAG_EMOJI_CATEGORIES.flatMap((c) => c.items);

export const TAG_EMOJI_BY_ID: Record<string, TagEmojiDef> = Object.fromEntries(
  ALL_TAG_EMOJIS.map((item) => [item.id, item])
);

export const DEFAULT_RECENT_TAG_EMOJIS: string[] = [
  'fire',
  'check-mark-button',
  'star',
  'eyes',
  'thumbs-up',
  'party-popper',
];

export const MAX_RECENT_TAG_EMOJIS = 6;

export function isValidTagEmojiId(id: unknown): id is string {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TAG_EMOJI_BY_ID, id);
}

export function normalizeTagEmojiId(id: unknown): string | null {
  return isValidTagEmojiId(id) ? id : null;
}

export function pushRecentTagEmoji(recent: string[] | undefined, emojiId: string): string[] {
  if (!isValidTagEmojiId(emojiId)) {
    return (recent ?? []).filter(isValidTagEmojiId).slice(0, MAX_RECENT_TAG_EMOJIS);
  }
  const next = [emojiId, ...(recent ?? []).filter((id) => id !== emojiId && isValidTagEmojiId(id))];
  return next.slice(0, MAX_RECENT_TAG_EMOJIS);
}

export function getTagEmojiLabel(id: string): string {
  return TAG_EMOJI_BY_ID[id]?.label ?? id;
}

export function getTagEmojiUrl(id: string): string {
  const rel = `emojis/${id}.svg`;
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    try {
      return chrome.runtime.getURL(rel);
    } catch {
      // Fallback for non-extension / test contexts
    }
  }
  return `./${rel}`;
}
