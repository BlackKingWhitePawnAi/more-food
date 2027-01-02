/** Checked-in public UI metadata snapshot. CI never reads a private Sheet. */
import fs from 'node:fs'
import {resolve,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {parseRegistry} from './check-ux-registry.mjs'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const snapshotPath=join(root,'docs/ux/control-labels.sheet.json')
const read=p=>fs.readFileSync(join(root,p),'utf8')
function string(node){return ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)?node.text:undefined}
function unwrap(n){while(ts.isAsExpression(n)||ts.isSatisfiesExpression(n)||ts.isParenthesizedExpression(n))n=n.expression;return n}
export function dictionaryValues(entry,readSource){
 const visiting=new Set()
 function load(path,name){
  const token=path+'#'+name;if(visiting.has(token))throw Error('Cyclic dictionary '+token);visiting.add(token)
  const file=ts.createSourceFile(path,readSource(path),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
  const imports=new Map()
  for(const s of file.statements)if(ts.isImportDeclaration(s)&&ts.isStringLiteral(s.moduleSpecifier)&&s.importClause?.namedBindings&&ts.isNamedImports(s.importClause.namedBindings))for(const e of s.importClause.namedBindings.elements)imports.set(e.name.text,{name:e.propertyName?.text??e.name.text,path:join(dirname(path),s.moduleSpecifier.text)+'.ts'})
  const decl=file.statements.flatMap(s=>ts.isVariableStatement(s)?[...s.declarationList.declarations]:[]).find(d=>ts.isIdentifier(d.name)&&d.name.text===name)
  if(!decl?.initializer)throw Error('Missing dictionary '+token)
  const obj=unwrap(decl.initializer);if(!ts.isObjectLiteralExpression(obj))throw Error('Invalid dictionary '+token)
  const values=new Map()
  for(const p of obj.properties){
   if(ts.isSpreadAssignment(p)&&ts.isIdentifier(p.expression)){const i=imports.get(p.expression.text);if(!i)throw Error('Unknown dictionary spread');for(const [k,v] of load(i.path,i.name))values.set(k,v)}
   else if(ts.isPropertyAssignment(p)){
    const k=ts.isIdentifier(p.name)?p.name.text:string(p.name),value=unwrap(p.initializer)
    if(!k)throw Error('Nonstatic dictionary key')
    if(ts.isObjectLiteralExpression(value)){
     const forms=value.properties.filter(ts.isPropertyAssignment).map(v=>({key:ts.isIdentifier(v.name)?v.name.text:string(v.name),value:string(v.initializer)}))
     const variants=forms.filter(v=>v.key!=='kind').map(v=>v.value)
     if(!variants.length||variants.some(v=>v===undefined))throw Error('Unsupported template '+k)
     values.set(k,variants)
    }else{
     const literal=string(value);if(literal===undefined)throw Error('Unsupported label '+k);values.set(k,[literal])
    }
   }else throw Error('Unsupported dictionary field')
  }
  visiting.delete(token);return values
 }
 return load(entry,entry.endsWith('/en.ts')?'en':'ru')
}
const normalize=s=>s.replace(/\s+/g,' ').trim()
export function labelFor(row,ru){
 if(!row.keys.length)return '[Описание] '+row.result
 const templates=[]
 for(const k of row.keys){const values=ru.get(k);if(!values)throw Error('Missing RU key '+k);for(const v of values)if(!templates.includes(v))templates.push(v)}
 return templates.join(' / ')
}
export function validateSnapshot(rows,snapshot,en,ru){
 const entries=[...snapshot.controls,...(snapshot.repositoryAdditions??[])]
 const map=new Map(entries.map(r=>[r.id,r]))
 const additions=new Set((snapshot.repositoryAdditions??[]).map(r=>r.id))
 if(map.size!==entries.length)throw Error('Duplicate snapshot IDs')
 for(const row of rows){
  const actual=map.get(row.id);if(!actual)throw Error('Missing snapshot ID '+row.id)
  if(actual.anchor!==row.anchor||actual.kind!==row.kind||JSON.stringify(actual.keys)!==JSON.stringify(row.keys))throw Error('Snapshot binding or keys changed: '+row.id)
  for(const key of row.keys)if(!en.has(key)||!ru.has(key))throw Error('Missing EN/RU key '+key)
  if(row.keys.length ? normalize(actual.label)!==normalize(labelFor(row,ru)) : (!actual.label.startsWith('[Описание] ')||!actual.label.slice(11).trim()||(additions.has(row.id)&&normalize(actual.label)!==normalize(labelFor(row,ru)))))throw Error('Sheet RU label/template mismatch: '+row.id+' expected '+actual.label+' actual '+labelFor(row,ru))
  map.delete(row.id)
 }
 if(map.size)throw Error('Obsolete snapshot IDs: '+[...map.keys()].join(', '))
 return entries.length
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const rows=parseRegistry(read('docs/ux/registry.md')),en=dictionaryValues('src/i18n/en.ts',read),ru=dictionaryValues('src/i18n/ru.ts',read)
 const snapshot=JSON.parse(fs.readFileSync(snapshotPath,'utf8'))
 if(process.argv.includes('--append-reviewed')){
  const present=new Set([...snapshot.controls,...(snapshot.repositoryAdditions??[])].map(r=>r.id))
  snapshot.repositoryAdditions=[...(snapshot.repositoryAdditions??[]),...rows.filter(r=>!present.has(r.id)).map(r=>({id:r.id,label:labelFor(r,ru),kind:r.kind,anchor:r.anchor,keys:r.keys}))]
  validateSnapshot(rows,snapshot,en,ru)
  fs.writeFileSync(snapshotPath,JSON.stringify(snapshot,null,2)+'\n')
 }
 console.log('Sheet label contract: '+validateSnapshot(rows,snapshot,en,ru)+' controls verified; '+snapshot.controls.length+' imported, '+(snapshot.repositoryAdditions?.length??0)+' repository additions.')
}
