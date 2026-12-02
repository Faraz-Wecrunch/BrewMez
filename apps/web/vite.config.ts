import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        // The API compares Origin with PUBLIC_BASE_URL (section 11.4); the dev UI is on 5173.
        headers: { origin: 'http://localhost:3000' },
      },
    },
  },
  build: { outDir: 'dist' },
});
