import type { ReactNode } from 'react';

// One dashboard block: titled panel in the grid, the figures the block renders
// beside its title, and the chart or list as its body. Empty blocks still render,
// with zeros or an empty list — the grid keeps its shape either way.
export default function DashboardBlock({
  title,
  figure,
  figureLabel,
  className,
  children,
}: {
  title: string;
  figure?: string;
  figureLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h3 className="text-sm font-medium">{title}</h3>
        {figure !== undefined && (
          <p className="text-sm text-muted-foreground">
            <span className="me-1 text-base font-semibold text-foreground">{figure}</span>
            {figureLabel}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}
