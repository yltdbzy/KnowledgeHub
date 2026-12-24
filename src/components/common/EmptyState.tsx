import type { ReactNode } from 'react';

interface EmptyStateProps {
  index?: string;
  title: string;
  description: string;
  children?: ReactNode;
}

/** 列表与页面的统一空状态：编号、标题、说明与操作入口。 */
export function EmptyState({ index = 'EMPTY', title, description, children }: EmptyStateProps) {
  return (
    <div className="border-t border-border py-14 text-center">
      <p className="sig-index">{index}</p>
      <p className="sig-serif mt-3 text-lg text-balance">{title}</p>
      <p className="mx-auto mt-2 max-w-[32em] text-sm leading-7 text-muted-foreground text-pretty">{description}</p>
      {children ? <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{children}</div> : null}
    </div>
  );
}
