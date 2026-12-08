import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backendUrl = env.VITE_DEV_BACKEND_URL || 'http://localhost:4000';

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5174,
      strictPort: true,
      // In development the browser calls http://localhost:5174/api/... and Vite
      // forwards it to Express. The browser sees a single origin, so auth cookies
      // are first-party and no CORS preflight is needed.
      proxy: {
        '/api': { target: backendUrl, changeOrigin: true },
      },
    },
  };
});
