import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import { devBackend } from './dev-backend.ts';

// Tauri expects a fixed dev port. The dev backend serves the same commands over HTTP for plain-browser development.
export default defineConfig({
  plugins: [vue(), devBackend()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  test: { environment: 'jsdom', globalSetup: './tests/cli.ts' },
});
