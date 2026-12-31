import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Unit tests for the pure TS parts. They don't need Nuxt or Tauri.
export default defineConfig({
  resolve: {
    alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) }
  },
  test: {
    include: ['test/**/*.test.ts'],
    passWithNoTests: true
  }
})
