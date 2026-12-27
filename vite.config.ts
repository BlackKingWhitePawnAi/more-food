import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // With in-page navigation only, a relative base works under a GitHub Pages
  // project path, e.g. /more-food/, as well as root hosting.
  base: './',
  build: { license: { fileName: 'THIRD_PARTY_LICENSES.md' } },
})
