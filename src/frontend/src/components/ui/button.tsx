import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[0.875rem] font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        default: 'bg-accent text-accent-foreground hover:bg-accent-hover shadow-subtle',
        secondary: 'bg-muted text-foreground hover:bg-border/75 border border-border',
        outline: 'border border-border bg-elevated text-foreground hover:bg-muted/80 hover:border-border-strong',
        ghost: 'text-secondary-foreground hover:bg-muted/80 hover:text-foreground',
        destructive:
          'bg-destructive text-white hover:opacity-90 shadow-subtle',
      },
      size: {
        xs: 'h-7 px-2.5 text-[0.78rem]',
        sm: 'h-8 px-3 text-[0.84rem]',
        md: 'h-9 px-3.5 text-[0.88rem]',
        lg: 'h-10 px-4.5 text-[0.94rem]',
        icon: 'h-8 w-8 p-0',
        'icon-sm': 'h-7 w-7 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = 'Button';
