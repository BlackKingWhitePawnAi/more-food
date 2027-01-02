/** Inventory of *candidate* user-facing literals. Existing migration debt is
 * fingerprinted; adding new literals is blocked. Technical/provenance false
 * positives are triaged explicitly, never claimed as translated content. */
import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import ts from 'typescript'
const ROOT=resolve(fileURLToPath(new URL('..',import.meta.url)))
const baselinePath=join(ROOT,'docs','i18n-baseline.json')
const technicalPath=join(ROOT,'docs','i18n-technical-audit.json')
const cyrillic=/\p{Script=Cyrillic}/u
const letters=/\p{L}/u
const visibleAttributes=new Set(['aria-label','aria-description','aria-valuetext','title','placeholder','alt','label','hint','caption'])
const visibleObjectProperties=new Set(['label','title','caption','placeholder','description','tooltip','message','hint','ariaLabel','heading'])
const visibleCallNames=new Set(['notify','setNotice','setMessage','setError','setFileError','setHint','setWarning','setStatusText'])
const additionalVisibleAttributes=new Set(['heading','description','tooltip','ariaLabel','confirmLabel','cancelLabel','emptyLabel','emptyText','loadingLabel','loadingText','error','errorMessage','searchLabel','noResultsLabel','buttonLabel','actionLabel','legend','message','fallbackLabel','createLabel','removeLabel','closeLabel','clearLabel','resetLabel','retryLabel','uploadLabel','cameraLabel','selectLabel','triggerLabel','searchPlaceholder','helperText','supportingText','successMessage','failureMessage','emptyMessage','prompt','tooltipText','children','text','labelText','statusText','valueText','subtitle','actionText','inputPlaceholder'])
const additionalVisibleProperties=new Set(['confirmLabel','cancelLabel','emptyLabel','emptyText','loadingLabel','loadingText','errorMessage','searchLabel','noResultsLabel','buttonLabel','actionLabel','legend','fallbackLabel','createLabel','removeLabel','closeLabel','clearLabel','resetLabel','retryLabel','uploadLabel','cameraLabel','selectLabel','triggerLabel','searchPlaceholder','helperText','supportingText','successMessage','failureMessage','emptyMessage','prompt','tooltipText','children','text','labelText','statusText','valueText','subtitle','actionText','inputPlaceholder'])
const additionalVisibleCalls=new Set(['notifyError','setFormError','setValidationError','setShareError','setImportError','setSearchError','setScanError'])
const technicalExact=new Set(['More Food'])
function paths(dir){
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?paths(join(dir,entry.name)):/\.(tsx?|jsx?)$/.test(entry.name)&&!/\.(test|spec)\./.test(entry.name)?[join(dir,entry.name)]:[])
}
export function scanSource(name,text){
 const source=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,name.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
 const found=[]
 function add(node,kind,value){
  const normalized=value.replace(/\s+/g,' ').trim()
  if(!letters.test(normalized)||technicalExact.has(normalized))return
  const line=source.getLineAndCharacterOfPosition(node.getStart(source)).line+1
  found.push({kind,value:normalized,line,fingerprint:createHash('sha256').update(kind+'\0'+normalized).digest('hex').slice(0,24)})
 }
 // A translated string is fine for immediate rendering, but a captured
 // notification/question/action must retain its semantic descriptor. This
 // deliberately detects direct calls only; data-flow review remains required.
 function unwrap(node){while(node&&ts.isParenthesizedExpression(node))node=node.expression;return node}
 function translatedCapture(node,kind){
  node=unwrap(node);if(!node)return
  if(ts.isConditionalExpression(node)){translatedCapture(node.whenTrue,kind);translatedCapture(node.whenFalse,kind);return}
  if(ts.isBinaryExpression(node)&&(node.operatorToken.kind===ts.SyntaxKind.BarBarToken||node.operatorToken.kind===ts.SyntaxKind.QuestionQuestionToken)){
   translatedCapture(node.left,kind);translatedCapture(node.right,kind);return
  }
  if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&['t','renderMessage'].includes(node.expression.text))add(node,'captured-translation:'+kind,node.getText(source))
 }
 function capturedQuestion(node){
  node=unwrap(node);if(!node)return
  if(ts.isConditionalExpression(node)){capturedQuestion(node.whenTrue);capturedQuestion(node.whenFalse);return}
  if(ts.isObjectLiteralExpression(node))for(const property of node.properties){
   if(!ts.isPropertyAssignment(property))continue
   const name=property.name.getText(source).replace(/^['"]|['"]$/g,'')
   if(['title','message','confirmLabel','cancelLabel'].includes(name))translatedCapture(property.initializer,'ask.'+name)
  }
 }
 function inspectCapture(node){
  const expression=node.expression
  const name=ts.isIdentifier(expression)?expression.text:ts.isPropertyAccessExpression(expression)?expression.name.text:undefined
  if(['notify','notifyError','fail'].includes(name))translatedCapture(node.arguments[0],name)
  else if(name==='run')translatedCapture(node.arguments[1],name)
  else if(name==='ask')capturedQuestion(node.arguments[0])
 }
 function inspect(node){
  if(ts.isCallExpression(node))inspectCapture(node)
  if(ts.isJsxText(node)){add(node,'jsx',node.getText(source))}
  else if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)||ts.isTemplateHead(node)||ts.isTemplateMiddle(node)||ts.isTemplateTail(node)){
   const parent=node.parent
   if(ts.isImportDeclaration(parent)||ts.isExportDeclaration(parent)||ts.isLiteralTypeNode(parent)||ts.isPropertyAssignment(parent)&&parent.name===node)return
   let context=parent,expression=node,nonDisplayCondition=false
   // Follow interpolation/conditional branches within a JSX expression or
   // user-facing call, but never arbitrary function bodies or object trees.
   while(ts.isConditionalExpression(context)||ts.isBinaryExpression(context)||ts.isParenthesizedExpression(context)||ts.isTemplateExpression(context)||ts.isTemplateSpan(context)){if(ts.isConditionalExpression(context)&&context.condition===expression)nonDisplayCondition=true;expression=context;context=context.parent}
   const attr=ts.isJsxAttribute(context)?context.name.getText(source):ts.isJsxExpression(context)&&ts.isJsxAttribute(context.parent)?context.parent.name.getText(source):undefined
   const call=ts.isCallExpression(context)?context.expression.getText(source):undefined
   const object=ts.isPropertyAssignment(context)&&!ts.isComputedPropertyName(context.name)?context.name.getText(source).replace(/^['"]|['"]$/g,''):undefined
   if(attr&&visibleAttributes.has(attr))add(node,'attribute:'+attr,node.text)
   else if(ts.isJsxExpression(context)&&!ts.isJsxAttribute(context.parent))add(node,'jsx-expression',node.text)
   else if(call&&visibleCallNames.has(call)&&ts.isCallExpression(context)&&context.arguments[0]===expression)add(node,'message:'+call,node.text)
   else if(object&&visibleObjectProperties.has(object))add(node,'property:'+object,node.text)
   else if(cyrillic.test(node.text))add(node,'cyrillic',node.text)
   else if(!nonDisplayCondition&&attr&&additionalVisibleAttributes.has(attr))add(node,'attribute:'+attr,node.text)
   else if(!nonDisplayCondition&&object&&additionalVisibleProperties.has(object))add(node,'property:'+object,node.text)
   else if(!nonDisplayCondition&&call&&ts.isCallExpression(context)&&((additionalVisibleCalls.has(call)&&context.arguments[0]===expression)||(/(?:^|\.)fail$/.test(call)&&context.arguments[0]===expression)||(/(?:^|\.)run$/.test(call)&&context.arguments[1]===expression)))add(node,'message:'+call,node.text)
   // Catch English prose in rendering modules even when a helper/variable
   // rather than an immediately visible JSX attribute carries it to the UI.
   // Exact technical exceptions remain required; never whitelist a file.
   else if(/^src\/(?:app|features|ui)\//.test(name)&&!nonDisplayCondition&&!attr&&/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(node.text))add(node,'rendering-prose',node.text)
  }
  ts.forEachChild(node,inspect)
 }
 inspect(source)
 return found
}
function scanAll(){
 const files={}
 for(const file of paths(join(ROOT,'src')).sort()){
  const name=relative(ROOT,file).replaceAll('\\','/')
  // These are dictionary/provenance source files, not UI hardcodes.
  if(name==='src/i18n/en.ts'||name==='src/i18n/ru.ts'||name.startsWith('src/i18n/messages/')||name.startsWith('src/i18n/content/'))continue
  const candidates=scanSource(name,readFileSync(file,'utf8'))
  if(candidates.length){
   const counts={}
   for(const c of candidates)counts[c.fingerprint]=(counts[c.fingerprint]??0)+1
   files[name]={counts,total:candidates.length}
  }
 }
 return {version:1,files}
}
/** Exact audited non-UI occurrences. Any drift requires an explicit review;
 * a path/regex wildcard would hide future user-visible text. */
export function subtractTechnical(actual,audit){
 if(audit?.version!==1||!Array.isArray(audit.entries))throw new Error('Invalid i18n technical audit registry')
 const files=Object.fromEntries(Object.entries(actual.files).map(([name,file])=>[name,{counts:{...file.counts},total:file.total}]))
 const seen=new Set()
 for(const entry of audit.entries){
  const {path,fingerprint,count,reason}=entry
  if(typeof path!=='string'||typeof fingerprint!=='string'||!/^[0-9a-f]{24}$/.test(fingerprint)||!Number.isSafeInteger(count)||count<1||typeof reason!=='string'||reason.trim().length<20)throw new Error('Invalid technical audit entry')
  const identity=path+'\0'+fingerprint
  if(seen.has(identity))throw new Error('Duplicate technical audit entry: '+path+' '+fingerprint)
  seen.add(identity)
  const file=files[path]
  if(!file||file.counts[fingerprint]!==count)throw new Error('Stale technical audit entry: '+path+' '+fingerprint)
  delete file.counts[fingerprint];file.total-=count
 }
 for(const [name,file] of Object.entries(files))if(file.total===0)delete files[name]
 return {version:1,files}
}

function run(){
 const audited=JSON.parse(readFileSync(technicalPath,'utf8'))
 const actual=subtractTechnical(scanAll(),audited),total=Object.values(actual.files).reduce((n,f)=>n+f.total,0)
 const baseline=JSON.parse(readFileSync(baselinePath,'utf8')),added=[]
 if(baseline.version!==1)throw new Error('Unsupported i18n inventory format')
 for(const [name,file] of Object.entries(actual.files)){
  const old=baseline.files[name]?.counts??{}
  for(const [hash,count] of Object.entries(file.counts))if(count>(old[hash]??0))added.push(name+': '+hash+' ('+count+' > '+(old[hash]??0)+')')
 }
 if(added.length)throw new Error('New untriaged i18n literal candidates:\n'+added.join('\n'))
 if(process.argv.includes('--record-debt')){writeFileSync(baselinePath,JSON.stringify(actual,null,2)+'\n');console.log('Recorded reduced unresolved literal candidates:',total);return}
 // Once a baseline is published it may only shrink; re-recording debt on
 // a PR cannot silently admit new fingerprints already rejected by main.
 if(process.env.CI||process.argv.includes('--against')){
  const ref=process.argv.includes('--against')?process.argv[process.argv.indexOf('--against')+1]:'origin/main'
  if(!ref||!/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(ref))throw new Error('Invalid i18n baseline ref')
  let published
  try{published=JSON.parse(execFileSync('git',['show',ref+':docs/i18n-baseline.json'],{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','ignore']}))}
  catch{/* Initial staged introduction: no published baseline yet. */}
  if(published){
   const growth=[]
   for(const [name,file] of Object.entries(baseline.files)){
    const old=published.files[name]?.counts??{}
    for(const [hash,count] of Object.entries(file.counts))if(count>(old[hash]??0))growth.push(name+': '+hash)
   }
   if(growth.length)throw new Error('i18n baseline must not grow relative to '+ref+':\n'+growth.join('\n'))
  }
 }
 const releaseReady=/export const I18N_RELEASE_READY\s*=\s*true\b/.test(readFileSync(join(ROOT,'src/i18n/locale.ts'),'utf8'))
 if((releaseReady||process.argv.includes('--release'))&&total>0)throw new Error('i18n release blocked: '+total+' unresolved literal candidates')
 console.log('i18n inventory:',total,'candidate occurrences in',Object.keys(actual.files).length,'files; no new hardcodes.',releaseReady?'Release enabled.':'Preview only, release gate closed.')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{run()}catch(error){console.error(error.message);process.exitCode=1}
}
