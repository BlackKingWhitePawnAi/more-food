import {readFileSync} from 'node:fs'
// Native Playwright runs under ESM Node, independently of Vite JSON transforms.
export const releaseVersion:string=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version
