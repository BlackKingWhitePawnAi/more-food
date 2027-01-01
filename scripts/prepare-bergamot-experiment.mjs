/** Explicit PRIVATE experiment only. Not prebuild, not CI, not public assets.
 * Given the official pinned tarball and three compressed weights, verify every
 * byte and stage a local static harness outside the repository. */
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,realpath,rename,rm,stat,writeFile,mkdtemp} from 'node:fs/promises'
import {dirname,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
const repo=await realpath(fileURLToPath(new URL('../',import.meta.url)))
const manifest=JSON.parse(await readFile(join(repo,'src/i18n/machine/bergamot/manifest.json'),'utf8'))
const sha=(buffer,kind='sha256',encoding='hex')=>createHash(kind).update(buffer).digest(encoding)
if(process.argv.length!==6||process.argv[2]!=='--input'||process.argv[4]!=='--output')throw new Error('Usage: node scripts/prepare-bergamot-experiment.mjs --input PRIVATE_DIR --output PRIVATE_NEW_ASSET_DIR')
const input=await realpath(resolve(process.argv[3])),output=resolve(process.argv[5]),parent=await realpath(dirname(output))
if(parent===repo||parent.startsWith(repo+sep)||input===repo||input.startsWith(repo+sep))throw new Error('Keep model binaries and staged files outside the repo')
if(parent!==dirname(output))throw new Error('Output parent must be a real directory, not a symlink')
try{await stat(output);throw new Error('Output already exists; choose a new private directory')}catch(error){if(error.code!=='ENOENT')throw error}
const tarball=join(input,'bergamot.tgz')
if((await stat(tarball)).size!==1852075)throw new Error('Runtime archive length mismatch')
const archive=await readFile(tarball)
if('sha512-'+sha(archive,'sha512','base64')!==manifest.runtime.integrity)throw new Error('Runtime archive mismatch')
const staging=await mkdtemp(join(parent,'.bergamot-private-'))
try{
 for(const [name,spec] of Object.entries(manifest.files)){
  const inputFile=join(input,'models',name)
  if('generation'in spec&&(await stat(inputFile)).size!==spec.bytes)throw new Error('Pinned compressed asset length mismatch: '+name)
  const data='generation'in spec?await readFile(inputFile):execFileSync('tar',['-xOf',tarball,'package/worker/'+name],{maxBuffer:spec.bytes+1024})
  if(data.length!==spec.bytes||sha(data)!==spec.sha256)throw new Error('Pinned asset mismatch: '+name)
  if('rawBytes'in spec){const raw=gunzipSync(data,{maxOutputLength:spec.rawBytes});if(raw.length!==spec.rawBytes||sha(raw)!==spec.rawSha256)throw new Error('Pinned raw asset mismatch: '+name)}
  await writeFile(join(staging,name),data,{flag:'wx'});console.log('Verified',name,data.length)
 }
 await mkdir(parent,{recursive:true});await rename(staging,output)
 console.log('Staged PRIVATE assets outside repository:',output)
}catch(error){await rm(staging,{recursive:true,force:true});throw error}
