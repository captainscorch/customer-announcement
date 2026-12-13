import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // tldraw's asset package imports its files with `?url`, which the dependency
  // optimizer cannot load. Serve it unbundled instead. The WebP encoder finds its
  // .wasm file beside its own script, which it is not once the optimizer has bundled it.
  optimizeDeps: { exclude: ['@tldraw/assets', '@jsquash/webp'] },
  build: {
    rollupOptions: {
      output: {
        // tldraw is most of the download and changes only with an upgrade: in a chunk of its
        // own it stays cached when the app changes. The encoders load on first use (see lib/encode.ts).
        manualChunks(id) {
          if (/node_modules\/(@?tldraw|@tiptap|prosemirror|@radix-ui|radix-ui)/.test(id)) return 'tldraw'
          if (/node_modules\/(react|react-dom|scheduler|react-router)\//.test(id)) return 'react'
        },
      },
    },
    // The tldraw chunk alone is about 2 MB; Vite's 500 kB warning cannot be met by splitting the app.
    chunkSizeWarningLimit: 2500,
  },
})
