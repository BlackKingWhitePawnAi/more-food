import { readdirSync,readFileSync } from 'node:fs'
import { join,relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect,it } from 'vitest'

const root=fileURLToPath(new URL('..',import.meta.url))
function sources(dir:string):string[]{
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?sources(join(dir,entry.name)):entry.name.endsWith('.tsx')?[join(dir,entry.name)]:[])
}

it('keeps every user-editable native text-like control in the outlined label system',()=>{
  const missing:string[]=[]
  for(const file of sources(root)){
    const name=relative(root,file),source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
    function inspect(node:ts.Node){
      if(ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)){
        const tag=node.tagName.getText(source)
        if(['input','textarea','select'].includes(tag)){
          const attr=node.attributes.properties.find((a):a is ts.JsxAttribute=>ts.isJsxAttribute(a)&&a.name.getText(source)==='type')
          const type=attr?.initializer&&ts.isStringLiteral(attr.initializer)?attr.initializer.text:undefined
          const nativeNonField=type!==undefined&&['checkbox','radio','range','file','hidden','color','button','submit','reset'].includes(type)
          // SearchSelect implements the same shared grid with an anchored popup;
          // the date pill has an overlaid native date-picker trigger; the dense
          // notification row is an already-notched native time control.
          // SearchField is a standalone filter surface with a persistent description, not a form.
          // RecipeSortControl is one finite list-sorting select: standard FloatingLabel
          // or a compact target-sized icon overlay with the same accessible native select.
          const specialized=(name==='features/recipes/RecipeSortControl.tsx'&&tag==='select')||(name==='ui/SearchField.tsx'&&type==='search')||name==='ui/SearchSelect.tsx'||(name==='features/planning/DateNavigation.tsx'&&type==='date')||(name==='features/notifications/Notifications.tsx'&&type==='time')
          let outlined=false
          for(let parent:ts.Node|undefined=node.parent;parent;parent=parent.parent){
            if(ts.isJsxElement(parent)&&['FloatingLabel','Field'].includes(parent.openingElement.tagName.getText(source)))outlined=true
          }
          if(!nativeNonField&&!specialized&&!outlined)missing.push(name+':'+(source.getLineAndCharacterOfPosition(node.getStart(source)).line+1)+' '+tag)
        }
      }
      ts.forEachChild(node,inspect)
    }
    inspect(source)
  }
  expect(missing).toEqual([])
})

it('keeps floating caption text free of accidental outer whitespace for stable accessible label lookup',()=>{
  const malformed:string[]=[]
  for(const file of sources(root)){
    const source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
    function inspect(node:ts.Node){
      if(ts.isJsxAttribute(node)&&node.name.getText(source)==='caption'&&node.initializer&&ts.isJsxExpression(node.initializer)){
        const expr=node.initializer.expression
        if(expr&&ts.isJsxFragment(expr)){
          const first=expr.children[0],last=expr.children.at(-1)
          if((first&&ts.isJsxText(first)&&/^ /.test(first.text))||(last&&ts.isJsxText(last)&&/ $/.test(last.text)))malformed.push(relative(root,file)+':'+(source.getLineAndCharacterOfPosition(node.getStart(source)).line+1))
        }
      }
      ts.forEachChild(node,inspect)
    }
    inspect(source)
  }
  expect(malformed).toEqual([])
})

it('routes every native search and editable combobox through the shared clearable search UI',()=>{
 const bypasses:string[]=[]
 for(const file of sources(root)){
  const name=relative(root,file),source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
  function inspect(node:ts.Node){
   if((ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node))&&node.tagName.getText(source)==='input'){
    const literal=(key:string)=>{
     const attr=node.attributes.properties.find((a):a is ts.JsxAttribute=>ts.isJsxAttribute(a)&&a.name.getText(source)===key)
     return attr?.initializer&&ts.isStringLiteral(attr.initializer)?attr.initializer.text:undefined
    }
    if(literal('type')==='search'&&name!=='ui/SearchField.tsx'||literal('role')==='combobox'&&!['ui/SearchSelect.tsx','ui/FreeTextAutocomplete.tsx'].includes(name))bypasses.push(name)
   }
   ts.forEachChild(node,inspect)
  }
  inspect(source)
 }
 expect(bypasses).toEqual([])
})
