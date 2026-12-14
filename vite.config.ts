import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { purchaseBillGemini } from './server/purchaseBillGemini.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'GEMINI_');
  return {
  base: mode === 'production' ? '/medstock/' : '/',
  plugins: [
    react(),
    purchaseBillGemini(env.GEMINI_API_KEY),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'MedStock Pharmacy Management',
        short_name: 'MedStock',
        description: 'Retail Pharmacy Billing, Rack Finder & Inventory SaaS Demo',
        theme_color: '#0F766E',
        background_color: '#F5F7FA',
        display: 'standalone',
        icons: [
          {
            src: 'vite.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  };
});
