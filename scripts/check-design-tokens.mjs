// Fail the PR when visual literals escape the centralized token sources.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const visual=/^(?:font(?:-size|-weight|-family)?|line-height|letter-spacing|(?:padding|margin|gap|inset)(?:-[a-z-]+)?|(?:row|column)-gap|border(?:-[a-z]+)*(?:-radius|-color|-width)?|outline(?:-color|-width|-offset)?|box-shadow|text-shadow|color|[a-z-]+-color|background(?:-color|-image)?|fill|stroke|stroke-width|(?:min-)?(?:block|inline)-size)$/
const tracks=/^(?:flex|flex-basis|grid-template-columns|grid-template-rows)$/
const dimensions=/^(?:(?:min|max)-)?(?:width|height|inline-size|block-size)$/
const sizing=/^(?:font(?:-size|-weight|-family)?|line-height|letter-spacing|(?:padding|margin|gap|inset)(?:-[a-z-]+)?|(?:row|column)-gap|border(?:-[a-z]+)*(?:-radius|-width)?|outline(?:-width|-offset)?|box-shadow|text-shadow|stroke-width)$/
const color=/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(/i
const namedColor=/\b(?:white|black|red|green|blue|yellow|gray|grey|purple|orange|pink|brown|cyan|magenta|rebeccapurple|aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|blanchedalmond|blueviolet|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|dark[a-z]+|deep[a-z]+|dimgray|dimgrey|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|greenyellow|honeydew|hotpink|indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|light[a-z]+|lime|limegreen|linen|maroon|medium[a-z]+|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|olivedrab|orangered|orchid|pale[a-z]+|papayawhip|peachpuff|peru|plum|powderblue|rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|skyblue|slateblue|slategray|slategrey|snow|springgreen|steelblue|tan|teal|thistle|tomato|turquoise|violet|wheat|whitesmoke|yellowgreen)\b/i
const lengths=/(?:^|[^\w.-])(?:-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+))(?:px|rem|em|pt|pc|mm|cm|in|ex|rex|ch|rch|ic|ric|cap|rcap|lh|rlh)\b/i
const relativeMetric=/(?:^|[^\w.-])(?:-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+))(?:[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max)|%)(?=$|[^\w-])/i
const spacing=/^(?:(?:padding|margin|gap|inset)(?:-[a-z-]+)?|(?:row|column)-gap)$/
const numeric=/^\s*-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)\s*$/
const normalize=k=>k.startsWith('--')?k:k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())
function cssPropertyName(key){
 if(key.startsWith('--'))return key
 const lower=key.toLowerCase()
 // CSSOM setProperty uses CSS property names (ASCII case-insensitive).
 // Keep the previous guard's camelCase diagnostics for malformed names
 // such as setProperty('fontSize', ...), too.
 return visual.test(lower)||tracks.test(lower)||dimensions.test(lower)?lower:normalize(key)
}
/** A shorthand can contain unitless weight/leading, relative sizes and
 * unquoted or quoted family names, none of which are caught reliably by
 * searching for CSS dimension units. Require the whole shorthand to be
 * inherited/reset or composed exclusively of variable references. Slash
 * joins size/leading; a var() fallback, if present, is itself token-only.
 * We deliberately do not parse resolved CSS values: those belong to the
 * centralized token sources, and the browser validates shorthand grammar. */
