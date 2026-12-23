import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, projectRoot, '');
  const backendPort = process.env.PORT || rootEnv.PORT || '3000';
  const frontendPort = Number(process.env.VITE_PORT || '5173');
  const backendHttp = `http://127.0.0.1:${backendPort}`;
  return {
    envDir: projectRoot,
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: frontendPort,
      proxy: {
        '/api': backendHttp,
        '/health': backendHttp,
        '/live': { target: `ws://127.0.0.1:${backendPort}`, ws: true },
      },
    },
    build: { outDir: 'dist', emptyOutDir: true },
  };
});
