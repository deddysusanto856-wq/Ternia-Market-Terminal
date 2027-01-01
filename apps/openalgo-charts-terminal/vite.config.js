import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  appType: 'spa',
  build: {
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: true,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 900,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
});