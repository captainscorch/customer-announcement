import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // tldraw's asset package imports its files with `?url`, which the dependency
  // optimizer cannot load. Serve it unbundled instead. The WebP encoder finds its
  // .wasm file beside its own script, which it is not once the optimizer has bundled it.
  optimizeDeps: { exclude: ['@tldraw/assets', '@jsquash/webp'] },
})
