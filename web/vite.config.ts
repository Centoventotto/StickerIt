import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: './',
  define: {
    __DESKTOP__: JSON.stringify(mode === 'desktop'),
  },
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
