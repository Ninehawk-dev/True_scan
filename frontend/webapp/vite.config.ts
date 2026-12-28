/// <reference types="vitest/config" />
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

// HTTPS dev server: getUserMedia (camera) needs a secure context, and a phone
// on the LAN reaches the dev server by IP, which is not localhost. basicSsl
// issues a self-signed certificate; accept the warning once on the device.
export default defineConfig(({ command, mode }) => {
  // A build without the engine's address runs on the sample registry (src/services/defaultService.ts)
  // and would answer every shopper "Registered" from made-up data. Such a build is refused unless
  // it is asked for by name.
  const env = loadEnv(mode, '.', 'VITE_');
  if (command === 'build' && !env.VITE_API_BASE_URL?.trim() && env.VITE_ALLOW_MOCK !== '1') {
    throw new Error(
      'VITE_API_BASE_URL is not set: this build would answer shoppers from sample data. ' +
        'Set it to the engine address, or set VITE_ALLOW_MOCK=1 for a demo build.',
    );
  }
  return {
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
  };
});
