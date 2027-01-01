/** Repository-only UX registry. This reads existing JSX bindings and canonical
 * dictionary objects; it is not a runtime navigation/flow specification. */
import {readFileSync,readdirSync} from 'node:fs'
import {resolve,relative,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'

const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const idPattern=/^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+){2,}$/
const anchorPattern=/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/
const keyPattern=/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/
const bindingNames=new Set(['data-testid','testId','createTestId','headerTestId','titleTestId','valueTestId'])
const header='| ID | Test ID | Тип | Привязка | i18n keys | Действие / результат | Область |'
const strip=cell=>cell.trim().replace(/^\x60(.*)\x60$/,'$1')
function requireValue(value,what){if(!value)throw new Error(what)}

export function parseRegistry(markdown){
 const lines=markdown.split(/\r?\n/)
 const start=lines.indexOf(header)
 requireValue(start>=0,'UX registry table missing')
 requireValue(/^\|(?: *-+ *\|){7}$/.test(lines[start+1]??''),'UX registry table separator invalid')
 const rows=[]
 for(let i=start+2;lines[i]?.startsWith('|');i++){
  const cells=lines[i].split('|').slice(1,-1).map(strip)
  requireValue(cells.length===7&&cells.every(Boolean),'Invalid registry row '+(i+1))
  const [id,anchor,kind,binding,keyList,result,scope]=cells
  requireValue(idPattern.test(id),'Invalid semantic ID: '+id)
  requireValue(anchorPattern.test(anchor),'Invalid stable test ID: '+anchor)
  const match=/^(src\/[\w./-]+\.tsx?)(?: ×([2-9]\d*))?$/.exec(binding)
  requireValue(match&&!match[1].includes('..'),'Invalid source binding: '+binding)
  const count=Number(match[2]??1)
  requireValue(anchor===id||!idPattern.test(anchor),'Do not add a second dotted ID: '+id)
  requireValue(count===1||(!idPattern.test(anchor)&&scope.includes('legacy ID')),'Duplicate binding requires explicitly scoped legacy exception: '+id)
  const keys=keyList==='-'?[]:keyList.split(',').map(strip)
  requireValue(keys.every(key=>keyPattern.test(key)),'Invalid i18n key in '+id)
  requireValue(new Set(keys).size===keys.length,'Duplicate i18n key in '+id)
  rows.push({id,anchor,kind,path:match[1],count,keys,result,scope})
 }
 requireValue(rows.length>0,'Empty UX registry')
 return rows
}

function sourceFile(path,text){
 const file=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,path.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
 requireValue(!file.parseDiagnostics.length,'Cannot parse UX source: '+path)
 return file
}
function walk(node,visit){visit(node);ts.forEachChild(node,child=>walk(child,visit))}
function literal(node){
 if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))return node.text
}
function literalBranches(node){
 if(!node)return []
 if(ts.isJsxExpression(node))return literalBranches(node.expression)
 if(ts.isParenthesizedExpression(node))return literalBranches(node.expression)
 if(ts.isConditionalExpression(node))return [...literalBranches(node.whenTrue),...literalBranches(node.whenFalse)]
 const value=literal(node)
 return value===undefined?[]:[value]
}
/** Count declarations, never selector/query strings or comments. Branch
 * literals of one JSX attribute are separate anchors, as are option objects. */
export function scanBindings(path,text){
 const file=sourceFile(path,text),bindings=new Map(),strings=new Set()
 walk(file,node=>{
  const value=literal(node)
  if(value!==undefined)strings.add(value)
  let name,initializer
  if(ts.isJsxAttribute(node)){name=node.name.getText(file);initializer=node.initializer}
  else if(ts.isPropertyAssignment(node)){name=ts.isIdentifier(node.name)?node.name.text:literal(node.name);initializer=node.initializer}
  if(bindingNames.has(name))for(const value of new Set(literalBranches(initializer)))bindings.set(value,(bindings.get(value)??0)+1)
 })
 return {bindings,strings}
}
function unwrap(node){
 while(ts.isAsExpression(node)||ts.isSatisfiesExpression(node)||ts.isParenthesizedExpression(node))node=node.expression
 return node
}
/** Resolve only the actual imported dictionaries and object spreads, not all
 * message fragments on disk (which could include unused or deleted keys). */
