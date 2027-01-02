import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {parseRegistry} from './check-ux-registry.mjs'
const source=new URL('../docs/ux/registry.md',import.meta.url)
const output=new URL('../src/features/settings/inspectorIndex.generated.json',import.meta.url)
const rows=parseRegistry(readFileSync(source,'utf8'))
const value=JSON.stringify(Object.fromEntries(rows.map(({id,anchor,kind,path})=>[anchor,{id,kind,path,anchor}])),null,2)+'\n'
if(process.argv.includes('--check')){
 if(readFileSync(output,'utf8')!==value)throw new Error('Inspector index stale; run node scripts/generate-inspector-index.mjs')
}else writeFileSync(fileURLToPath(output),value)
