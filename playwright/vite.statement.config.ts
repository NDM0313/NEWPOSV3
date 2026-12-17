import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const repoRoot = path.resolve(__dirname, '..');

export default defineConfig({
  root: __dirname,
  envDir: __dirname,
  publicDir: path.join(repoRoot, 'public'),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.join(repoRoot, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 4179,
    strictPort: true,
    fs: {
      allow: [repoRoot],
    },
  },
});
