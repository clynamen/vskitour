import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

// Serve the staged vanilla ES modules from dist/ verbatim via publicDir
// without letting Vite rewrite index.html or its importmap.
const virtualEmpty = '\0vskitour-empty'

export default defineConfig({
  publicDir: 'dist',
  build: {
    sourcemap: true,
    rollupOptions: {
      input: virtualEmpty,
    },
  },
  plugins: [
    {
      name: 'vskitour-static-passthrough',
      resolveId(id) {
        if (id === virtualEmpty) return virtualEmpty
      },
      load(id) {
        if (id === virtualEmpty) return 'export {};'
      },
      generateBundle(_, bundle) {
        for (const [fileName, chunk] of Object.entries(bundle)) {
          if (chunk.type === 'chunk' && chunk.facadeModuleId === virtualEmpty) {
            delete bundle[fileName]
          }
        }
      },
    },
    cloudflare(),
  ],
})
