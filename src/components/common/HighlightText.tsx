import { Fragment } from 'react';

interface HighlightTextProps {
  text: string;
  keyword?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 把关键词命中的片段用 emphasize 样式标出，其余原样输出。 */
export function HighlightText({ text, keyword = '' }: HighlightTextProps) {
  const term = keyword.trim();
  if (!term) return <>{text}</>;

  const pattern = new RegExp(`(${escapeRegExp(term)})`, 'gi');
  const parts = text.split(pattern);

  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === term.toLowerCase() ? (
          <mark key={index} className="bg-accent/20 px-0.5 text-inherit">
            {part}
          </mark>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}
