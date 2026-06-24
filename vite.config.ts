import { defineConfig } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import { fileURLToPath } from 'node:url'
import manifest from './src/manifest.config'

// https://vitejs.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },

  // Preact JSX without a runtime plugin — keeps the content-script bundle tiny.
  esbuild: {
    jsx: 'automatic',
    jsxImportSource: 'preact',
  },

  build: {
    target: 'esnext',
    // Keep readable output; the panel/editor are lazily imported so size is fine.
    minify: 'esbuild',
    sourcemap: false,
    chunkSizeWarningLimit: 1024,
    emptyOutDir: true,
  },

  server: {
    port: 5777,
    strictPort: true,
    hmr: {
      port: 5778,
    },
  },

  plugins: [crx({ manifest })],
})
