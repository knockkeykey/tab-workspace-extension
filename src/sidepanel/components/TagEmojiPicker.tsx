import React, { useMemo, useState } from 'react';
import {
  DEFAULT_RECENT_TAG_EMOJIS,
  getTagEmojiLabel,
  getTagEmojiUrl,
  isValidTagEmojiId,
  MAX_RECENT_TAG_EMOJIS,
  TAG_EMOJI_BY_ID,
  TAG_EMOJI_CATEGORIES,
  type TagEmojiCategoryId,
} from '../../shared/tagEmojis';

export const TagEmojiIcon: React.FC<{
  emojiId: string;
  size?: number;
  className?: string;
}> = ({ emojiId, size = 16, className = '' }) => {
  if (!isValidTagEmojiId(emojiId)) return null;
  const label = getTagEmojiLabel(emojiId);
  return (
    <img
      src={getTagEmojiUrl(emojiId)}
      alt={label}
      width={size}
      height={size}
      className={`tag-emoji-img ${className}`.trim()}
      draggable={false}
    />
  );
};

interface TagEmojiPickerPanelProps {
  selectedEmoji: string | null;
  recentEmojis?: string[];
  onSelect: (emojiId: string | null) => void;
  compact?: boolean;
}

export const TagEmojiPickerPanel: React.FC<TagEmojiPickerPanelProps> = ({
  selectedEmoji,
  recentEmojis,
  onSelect,
  compact = false,
}) => {
  const initialCategory: TagEmojiCategoryId =
    (selectedEmoji && TAG_EMOJI_BY_ID[selectedEmoji]?.category) || 'status';
  const [activeCategory, setActiveCategory] = useState<TagEmojiCategoryId>(initialCategory);

  const currentCategory = useMemo(
    () => TAG_EMOJI_CATEGORIES.find((c) => c.id === activeCategory) ?? TAG_EMOJI_CATEGORIES[0],
    [activeCategory]
  );

  const recentStrip = useMemo(() => {
    const validRecent = (recentEmojis ?? []).filter(isValidTagEmojiId);
    const merged: string[] = [...validRecent];
    for (const fallback of DEFAULT_RECENT_TAG_EMOJIS) {
      if (merged.length >= MAX_RECENT_TAG_EMOJIS) break;
      if (!merged.includes(fallback)) merged.push(fallback);
    }
    return merged.slice(0, MAX_RECENT_TAG_EMOJIS);
  }, [recentEmojis]);

  const handlePick = (id: string) => {
    onSelect(selectedEmoji === id ? null : id);
  };

  const iconSize = compact ? 18 : 21;

  return (
    <div className={`emoji-picker-panel ${compact ? 'compact' : ''}`}>
      <div className="emoji-picker-header">
        <div className="emoji-picker-tabs" role="tablist" aria-label="表情分类">
          {TAG_EMOJI_CATEGORIES.map((cat) => {
            const active = cat.id === activeCategory;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`emoji-picker-tab ${active ? 'active' : ''}`}
                title={cat.label}
                aria-label={cat.label}
                onClick={() => setActiveCategory(cat.id)}
              >
                <TagEmojiIcon emojiId={cat.iconId} size={compact ? 16 : 18} />
              </button>
            );
          })}
        </div>
        {selectedEmoji && (
          <button
            type="button"
            className="emoji-picker-clear-btn"
            title="清除当前表情"
            onClick={() => onSelect(null)}
          >
            清除
          </button>
        )}
      </div>

      <div className="emoji-picker-grid" role="listbox" aria-label={`${currentCategory.label}表情`}>
        {currentCategory.items.map((item) => {
          const isSelected = selectedEmoji === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`emoji-picker-cell ${isSelected ? 'selected' : ''}`}
              title={isSelected ? `${item.label}（点击取消）` : item.label}
              aria-label={item.label}
              onClick={() => handlePick(item.id)}
            >
              <TagEmojiIcon emojiId={item.id} size={iconSize} />
            </button>
          );
        })}
      </div>

      <div className="emoji-picker-recent" aria-label="常用表情">
        {recentStrip.map((id) => {
          const isSelected = selectedEmoji === id;
          const label = getTagEmojiLabel(id);
          return (
            <button
              key={`recent-${id}`}
              type="button"
              className={`emoji-picker-cell ${isSelected ? 'selected' : ''}`}
              title={isSelected ? `${label}（点击取消）` : `${label}（最近常用）`}
              aria-label={label}
              onClick={() => handlePick(id)}
            >
              <TagEmojiIcon emojiId={id} size={iconSize} />
            </button>
          );
        })}
      </div>
    </div>
  );
};
