/** Static source/key inventory. Complementary to check-i18n (literal/error guard),
 * registry (interactive anchors), typed message parity and runtime acceptance.
 * It records where copy is sourced, not a claim about runtime state reachability. */
import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {createHash} from 'node:crypto'
import {dictionaryKeys} from './check-ux-registry.mjs'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const snapshot='docs/ui-copy.inventory.json'
const descriptors=new Set(['t','message','messageWith','describeMessage','renderMessage','localizedValue'])
const displayAttributes=new Set(['aria-label','aria-description','aria-valuetext','title','placeholder','alt','label','caption','hint','heading','description','tooltip','ariaLabel','confirmLabel','cancelLabel','emptyLabel','emptyText','loadingLabel','loadingText','error','errorMessage','searchLabel','noResultsLabel','buttonLabel','actionLabel','legend','message','fallbackLabel','createLabel','removeLabel','closeLabel','clearLabel','resetLabel','retryLabel','uploadLabel','cameraLabel','selectLabel','triggerLabel','searchPlaceholder','helperText','supportingText','successMessage','failureMessage','emptyMessage','prompt','tooltipText','children','text','labelText','statusText','valueText','subtitle','actionText','inputPlaceholder'])
const sorted=record=>Object.fromEntries(Object.entries(record).sort(([a],[b])=>a.localeCompare(b,'en')))
const count=(record,key)=>record[key]=(record[key]??0)+1
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(join(dir,entry.name)):/\.tsx?$/.test(entry.name)&&!/\.(test|spec)\./.test(entry.name)?[join(dir,entry.name)]:[])}
function dictionarySource(path){return ['src/i18n/en.ts','src/i18n/ru.ts'].includes(path)||path.startsWith('src/i18n/messages/')||path.startsWith('src/i18n/content/')}
function ast(path,source){return ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,path.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)}
export function scanCopy(path,source,keys){
 const file=ast(path,source),refs={},dynamic={},attributes={},templateFamilies={}
 let jsxText=0,jsxExpressions=0
 function visit(node){
  if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)){
   if(keys.has(node.text)&&!ts.isImportDeclaration(node.parent)&&!ts.isExportDeclaration(node.parent)&&!ts.isLiteralTypeNode(node.parent))count(refs,node.text)
  }
  if(ts.isTemplateExpression(node)&&node.head.text.endsWith('.')&&[...keys].some(key=>key.startsWith(node.head.text)))count(templateFamilies,node.head.text)
  if(ts.isCallExpression(node)){
   const name=ts.isIdentifier(node.expression)?node.expression.text:ts.isPropertyAccessExpression(node.expression)?node.expression.name.text:''
   if(descriptors.has(name)){
    const argument=node.arguments[name==='renderMessage'?1:0]
    if(argument&&!(ts.isStringLiteral(argument)||ts.isNoSubstitutionTemplateLiteral(argument))){const expression=argument.getText(file).replace(/\s+/g,' ');count(dynamic,name+': '+expression)}
   }
  }
  if(ts.isJsxAttribute(node)&&displayAttributes.has(node.name.getText(file)))count(attributes,node.name.getText(file))
  if(ts.isJsxText(node)&&node.getText(file).trim())jsxText++
  if(ts.isJsxExpression(node)&&!ts.isJsxAttribute(node.parent)&&node.expression)jsxExpressions++
  ts.forEachChild(node,visit)
 }
 visit(file)
 return {refs:sorted(refs),dynamic:sorted(dynamic),attributes:sorted(attributes),templateFamilies:sorted(templateFamilies),jsxText,jsxExpressions}
}
function generate(){
 const read=path=>readFileSync(join(root,path),'utf8')
 const keys=dictionaryKeys('src/i18n/en.ts',read),ru=dictionaryKeys('src/i18n/ru.ts',read)
 if(keys.size!==ru.size||[...keys].some(key=>!ru.has(key)))throw Error('UI copy dictionary parity mismatch')
 const sources={},references=new Set(),prefixes=new Set(),noCopyReferenceFiles=[],excludedSourceFiles={}
 for(const full of files(join(root,'src')).sort()){
  const path=relative(root,full).replaceAll('\\','/')
  if(dictionarySource(path)){excludedSourceFiles[path]=path.startsWith('src/i18n/content/')?'Source-derived data projection; separate content inventory and generate-ready-i18n --check, not UI message usage.':'Canonical EN/RU dictionary definition, verified by exact parity and typed message tests; not a UI reference site.';continue}
  const inventory=scanCopy(path,read(path),keys)
  for(const key of Object.keys(inventory.refs))references.add(key)
  for(const prefix of Object.keys(inventory.templateFamilies))prefixes.add(prefix)
  if(Object.keys(inventory.refs).length||Object.keys(inventory.dynamic).length||Object.keys(inventory.attributes).length||Object.keys(inventory.templateFamilies).length||inventory.jsxText||inventory.jsxExpressions)sources[path]=inventory
  else noCopyReferenceFiles.push(path)
 }
 const dynamicTemplateKeys=[...keys].filter(key=>!references.has(key)&&[...prefixes].some(prefix=>key.startsWith(prefix))).sort()
 const dynamicTemplateSet=new Set(dynamicTemplateKeys)
 // Static/platform/legal copy isn't React text. Record exact reviewed assets,
 // keeping legal source pages and install metadata separate from live UI keys.
 const assets={
  'index.html':'Canonical English initial document; localized title/description/lang/dir are applied by the app after boot. More Food is a brand.',
  'public/manifest.webmanifest':'OS install metadata, invariant app name and scope; platform-owned display is not a runtime translatable UI control.',
  'public/licenses/index.html':'Russian explicit legal/source page; source names, original licence notices and links retained.',
  'public/licenses/en.html':'English explicit legal/source page; source names, original licence notices and links retained.'
 }
 const staticAssets=Object.fromEntries(Object.entries(assets).map(([path,reason])=>[path,{sha256:createHash('sha256').update(read(path)).digest('hex'),reason}]))
 return {version:1,scannedSourceFiles:Object.keys(sources).length+noCopyReferenceFiles.length,sourceFiles:Object.keys(sources).length,dictionaryKeys:keys.size,referencedLiteralKeys:references.size,dynamicTemplateKeys,dictionaryOnly:[...keys].filter(key=>!references.has(key)&&!dynamicTemplateSet.has(key)).sort(),staticAssets,excludedSourceFiles,noCopyReferenceFiles,sources}
}
function run(){
 const result=generate(),output=JSON.stringify(result,null,2)+'\n',path=join(root,snapshot)
 if(process.argv.includes('--check')){if(readFileSync(path,'utf8')!==output)throw Error('UI copy inventory stale; review actual source paths/keys and run node scripts/audit-ui-copy.mjs')}
 else writeFileSync(path,output)
 console.log('UI copy inventory:',result.sourceFiles,'source files,',result.dictionaryKeys,'dictionary keys,',result.referencedLiteralKeys,'literal referenced keys,',result.dynamicTemplateKeys.length,'potential template-only keys,',result.dictionaryOnly.length,'dictionary-only keys.')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run()
