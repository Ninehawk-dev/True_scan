/// <reference types="vitest/config" />
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// HTTPS dev server: getUserMedia (camera) needs a secure context, and a phone
// on the LAN reaches the dev server by IP, which is not localhost. basicSsl
// issues a self-signed certificate; accept the warning once on the device.
export default defineConfig({
  plugins: [react(), basicSsl()],
  server: { host: true },
  preview: { host: true },
  // The scanner's DataMatrix worker is a module worker (src/lib/codeWorker.ts).
  worker: { format: 'es' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
