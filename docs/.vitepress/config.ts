import { defineConfig } from 'vitepress'

// The docs site: `just docs`, then http://127.0.0.1:8003. New pages get an entry in `sidebar`.
// Each ```mermaid block becomes a <Diagram> (theme/Diagram.vue) with zoom, pan and a full-screen view.
// So does each ```svg block, for drawings Mermaid can't do; use currentColor so it follows the theme.
export default defineConfig({
  title: 'rout',
  description: 'Node-based automation that compiles to scripts',
  cleanUrls: true,
  vite: { server: { host: '127.0.0.1', port: 8003, strictPort: true } },
  markdown: {
    config(md) {
      const fence = md.renderer.rules.fence!
      md.renderer.rules.fence = (tokens, i, ...rest) => {
        const { info, content } = tokens[i]!
        const source = encodeURIComponent(content)
        if (info.trim() === 'mermaid') return `<Diagram graph="${source}" />\n`
        if (info.trim() === 'svg') return `<Diagram drawing="${source}" />\n`
        return fence(tokens, i, ...rest)
      }
    }
  },
  themeConfig: {
    sidebar: [
      {
        text: 'Project',
        items: [
          { text: 'Overview', link: '/project' },
          { text: 'Backlog', link: '/backlog' }
        ]
      },
      {
        text: 'Design',
        items: [
          { text: 'Node structure', link: '/design/node-structure' },
          { text: 'Actions', link: '/design/actions' },
          { text: 'Values and formulas', link: '/design/values' },
          { text: 'Conditions', link: '/design/conditions' },
          { text: 'Windows and screens', link: '/design/windows-and-screens' },
          { text: 'Detection', link: '/design/detection' },
          { text: 'Undo and redo', link: '/design/undo-redo' },
          { text: 'Storage', link: '/design/storage' },
          { text: 'Pipeline', link: '/design/pipeline' },
          { text: 'Running', link: '/design/running' },
          { text: 'Tools', link: '/design/tools' },
          { text: 'Settings', link: '/design/settings' },
          { text: 'Releasing', link: '/design/releasing' }
        ]
      },
      {
        text: 'Plans',
        items: [
          { text: 'Docs and node structure', link: '/plans/node-structure' },
          { text: 'Engine and library', link: '/plans/engine-and-library' },
          { text: 'Actions and values', link: '/plans/actions-and-values' },
          { text: 'First editor', link: '/plans/first-editor' }
        ]
      }
    ],
    outline: { level: [2, 3] },
    search: { provider: 'local' }
  }
})
