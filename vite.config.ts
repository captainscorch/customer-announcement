import fs from 'node:fs'
import { createRequire } from 'node:module'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)

/**
 * Text recognition (`src/lib/ocr.ts`) runs Tesseract in a worker that loads its scripts, its WebAssembly and the
 * English model by URL, not through the bundle. They are served from `/ocr/` under their own names, from
 * node_modules in development and copied into the build, so nothing is fetched from a CDN.
 */
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'tesseract.js/dist/worker.min.js',
  'tesseract-core-simd-lstm.js': 'tesseract.js-core/tesseract-core-simd-lstm.js',
  'tesseract-core-simd-lstm.wasm': 'tesseract.js-core/tesseract-core-simd-lstm.wasm',
  'eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
}

function ocrFiles(): Plugin {
  const resolve = (name: string) => require.resolve(OCR_FILES[name])
  const types: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm', gz: 'application/octet-stream' }
  return {
    name: 'ocr-files',
    configureServer(server) {
      server.middlewares.use('/ocr/', (req, res, next) => {
        const name = (req.url ?? '').replace(/^\//, '').split('?')[0]
        if (!OCR_FILES[name]) return next()
        res.setHeader('Content-Type', types[name.split('.').pop()!] ?? 'application/octet-stream')
        fs.createReadStream(resolve(name)).pipe(res)
      })
    },
    generateBundle() {
      for (const name of Object.keys(OCR_FILES)) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: fs.readFileSync(resolve(name)) })
    },
  }
}

/**
 * Link previews need the preview image at an absolute URL: Slack and X ignore a relative one. The site's
 * address comes from `VITE_SITE_URL` at build time; without it the page has no preview image.
 */
function previewImage(siteUrl: string | undefined): Plugin {
  return {
    name: 'preview-image',
    transformIndexHtml() {
      if (!siteUrl) return []
      const image = new URL('/og.png', siteUrl).href
      const meta = (attrs: Record<string, string>) => ({ tag: 'meta', attrs, injectTo: 'head' as const })
      return [
        meta({ property: 'og:url', content: new URL('/', siteUrl).href }),
        meta({ property: 'og:image', content: image }),
        meta({ property: 'og:image:width', content: '1200' }),
        meta({ property: 'og:image:height', content: '630' }),
        meta({ name: 'twitter:image', content: image }),
      ]
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), ocrFiles(), previewImage(loadEnv(mode, process.cwd()).VITE_SITE_URL)],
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
}))