function tokenFontShorthand(value,reference,allowReset=true){
 const input=value.replace(/\/\*[\s\S]*?\*\//g,' ').replace(/\s*!important\s*$/i,'').trim()
 if(/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(input))return allowReset
 let index=0
 function spaces(){
  const start=index
  while(index<input.length&&/\s/.test(input[index]))index++
  return index>start
 }
 function variable(depth){
  // Protect the checker from pathological nesting while allowing ordinary
  // chained semantic fallbacks; no literal fallback is exempted.
  if(depth>32)return false
  const match=/^var\(\s*(--[\w-]+)\s*/i.exec(input.slice(index))
  if(!match||!reference(match[1]))return false
  index+=match[0].length
  if(input[index]===','){
   index++
   if(!sequence(true,depth+1))return false
  }
  if(input[index]!==')')return false
  index++
  return true
 }
 function sequence(nested,depth){
  spaces()
  if(!variable(depth))return false
  let slash=false
  for(;;){
   const separated=spaces()
   if(index===input.length||(nested&&input[index]===')'))return true
   if(input[index]==='/'){
    if(slash)return false
    slash=true;index++;spaces()
   }else if(!separated)return false
   if(!variable(depth))return false
  }
 }
 return sequence(false,0)&&index===input.length
}
const cssWithoutComments=source=>source.replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '))
const cssDeclarations=source=>[...source.matchAll(/(?:^|[;{])\s*([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)]
function addAlias(aliases,name,value){
 if(!name.startsWith('--'))return
 const values=aliases.get(name)??new Set()
 values.add(value);aliases.set(name,values)
}
function addCssAliases(aliases,source){
 for(const [,key,value] of cssDeclarations(cssWithoutComments(source)))addAlias(aliases,key,value)
}
function copyAliases(aliases){return new Map([...aliases].map(([key,values])=>[key,new Set(values)]))}
export function fontTokenContext(canonicalCss,styles=[]){
 const approved=new Set(cssDeclarations(cssWithoutComments(canonicalCss)).map(match=>match[1]).filter(key=>key.startsWith('--')))
 const aliases=new Map()
 for(const style of styles)addCssAliases(aliases,style)
 return {approved,aliases}
}
const defaultFontContext=fontTokenContext(fs.readFileSync(path.join(root,'src/design/tokens.css'),'utf8'))
function approvedFontShorthand(value,context,seen=new Set(),allowReset=true){
 return tokenFontShorthand(value,name=>{
  // A CSS variable that can be overridden outside tokens.css is not an
  // exemption. Check all visible definitions, recursively, and reject
  // unresolved/cyclic references rather than treating them as semantic.
  const alternatives=context.aliases.get(name)
  if(!alternatives)return context.approved.has(name)
  if(seen.has(name)||seen.size>=32)return false
  const next=new Set(seen);next.add(name)
  return [...alternatives].every(v=>approvedFontShorthand(v,context,next,false))
 },allowReset)
}
function reason(key,value,checkDimensions=false,fontContext=defaultFontContext){
 if(key==='font'&&!approvedFontShorthand(value,fontContext))return 'literal font shorthand (use token-only typography roles or CSS-wide inheritance/reset)'
 // Strip token identifiers but not their fallbacks: var(--x, 13px) must fail.
 const v=value.replace(/--[\w-]+/g,'TOKEN').replace(/\s*!important\s*$/i,'')
 if((visual.test(key)||key.startsWith('--'))&&(color.test(v)||namedColor.test(v)))return 'literal color'
 if((sizing.test(key)||checkDimensions&&dimensions.test(key)||key.startsWith('--'))&&(lengths.test(v)||numeric.test(v)))return 'literal visual metric'
 if(tracks.test(key)&&lengths.test(v))return 'literal fixed layout track'
 if((spacing.test(key)||key.startsWith('--')||/^font-size$|^line-height$|^letter-spacing$/.test(key))&&relativeMetric.test(v))return 'literal relative visual metric'
 if(key==='font-weight'&&/^(?:bold|bolder|lighter|normal)$/i.test(v.trim()))return 'literal font weight'
 if(key==='font-size'&&/^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|larger|smaller|math)$/i.test(v.trim()))return 'literal font size'
 if(/^(?:border|outline)(?:-[a-z-]+)?$/.test(key)&&/\b(?:thin|medium|thick)\b/i.test(v))return 'literal stroke width'
 if(key==='font-family' &&!/^(?:inherit|initial|unset|revert|revert-layer|var\(TOKEN\))$/i.test(v.trim()))return 'literal font family'
 return ''
}
const line=(src,pos)=>src.slice(0,pos).split('\n').length
export function checkCss(source,file,sharedFontContext=defaultFontContext){
 const out=[]
 const css=cssWithoutComments(source)
 const canonical=file==='src/design/tokens.css'
 const fontContext={approved:sharedFontContext.approved,aliases:copyAliases(sharedFontContext.aliases)}
 if(!canonical)addCssAliases(fontContext.aliases,css)
 for(const match of cssDeclarations(css)){
  const [,rawKey,v]=match
  const key=rawKey.startsWith('--')?rawKey:rawKey.toLowerCase()
  const why=canonical?(!key.startsWith('--')?'token source may only define custom properties':''):reason(key,v,true,fontContext)
  if(why)out.push(`${file}:${line(css,match.index+match[0].indexOf(rawKey))}: ${key}: ${why}; use design tokens`)
 }
 return out
}
export function checkTs(source,file,sharedFontContext=defaultFontContext){
 if(file==='src/design/render-tokens.ts')return []
 const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('.tsx')?ts.ScriptKind.TSX:file.endsWith('.jsx')?ts.ScriptKind.JSX:file.endsWith('.js')?ts.ScriptKind.JS:ts.ScriptKind.TS)
 const out=[],initializers=new Map()
 function collect(node){if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.initializer)initializers.set(node.name.text,node.initializer);ts.forEachChild(node,collect)}
 collect(ast)
 function inStyle(node){
  for(let p=node.parent;p;p=p.parent){
   if(ts.isJsxAttribute(p)&&p.name.getText(ast)==='style')return true
   if(ts.isPropertyAssignment(p)&&p.name.getText(ast)==='style')return true
   if(ts.isVariableDeclaration(p)&&/style$/i.test(p.name.getText(ast)))return true
   if(ts.isCallExpression(p)&&p.expression.getText(ast)==='Object.assign'&&p.arguments[0]?.getText(ast).endsWith('.style'))return true
   if(ts.isBinaryExpression(p)&&p.left.getText(ast).includes('.style.'))return true
   if(ts.isStatement(p))break
  }
  return false
 }
 // Resolve static shorthand and CSS text strings composed with JS concatenation and
 // template interpolation. Unknown fragments are not treated as approved
 // tokens; a runtime value read directly from renderer tokens is still a
 // normal non-literal expression, as with the other visual properties.
 function styleText(node,seen=new Set()){
  if(ts.isStringLiteralLike(node)||ts.isNumericLiteral(node))return node.text
  if(ts.isIdentifier(node)&&initializers.has(node.text)&&!seen.has(node.text)){
   const next=new Set(seen);next.add(node.text)
   return styleText(initializers.get(node.text),next)
  }
  if(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isSatisfiesExpression(node)||ts.isNonNullExpression(node))return styleText(node.expression,seen)
  if(ts.isTemplateExpression(node))return node.head.text+node.templateSpans.map(span=>(styleText(span.expression,new Set(seen))??' DYNAMIC ')+span.literal.text).join('')
  if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken){
   const left=styleText(node.left,new Set(seen)),right=styleText(node.right,new Set(seen))
   if(left!==undefined||right!==undefined)return (left??' DYNAMIC ')+(right??' DYNAMIC ')
  }
 }
 function styleTarget(node,seen=new Set()){
  if(ts.isPropertyAccessExpression(node))return node.name.text==='style'
  if(ts.isElementAccessExpression(node))return styleText(node.argumentExpression)==='style'
  if(ts.isIdentifier(node)&&initializers.has(node.text)&&!seen.has(node.text)){
   const next=new Set(seen);next.add(node.text)
   return styleTarget(initializers.get(node.text),next)
  }
  if(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isSatisfiesExpression(node)||ts.isNonNullExpression(node))return styleTarget(node.expression,seen)
  return false
 }
 function assignedStyleKey(node){
  if(!ts.isBinaryExpression(node)||node.operatorToken.kind!==ts.SyntaxKind.EqualsToken)return
  if(ts.isPropertyAccessExpression(node.left)&&styleTarget(node.left.expression))return node.left.name.text
  if(ts.isElementAccessExpression(node.left)&&styleTarget(node.left.expression))return styleText(node.left.argumentExpression)
 }
 function setStyleKey(node){
  if(!ts.isCallExpression(node)||(node.arguments.length!==2&&node.arguments.length!==3))return
  const callee=node.expression
  const name=ts.isPropertyAccessExpression(callee)?callee.name.text:ts.isElementAccessExpression(callee)?styleText(callee.argumentExpression):undefined
  if(name==='setProperty'&&styleTarget(callee.expression)){const key=styleText(node.arguments[0]);if(key!==undefined)return cssPropertyName(key)}
 }
 function propertyKey(node){
  if(!ts.isPropertyAssignment(node))return
  if(ts.isIdentifier(node.name)||ts.isStringLiteralLike(node.name))return node.name.text
  if(ts.isComputedPropertyName(node.name))return styleText(node.name.expression)
 }
 const fontContext={approved:sharedFontContext.approved,aliases:copyAliases(sharedFontContext.aliases)}
 function aliasValues(node,seen=new Set()){
  if(ts.isConditionalExpression(node))return [...aliasValues(node.whenTrue,new Set(seen)),...aliasValues(node.whenFalse,new Set(seen))]
  if(ts.isIdentifier(node)&&initializers.has(node.text)&&!seen.has(node.text)){
   const next=new Set(seen);next.add(node.text)
   return aliasValues(initializers.get(node.text),next)
  }
  if(ts.isParenthesizedExpression(node)||ts.isAsExpression(node)||ts.isSatisfiesExpression(node)||ts.isNonNullExpression(node))return aliasValues(node.expression,seen)
  return [styleText(node,seen)??' DYNAMIC ']
 }
 function collectInlineAliases(node){
  const property=propertyKey(node),assigned=assignedStyleKey(node),set=setStyleKey(node)
  for(const [key,value] of [[property,node.initializer],[assigned,node.right],[set,node.arguments?.[1]]]){
   if(key?.startsWith('--')&&value)for(const candidate of aliasValues(value))addAlias(fontContext.aliases,key,candidate)
  }
  // DOM cssText is a declaration block, not an ordinary CSS value. Collect
  // its static aliases as well as checking its own declarations, so a later
  // style.font assignment cannot use a literal introduced here.
  for(const [key,value] of [[property,node.initializer],[assigned,node.right]])
   if(key!==undefined&&normalize(key)==='css-text'&&value)
    for(const candidate of aliasValues(value))addCssAliases(fontContext.aliases,'x{'+candidate+'}')
  ts.forEachChild(node,collectInlineAliases)
 }
 collectInlineAliases(ast)
 function check(key,node,seen=new Set()){
  key=normalize(key)
  if(!visual.test(key)&&!tracks.test(key)&&!key.startsWith('--')&&key!=='css-text'&&!(dimensions.test(key)&&inStyle(node)))return
  if(ts.isIdentifier(node)&&initializers.has(node.text)&&!seen.has(node.text)){seen.add(node.text);check(key,initializers.get(node.text),seen);return}
  if(ts.isConditionalExpression(node)){check(key,node.whenTrue,new Set(seen));check(key,node.whenFalse,new Set(seen));return}
  if(ts.isParenthesizedExpression(node)||((key==='font'||key==='css-text')&&(ts.isAsExpression(node)||ts.isSatisfiesExpression(node)||ts.isNonNullExpression(node)))){check(key,node.expression,seen);return}
  let value
  if(key==='font'||key==='css-text'){value=styleText(node,seen);if(value===undefined)return}
  else if(ts.isStringLiteralLike(node)||ts.isNumericLiteral(node))value=node.text
  else if(ts.isTemplateExpression(node))value=node.head.text+node.templateSpans.map(s=>' DYNAMIC '+s.literal.text).join('')
  else return
  if(key==='css-text'){
   const sourceLine=ast.getLineAndCharacterOfPosition(node.getStart()).line+1
   for(const diagnostic of checkCss('x{'+value+'}',file,fontContext))out.push(file+':'+sourceLine+':'+diagnostic.slice(file.length+1).replace(/^\d+:/,''))
   return
  }
  const why=reason(key,value,inStyle(node),fontContext)
  if(why)out.push(`${file}:${ast.getLineAndCharacterOfPosition(node.getStart()).line+1}: ${key}: ${why}; use design tokens`)
 }
 function visit(node){
  if(ts.isPropertyAssignment(node)&&node.name&&(ts.isIdentifier(node.name)||ts.isStringLiteral(node.name)))check(node.name.text,node.initializer)
  if(ts.isPropertyAssignment(node)&&ts.isComputedPropertyName(node.name)&&propertyKey(node)==='font')check('font',node.initializer)
  if(ts.isShorthandPropertyAssignment(node))check(node.name.text,node.name)
  if(ts.isJsxAttribute(node)&&ts.isIdentifier(node.name)&&node.initializer){
   const expr=ts.isJsxExpression(node.initializer)?node.initializer.expression:node.initializer
   if(expr)check(node.name.text,expr)
  }
  const assigned=assignedStyleKey(node)
  if(assigned!==undefined)check(assigned,node.right)
  const set=setStyleKey(node)
  if(set!==undefined)check(set,node.arguments[1])
  ts.forEachChild(node,visit)
 }
 visit(ast)
 return out
}
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)])}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const sources=walk(path.join(root,'src')).filter(f=>/\.(css|[jt]sx?)$/.test(f)&&!/\.test\.[jt]sx?$/.test(f)).map(f=>({file:path.relative(root,f).split(path.sep).join('/'),source:fs.readFileSync(f,'utf8')}))
 const fontContext={approved:defaultFontContext.approved,aliases:new Map()}
 for(const {file,source} of sources)if(file.endsWith('.css')&&file!=='src/design/tokens.css')addCssAliases(fontContext.aliases,source)
 const diagnostics=sources.flatMap(({file,source})=>(file.endsWith('.css')?checkCss:checkTs)(source,file,fontContext))
 if(diagnostics.length){console.error(diagnostics.join('\n'));process.exitCode=1}else console.log('Design tokens: no hardcoded visual values')
}
