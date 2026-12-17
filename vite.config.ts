import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Lawmate — 오늘의 대법원 판례',
        short_name: 'Lawmate',
        description: '대법원·헌법재판소 주요 판례를 차분하게 읽고 한 번에 공유하는 법률 저널 PWA',
        theme_color: '#FAF7F0',
        background_color: '#FAF7F0',
        display: 'standalone',
        lang: 'ko',
        start_url: './',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff2}'],
      },
    }),
  ],
});
