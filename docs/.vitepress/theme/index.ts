// The default theme, plus <Diagram>: the component each ```mermaid block becomes (config.ts), with zoom, pan and a
// full-screen view.
import type { Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import Diagram from './Diagram.vue'
import './diagram.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('Diagram', Diagram)
  }
} satisfies Theme
