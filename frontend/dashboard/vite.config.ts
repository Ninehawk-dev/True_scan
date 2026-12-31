/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Separate ports from the shopper webapp (5173/4173) so both can run at once.
// The engine's CORS_ORIGINS must include this origin for local development.
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, strictPort: true },
  preview: { port: 4175, strictPort: true },
  build: {
    rollupOptions: {
      output: {
        // The PDF preview's worker ships as .mjs, which nginx sends as a plain download, so the browser
        // refuses to run it and the preview stays empty. Named .js it is sent as a script.
        assetFileNames: (asset) => `assets/[name]-[hash]${asset.names.some((name) => name.endsWith('.mjs')) ? '.js' : '[extname]'}`,
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
