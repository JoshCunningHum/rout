// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt({
  // The docs theme is plain CSS, not Tailwind, and only draws our own diagrams.
  files: ['docs/.vitepress/**/*.vue'],
  rules: {
    'better-tailwindcss/no-unknown-classes': 'off',
    'vue/multi-word-component-names': 'off',
    'vue/no-v-html': 'off'
  }
})
