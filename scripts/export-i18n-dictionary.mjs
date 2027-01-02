/** Complete, deterministic public dictionary exchange for a Sheet.
 * One semantic key = one row; RU and EN are independent exact strings.
 * Plural cells are reversible JSON text (never slash-joined). */
import fs from 'node:fs'
import {resolve,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const output=join(root,'docs/ux/i18n-dictionary.sheet.json')
const read=p=>fs.readFileSync(join(root,p),'utf8')
function literal(node){return ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node)?node.text:undefined}
function unwrap(node){while(ts.isAsExpression(node)||ts.isSatisfiesExpression(node)||ts.isParenthesizedExpression(node))node=node.expression;return node}
const order=['kind','zero','one','two','few','many','other']
export function dictionaryEntries(entry,readSource){
 const visiting=new Set()
 function load(path,name){
  const identity=path+'#'+name;if(visiting.has(identity))throw Error('Cyclic dictionary '+identity);visiting.add(identity)
  const file=ts.createSourceFile(path,readSource(path),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
  if(file.parseDiagnostics.length)throw Error('Invalid dictionary source '+path)
  const imports=new Map()
  for(const statement of file.statements)if(ts.isImportDeclaration(statement)&&ts.isStringLiteral(statement.moduleSpecifier)&&statement.importClause&&!statement.importClause.isTypeOnly&&statement.importClause.namedBindings&&ts.isNamedImports(statement.importClause.namedBindings))for(const el of statement.importClause.namedBindings.elements)if(!el.isTypeOnly)imports.set(el.name.text,{name:el.propertyName?.text??el.name.text,path:join(dirname(path),statement.moduleSpecifier.text)+'.ts'})
  const declaration=file.statements.flatMap(statement=>ts.isVariableStatement(statement)?[...statement.declarationList.declarations]:[]).find(decl=>ts.isIdentifier(decl.name)&&decl.name.text===name)
  if(!declaration?.initializer)throw Error('Missing dictionary '+identity)
  const object=unwrap(declaration.initializer);if(!ts.isObjectLiteralExpression(object))throw Error('Dictionary must be an object '+identity)
  const values=new Map()
  function set(key,value){if(values.has(key))throw Error('Duplicate dictionary key '+key+' in '+identity);values.set(key,value)}
  for(const property of object.properties){
   if(ts.isSpreadAssignment(property)&&ts.isIdentifier(property.expression)){
    const imported=imports.get(property.expression.text);if(!imported)throw Error('Unknown dictionary spread '+identity)
    for(const [key,value] of load(imported.path,imported.name))set(key,value)
   }else if(ts.isPropertyAssignment(property)){
    const key=ts.isIdentifier(property.name)?property.name.text:literal(property.name);if(!key)throw Error('Nonstatic dictionary key '+identity)
    const node=unwrap(property.initializer)
    if(ts.isObjectLiteralExpression(node)){
     const forms={}
     for(const form of node.properties){
      if(!ts.isPropertyAssignment(form))throw Error('Non-static plural '+key)
      const category=ts.isIdentifier(form.name)?form.name.text:literal(form.name),value=literal(unwrap(form.initializer))
      if(!category||!order.includes(category)||Object.hasOwn(forms,category)||value===undefined)throw Error('Invalid plural category '+key)
      forms[category]=value
     }
     if(forms.kind!=='plural'||!forms.other)throw Error('Invalid plural value '+key)
     const exact=Object.fromEntries(order.filter(category=>Object.hasOwn(forms,category)).map(category=>[category,forms[category]]))
     set(key,{kind:'plural',value:JSON.stringify(exact),source:path})
    }else{
     const value=literal(node);if(value===undefined||!value.trim())throw Error('Invalid string '+key)
     set(key,{kind:'text',value,source:path})
    }
   }else throw Error('Unsupported dictionary property '+identity)
  }
  visiting.delete(identity);return values
 }
 return load(entry,entry.endsWith('/en.ts')?'en':'ru')
}
export function exportDictionary(en,ru){
 if(en.size!==ru.size||[...en.keys()].some(key=>!ru.has(key)))throw Error('EN/RU key parity mismatch')
 const rows=[]
 for(const key of [...en.keys()].sort()){
  const english=en.get(key),russian=ru.get(key)
  if(english.kind!==russian.kind)throw Error('EN/RU message kind mismatch '+key)
  rows.push([key,russian.value,english.value,english.kind,russian.source,english.source])
 }
 return {version:1,columns:['key','ru','en','kind','ruSource','enSource'],count:rows.length,rows}
}
export function serializeDictionary(result){const {rows,...metadata}=result;return JSON.stringify(metadata,null,2).slice(0,-2)+',\n  "rows": [\n'+rows.map(row=>'    '+JSON.stringify(row)).join(',\n')+'\n  ]\n}\n'}
function run(){
 const result=exportDictionary(dictionaryEntries('src/i18n/en.ts',read),dictionaryEntries('src/i18n/ru.ts',read)),raw=serializeDictionary(result)
 if(process.argv.includes('--check')){if(fs.readFileSync(output,'utf8')!==raw)throw Error('Dictionary Sheet export stale; review EN/RU diff and run node scripts/export-i18n-dictionary.mjs')}
 else fs.writeFileSync(output,raw)
 console.log('Dictionary Sheet export:',result.count,'unique keys;',result.rows.filter(row=>row[3]==='plural').length,'plural rows.')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run()

