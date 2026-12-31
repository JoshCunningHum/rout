// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@vueuse/nuxt',
    '@formkit/auto-animate/nuxt'
  ],

  // Tauri serves a static SPA; there is no Nuxt server at runtime.
  ssr: false,

  devtools: {
    enabled: true
  },

  css: ['~/assets/css/main.css'],

  // Dark only for now. Its own key, so a theme saved by the starter page doesn't come back.
  colorMode: {
    preference: 'dark',
    fallback: 'dark',
    storageKey: 'rout-color-mode'
  },

  ui: {
    eslint: {
      rules: {
        'no-unknown-classes': 'error',
        'no-conflicting-classes': 'error',
        'no-palette-colors': 'error'
      }
    }
  },

  ignore: ['**/src-tauri/**'],

  devServer: {
    host: process.env.TAURI_DEV_HOST
  },

  compatibilityDate: '2026-06-30',

  vite: {
    clearScreen: false,
    envPrefix: ['VITE_', 'TAURI_'],
    server: {
      // Tauri opens a fixed URL, so fail instead of moving to another port.
      strictPort: true
    }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  // The app has no server to fetch icons from, so every icon named in the source is bundled.
  icon: {
    clientBundle: {
      scan: { globInclude: ['app/**/*.{vue,ts}'] }
    }
  }
})
