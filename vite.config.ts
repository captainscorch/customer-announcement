import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // tldraw's asset package imports its files with `?url`, which the dependency
  // optimizer cannot load. Serve it unbundled instead.
  optimizeDeps: { exclude: ['@tldraw/assets'] },
})
