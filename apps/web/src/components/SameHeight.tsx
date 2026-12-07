import type { ReactNode } from 'react';

type Other = { lang: string; dir: 'ltr' | 'rtl'; node: ReactNode };

/**
 * Shows `shown`, but takes the height of the tallest of it and `others` (the same content in each
 * language, laid invisibly in the same grid cell, each in its own direction), so what comes after
 * it stays where it is when the language changes (D-201). `as="span"` inside a paragraph.
 */
export function SameHeight({
  shown,
  others,
  as: Tag = 'div',
}: {
  shown: ReactNode;
  others: Other[];
  as?: 'div' | 'span';
}) {
  return (
    <Tag className="grid">
      <Tag className="block min-w-0 [grid-area:1/1]" data-shown>
        {shown}
      </Tag>
      {others.map((o) => (
        <Tag
          key={o.lang}
          className="invisible block min-w-0 [grid-area:1/1]"
          aria-hidden="true"
          lang={o.lang}
          dir={o.dir}
        >
          {o.node}
        </Tag>
      ))}
    </Tag>
  );
}
