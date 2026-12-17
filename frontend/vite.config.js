import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { notFoundPage } from './src/utils/notFoundPage.js'

// Vercel answers any address that is not a file or a known route with dist/404.html and HTTP 404, so unknown
// addresses are real "not found" responses instead of the homepage shell with HTTP 200 (a soft 404).
// The page is the built React shell, kept out of search results.
function notFoundHtml() {
  return {
    name: 'protv-not-found-page',
    writeBundle(options) {
      const index = join(options.dir, 'index.html')
      writeFileSync(join(options.dir, '404.html'), notFoundPage(readFileSync(index, 'utf8')))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), notFoundHtml()],
})
