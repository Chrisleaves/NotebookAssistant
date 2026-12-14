import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/pdfjs-dist/')) return 'vendor-pdfjs';
          if (norm.includes('/@codemirror/') || norm.includes('/@lezer/')) {
            return 'vendor-codemirror';
          }
          if (
            norm.includes('/react-markdown/') ||
            norm.includes('/remark-') ||
            norm.includes('/rehype-') ||
            norm.includes('/unified/') ||
            norm.includes('/mdast-') ||
            norm.includes('/micromark') ||
            norm.includes('/hast-') ||
            norm.includes('/unist-') ||
            norm.includes('/vfile')
          ) {
            return 'vendor-markdown';
          }
          if (norm.includes('/@radix-ui/')) return 'vendor-radix';
          if (norm.includes('/lucide-react/')) return 'vendor-icons';
          if (
            norm.includes('/react/') ||
            norm.includes('/react-dom/') ||
            norm.includes('/scheduler/') ||
            norm.includes('/@tanstack/react-query/') ||
            norm.includes('/zustand/')
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
});
