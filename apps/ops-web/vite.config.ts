import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    allowedHosts: ['ops.nexus-ex.site'],
    proxy: {
      '/customer': { target: 'http://127.0.0.1:3000', changeOrigin: true },
      '/api/v1/ai-assistant': { target: 'http://127.0.0.1:3000', changeOrigin: true },
      '/health': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/public': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/merchant': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/ops': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/courier': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/ws/tasks': {
        target: 'ws://127.0.0.1:3004',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
