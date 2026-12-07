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
        cinnabar: {
          DEFAULT: 'hsl(var(--cinnabar) / <alpha-value>)',
          bg: 'hsl(var(--cinnabar-bg) / <alpha-value>)',
          border: 'hsl(var(--cinnabar-border) / <alpha-value>)',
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
        xl: 'var(--radius-xl)',
      },
      boxShadow: {
        subtle: 'var(--shadow-subtle)',
        card: 'var(--shadow-card)',
        popover: 'var(--shadow-popover)',
        modal: 'var(--shadow-modal)',
      },
      keyframes: {
        'citation-pulse': {
          '0%': { boxShadow: '0 0 0 0 rgba(40, 89, 115, 0.45)' },
          '55%': { boxShadow: '0 0 0 9px rgba(40, 89, 115, 0)' },
          '100%': { boxShadow: '0 0 0 0 rgba(40, 89, 115, 0)' },
        },
      },
      animation: {
        'citation-pulse': 'citation-pulse 1.15s cubic-bezier(0.22, 1, 0.36, 1) 2',
      },
    },
  },
  plugins: [],
};

export default config;
