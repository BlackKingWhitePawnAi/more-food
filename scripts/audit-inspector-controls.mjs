/** Static coverage inventory; not a claim about mounted DOM. */
import fs from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {parseRegistry} from './check-ux-registry.mjs'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const anchors=new Set(parseRegistry(fs.readFileSync(join(root,'docs/ux/registry.md'),'utf8')).map(row=>row.anchor))
const tags=new Set(['button','input','textarea','select','a','summary','Button','IconButton','Chip','SearchField','OutlinedSearchField','SearchSelect','FreeTextAutocomplete','ActionMenu','SegmentedControl','ExpansionItem','SectionExpansionItem','PhotoInput','PortionStepper','InfoBadgePopover','ChoiceGroup'])
const shared=new Set(['PhotoInput','PortionStepper','InfoBadgePopover'])
const rows=[]
function walk(node,fn){fn(node);ts.forEachChild(node,child=>walk(child,fn))}
for(const name of fs.readdirSync(join(root,'src'),{recursive:true}).filter(p=>/\.tsx$/.test(p)&&!/\.(test|spec)\./.test(p))){
 const path='src/'+name
 const content=fs.readFileSync(join(root,path),'utf8'),file=ts.createSourceFile(path,content,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 walk(file,node=>{
  if(!ts.isJsxSelfClosingElement(node)&&!ts.isJsxOpeningElement(node))return
  const tag=node.tagName.getText(file),props=node.attributes.properties
  const attr=name=>props.find(prop=>ts.isJsxAttribute(prop)&&prop.name.getText(file)===name)
  const role=attr('role')?.initializer?.getText(file)
  if(!tags.has(tag)&&(!role||!/^["'](button|option|menuitem|tab|checkbox|slider|radio|switch|link)["']$/.test(role)))return
  const binding=['data-testid','testId','headerTestId','valueTestId'].map(attr).find(Boolean)
  const value=binding?.initializer?.getText(file),literal=value?.match(/^["']([^"']+)["']$/)?.[1]
  const nestedTrigger=tag==='ActionMenu'?attr('textTrigger')?.getText(file).match(/testId:\s*['"]([^'"]+)['"]/)?.[1]:undefined
  const kind=tag==='summary'&&path==='src/ui/ExpansionItem.tsx'?'delegated-context':nestedTrigger&&anchors.has(nestedTrigger)?'delegated-context':tag==='input'&&(attr('hidden')||attr('type')?.initializer?.getText(file).match(/^["']hidden["']$/))?'hidden-input':
    literal&&anchors.has(literal)?'registered':binding&&!literal?'dynamic-binding':literal?'legacy-unregistered':
    shared.has(tag)?'shared-internal-controls':props.some(ts.isJsxSpreadAttribute)?'spread-props':'needs-context'
  const line=file.getLineAndCharacterOfPosition(node.getStart(file)).line+1
  rows.push({path,line,tag,kind})
 })
}
const summary=rows.reduce((counts,row)=>(counts[row.kind]=(counts[row.kind]??0)+1,counts),{})
console.log(JSON.stringify({summary,...(process.argv.includes('--details')?{rows}: {})},null,2))
if(process.argv.includes('--check')&&rows.some(r=>r.kind==='needs-context'||r.kind==='legacy-unregistered')){console.error('Unclassified interactive JSX sites; register a binding or document a specific shared delegation.');process.exitCode=1}
