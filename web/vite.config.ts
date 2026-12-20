import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The same build runs everywhere: the page asks the program around it what it can do
// (src/platform/host.ts). `--mode android` and `--mode desktop` only change where it goes.
export default defineConfig({
  plugins: [react()],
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
})
