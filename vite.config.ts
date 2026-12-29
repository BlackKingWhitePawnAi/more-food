import {execFileSync} from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function buildSha(){
  try{
    const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
    if(process.env.GITHUB_SHA&&process.env.GITHUB_SHA!==head)return ''
    if(execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim())return ''
    return head
  }catch{return ''}
}
export default defineConfig({
  define:{__MF_BUILD_SHA__:JSON.stringify(buildSha())},
  plugins: [react()],
  // With in-page navigation only, a relative base works under a GitHub Pages
  // project path, e.g. /more-food/, as well as root hosting.
  base: './',
  build: { license: { fileName: 'THIRD_PARTY_LICENSES.md' } },
})
