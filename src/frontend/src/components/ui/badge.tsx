import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-sm px-2 py-0.5 text-[0.78rem] font-medium leading-tight border',
  {
    variants: {
      variant: {
        neutral: 'bg-muted/85 text-secondary-foreground border-border',
        accent: 'bg-accent-soft text-accent border-accent/25',
        zeroloss:
          'bg-grounding-zeroloss-bg text-grounding-zeroloss border-grounding-zeroloss-border',
        hybrid: 'bg-grounding-hybrid-bg text-grounding-hybrid border-grounding-hybrid-border',
        warning: 'bg-warning-bg text-warning border-warning-border',
        destructive: 'bg-destructive-bg text-destructive border-destructive/30',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