export function dictionaryKeys(entry,read){
 const active=new Set()
 function object(path,name){
  const identity=path+'#'+name
  requireValue(!active.has(identity),'Cyclic dictionary export: '+identity)
  active.add(identity)
  const file=sourceFile(path,read(path))
  const imports=new Map()
  for(const statement of file.statements)if(ts.isImportDeclaration(statement)&&statement.importClause&&!statement.importClause.isTypeOnly&&ts.isStringLiteral(statement.moduleSpecifier)){
   const named=statement.importClause.namedBindings
   if(named&&ts.isNamedImports(named))for(const el of named.elements)if(!el.isTypeOnly)imports.set(el.name.text,{name:el.propertyName?.text??el.name.text,module:statement.moduleSpecifier.text})
  }
  const decl=file.statements.flatMap(statement=>ts.isVariableStatement(statement)?[...statement.declarationList.declarations]:[]).find(decl=>ts.isIdentifier(decl.name)&&decl.name.text===name)
  requireValue(decl?.initializer,'Dictionary declaration missing: '+identity)
  const expression=unwrap(decl.initializer)
  requireValue(ts.isObjectLiteralExpression(expression),'Dictionary must be an object: '+identity)
  const keys=new Set()
  for(const prop of expression.properties){
   if(ts.isPropertyAssignment(prop)){
    const key=ts.isIdentifier(prop.name)?prop.name.text:literal(prop.name)
    requireValue(key,'Non-static key in '+identity);keys.add(key)
   }else if(ts.isSpreadAssignment(prop)&&ts.isIdentifier(prop.expression)){
    const imported=imports.get(prop.expression.text)
    requireValue(imported&&imported.module.startsWith('.'),'Non-local dictionary spread in '+identity)
    const modulePath=join(path.slice(0,path.lastIndexOf('/')),imported.module).replaceAll('\\','/')+'.ts'
    for(const key of object(modulePath,imported.name))keys.add(key)
   }else throw new Error('Unsupported dictionary property in '+identity)
  }
  active.delete(identity)
  return keys
 }
 return object(entry,entry.endsWith('/en.ts')?'en':'ru')
}

export function validateRegistry(rows,sources,en,ru){
 const ids=new Set(),anchors=new Set(),actual=new Map(),scans=new Map()
 for(const [path,text] of sources){
  const scan=scanBindings(path,text)
  scans.set(path,scan)
  for(const [anchor,count] of scan.bindings){
   const list=actual.get(anchor)??new Map()
   list.set(path,count);actual.set(anchor,list)
  }
 }
 for(const {id,anchor,path,count,keys} of rows){
  requireValue(!ids.has(id),'Duplicate semantic ID: '+id);ids.add(id)
  requireValue(!anchors.has(anchor),'Duplicate registry test ID: '+anchor);anchors.add(anchor)
  const placements=actual.get(anchor)
  requireValue(placements?.size===1&&placements.get(path)===count,'Missing, moved or colliding source binding: '+id+' → '+anchor)
  const literals=scans.get(path).strings
  for(const key of keys){
   requireValue(en.has(key)&&ru.has(key),'Unknown EN/RU key '+key+' in '+id)
   requireValue(literals.has(key),'Key not referenced at source binding: '+key+' in '+id)
  }
 }
 // New dotted IDs are part of the registry contract; old unregistered test
 // selectors are not renamed or forced into the table by this migration.
 for(const anchor of actual.keys())if(idPattern.test(anchor))requireValue(anchors.has(anchor),'Unregistered semantic test ID: '+anchor)
 return {controls:rows.length,bindings:rows.reduce((sum,row)=>sum+row.count,0)}
}

function sourcePaths(dir){
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?sourcePaths(join(dir,entry.name)):/\.tsx?$/.test(entry.name)&&!/\.(test|spec)\.tsx?$/.test(entry.name)?[join(dir,entry.name)]:[])
}
function run(){
 const read=path=>readFileSync(join(root,path),'utf8')
 const rows=parseRegistry(read('docs/ux/registry.md'))
 const sources=new Map(sourcePaths(join(root,'src')).map(path=>[relative(root,path).replaceAll('\\','/'),readFileSync(path,'utf8')]))
 const result=validateRegistry(rows,sources,dictionaryKeys('src/i18n/en.ts',read),dictionaryKeys('src/i18n/ru.ts',read))
 console.log('UX registry: '+result.controls+' control types; '+result.bindings+' verified declaration sites; EN/RU references valid.')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run()
