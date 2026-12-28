/** Build one deterministic derivative from a verified, pinned source checkout.
 * No network access, no photo URLs, no normalization or fabricated measures. */
import {createHash} from 'node:crypto'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

const source=process.argv[2]
if(!source)throw new Error('Usage: node scripts/generate-starter-recipes.mjs /path/to/pinned-source-checkout')
const revision='2f554073f7e730b18d707fe1164d18308f6ec16c'
const originalSha256='41fdc0572b7272ca557d2df22a0fac1cc1f18146e97ebd2c8258c395daf87d8a'
const licenseSha256='28a9529c7d0bb4dc51f4bf5c116a3d16ef247a052f7591466768ddf563fd1cf5'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const original=await readFile(resolve(source,'unitools-recipes-v1.json')),license=await readFile(resolve(source,'LICENSE'))
if(hash(original)!==originalSha256||hash(license)!==licenseSha256)throw new Error('Source or license hash does not match the pinned revision')
const data=JSON.parse(original)
if(data.version!=='2.0.0'||data.license!=='CC BY-SA 4.0'||data.attribution!=='UniTools — theunitools.com'||data.recipes.length!==501||data.countries.length!==127)throw new Error('Unexpected source metadata')
const recipes=data.recipes.map(({photo,...recipe})=>{void photo;return recipe})
const output={format:'more-food.starter-recipes.v1',source:{revision,originalSha256,version:data.version,homepage:data.homepage,license:data.license,licenseUrl:data.licenseUrl,attribution:data.attribution,derivation:'Photographs omitted; recipe data unchanged.'},counts:data.counts,countries:data.countries,recipes}
const bytes=Buffer.from(JSON.stringify(output)+'\n')
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../public/data')
await mkdir(root,{recursive:true})
await writeFile(resolve(root,'unitools-recipes-v2.json'),bytes)
await writeFile(resolve(root,'unitools-cc-by-sa-4.0.txt'),license)
console.log('Starter dataset',bytes.length,'bytes SHA256',hash(bytes),'license SHA256',hash(license))
