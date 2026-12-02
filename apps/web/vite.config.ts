import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'

export default defineConfig({
  // Keep one root-level environment file for both the web app and API.
  envDir: '../..',
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ['recharts'],
          auth: ['@supabase/supabase-js']
        }
      }
    }
  },
  plugins: [
    {
      name: 'publish-reviewed-fictional-money-chat',
      apply: 'build',
      generateBundle() {
        // Explicit public allow-list: never copy a workspace, user export, or environment file.
        for (const file of ['index.html', 'style.css', 'dashboard.js', 'pilot.js']) {
          const source = readFileSync(new URL('../../docs/artifacts/ui/money-chat-pilot/' + file, import.meta.url))
          this.emitFile({ type: 'asset', fileName: 'money-chat-preview/' + file, source })
        }
      },
    },
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Artha',
        short_name: 'Artha',
        description: 'Track money in five seconds, understand it anytime.',
        theme_color: '#173f35',
        background_color: '#f5f7f2',
        display: 'standalone',
        id: '/',
        start_url: '/money',
        scope: '/',
        orientation: 'any',
        icons: [
          { src: '/artha-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/artha-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ],
        shortcuts: [
          { name: 'Money chat', url: '/money' }, { name: 'Dashboard', url: '/money/dashboard' }
        ]
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api/, /^\/money-chat-preview(?:\/|$)/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly'
          }
        ]
      }
    })
  ]
})
