import {execFileSync} from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function buildSha(){
  if(/^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA??''))return process.env.GITHUB_SHA
  try{return execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}catch{return ''}
}
export default defineConfig({
  define:{__MF_BUILD_SHA__:JSON.stringify(buildSha())},
  plugins: [react()],
  // With in-page navigation only, a relative base works under a GitHub Pages
  // project path, e.g. /more-food/, as well as root hosting.
  base: './',
  build: { license: { fileName: 'THIRD_PARTY_LICENSES.md' } },
})
