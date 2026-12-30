/** Stable SemVer release policy: package.json and both lockfile copies agree.
 * This does not change versions or inspect commit messages, and never bumps on retries. */
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const stable=/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/
function parse(version){
 if(typeof version!=='string'||!stable.test(version))throw new Error('Expected stable SemVer X.Y.Z (components 0–9999): '+JSON.stringify(version))
 return version.split('.').map(Number)
}
export function checkReleaseVersion(pkg,lock,{baseVersion,approvedMajor}={}){
 const current=pkg?.version
 const [major,minor,patch]=parse(current)
 if(lock?.version!==current||lock?.packages?.['']?.version!==current)throw new Error('package.json and package-lock.json root versions must agree')
 if(baseVersion===undefined)return 'validated'
 const [baseMajor,baseMinor,basePatch]=parse(baseVersion)
 if(major===baseMajor&&minor===baseMinor+1&&patch===0)return 'minor'
 if(major===baseMajor&&minor===baseMinor&&patch===basePatch+1)return 'patch'
 // Pre-1.0 stacked release PRs may assign a later version before earlier releases merge.
 // The version must still increase; lockfile consistency and major approval remain mandatory.
 if(baseMajor===0&&major===0){
  if(minor>baseMinor||minor===baseMinor&&patch>basePatch)return 'pre-1.0 increase'
  throw new Error(`Release version ${current} must increase after ${baseVersion}; reconcile parallel branches with current main`)
 }
 if(major===baseMajor+1&&minor===0&&patch===0){
  if(approvedMajor===current)return 'approved major'
  throw new Error('Major version changes require explicit owner approval for this exact version')
 }
 throw new Error(`Release version ${current} must be the next minor or patch after ${baseVersion}; reconcile parallel branches with current main`)
}
const root=new URL('../',import.meta.url)
function read(name){return JSON.parse(readFileSync(new URL(name,root),'utf8'))}
function run(args){
 if(args.length>2||args.length===1||args.length===2&&args[0]!=='--base')throw new Error('Usage: node scripts/check-release-version.mjs [--base <git-ref>]')
 if(args.length&&!/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(args[1]))throw new Error('Invalid base ref')
 const baseVersion=args.length?JSON.parse(execFileSync('git',['show',args[1]+':package.json'],{cwd:fileURLToPath(root),encoding:'utf8'})).version:undefined
 if(args.length)parse(baseVersion)
 console.log('Release version:',read('package.json').version,checkReleaseVersion(read('package.json'),read('package-lock.json'),{baseVersion,approvedMajor:process.env.MORE_FOOD_APPROVED_MAJOR_VERSION}))
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 try{run(process.argv.slice(2))}catch(error){console.error(error.message);process.exitCode=1}
}
