import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8788';

export default defineConfig({
  plugins: [react()],
  build: {
    // ExcelJS ships a prebundled browser module (~937 kB), loaded only for XLSX actions.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id.replace(/\\/g, '/'))) {
            return 'react-vendor';
          }
        }
      }
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    watch: {
      ignored: /(?:^|[\\/])(?:playwright-report|test-results|\.scratch)(?:[\\/]|$)/
    },
    proxy: {
      '/api': apiTarget,
      '/uploads': apiTarget
    }
  },
  preview: {
    host: '0.0.0.0',
    port: 5175,
    proxy: {
      '/api': apiTarget,
      '/uploads': apiTarget
    }
  }
});
