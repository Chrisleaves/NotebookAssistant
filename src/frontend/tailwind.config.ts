import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      colors: {
        canvas: 'hsl(var(--surface-canvas) / <alpha-value>)',
        sidebar: 'hsl(var(--surface-sidebar) / <alpha-value>)',
        elevated: 'hsl(var(--surface-elevated) / <alpha-value>)',
        muted: {
          DEFAULT: 'hsl(var(--surface-muted) / <alpha-value>)',
          foreground: 'hsl(var(--text-muted) / <alpha-value>)',
        },
        foreground: 'hsl(var(--text-primary) / <alpha-value>)',
        secondary: {
          DEFAULT: 'hsl(var(--surface-muted) / <alpha-value>)',
          foreground: 'hsl(var(--text-secondary) / <alpha-value>)',
        },
        border: {
          DEFAULT: 'hsl(var(--border-subtle) / <alpha-value>)',
          strong: 'hsl(var(--border-strong) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent-primary) / <alpha-value>)',
          hover: 'hsl(var(--accent-primary-hover) / <alpha-value>)',
          soft: 'hsl(var(--accent-soft) / <alpha-value>)',
          foreground: 'hsl(var(--accent-foreground) / <alpha-value>)',
        },
        grounding: {
          zeroloss: 'hsl(var(--grounding-zeroloss) / <alpha-value>)',
          'zeroloss-bg': 'hsl(var(--grounding-zeroloss-bg) / <alpha-value>)',
          'zeroloss-border': 'hsl(var(--grounding-zeroloss-border) / <alpha-value>)',
          hybrid: 'hsl(var(--grounding-hybrid) / <alpha-value>)',
          'hybrid-bg': 'hsl(var(--grounding-hybrid-bg) / <alpha-value>)',
          'hybrid-border': 'hsl(var(--grounding-hybrid-border) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'hsl(var(--status-warning) / <alpha-value>)',
          bg: 'hsl(var(--status-warning-bg) / <alpha-value>)',
          border: 'hsl(var(--status-warning-border) / <alpha-value>)',
        },
        destructive: {
          DEFAULT: 'hsl(var(--status-destructive) / <alpha-value>)',
          bg: 'hsl(var(--status-destructive-bg) / <alpha-value>)',
          foreground: 'hsl(var(--accent-foreground) / <alpha-value>)',
        },
        ring: 'hsl(var(--focus-ring) / <alpha-value>)',
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
      },
      boxShadow: {
        subtle: 'var(--shadow-subtle)',
        popover: 'var(--shadow-popover)',
        modal: 'var(--shadow-modal)',
      },
      keyframes: {
        'citation-pulse': {
          '0%': { boxShadow: '0 0 0 0 rgba(217, 119, 6, 0.55)' },
          '50%': { boxShadow: '0 0 0 6px rgba(217, 119, 6, 0)' },
          '100%': { boxShadow: '0 0 0 0 rgba(217, 119, 6, 0)' },
        },
      },
      animation: {
        'citation-pulse': 'citation-pulse 1.1s ease-out 2',
      },
    },
  },
  plugins: [],
};

export default config;
