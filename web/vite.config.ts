import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// GitHub Pages runs the docs/ folder through Jekyll, which skips files whose name starts with
// "_" (Rollup can make chunks like that): an empty .nojekyll serves the folder as it is.
const noJekyll = (): Plugin => ({
  name: 'stickerit-nojekyll',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' })
  },
})

// The same build runs everywhere: the page asks the program around it what it can do
// (src/platform/host.ts). `--mode android`, `--mode desktop` and `--mode pages` only change
// where it goes. Paths are relative (base './'), so the site works in any folder of any domain.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'pages' ? [noJekyll()] : [])],
  base: './',
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
  },
  optimizeDeps: {
    exclude: ['@jsquash/webp', '@evan/opus'],
  },
}))
