// Fail the PR when visual literals escape the centralized token sources.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const visual=/^(?:font(?:-size|-weight|-family)?|line-height|letter-spacing|(?:padding|margin|gap|inset)(?:-[a-z-]+)?|(?:row|column)-gap|border(?:-[a-z]+)*(?:-radius|-color|-width)?|outline(?:-color|-width|-offset)?|box-shadow|text-shadow|color|background(?:-color|-image)?|fill|stroke|stroke-width|(?:min-)?(?:block|inline)-size)$/
const sizing=/^(?:font(?:-size|-weight|-family)?|line-height|letter-spacing|(?:padding|margin|gap|inset)(?:-[a-z-]+)?|(?:row|column)-gap|border(?:-[a-z]+)*(?:-radius|-width)?|outline(?:-width|-offset)?|box-shadow|text-shadow|stroke-width)$/
const color=/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(/i
const namedColor=/\b(?:white|black|red|green|blue|yellow|gray|grey|purple|orange|pink|brown|cyan|magenta)\b/i
const lengths=/(?:^|[^\w.-])(?:-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+))(?:px|rem|em|pt|ch|lh)\b/i
const numeric=/^\s*-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)\s*$/
const normalize=k=>k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())
function reason(key,value){
 // Strip token identifiers but not their fallbacks: var(--x, 13px) must fail.
 const v=value.replace(/--[\w-]+/g,'TOKEN')
 if((visual.test(key)||key.startsWith('--'))&&(color.test(v)||namedColor.test(v)))return 'literal color'
 if((sizing.test(key)||key.startsWith('--'))&&(lengths.test(v)||numeric.test(v)))return 'literal visual metric'
 if(key==='font-family'&&!/^(?:inherit|initial|unset|revert|TOKEN|var\()/i.test(v.trim()))return 'literal font family'
 return ''
}
const line=(src,pos)=>src.slice(0,pos).split('\n').length
export function checkCss(source,file){
 const out=[]
 const css=source.replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '))
 const canonical=file==='src/design/tokens.css'
 for(const match of css.matchAll(/(?:^|[;{])\s*([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)){
  const [,key,v]=match
  const why=canonical?(!key.startsWith('--')?'token source may only define custom properties':''):reason(key,v)
  if(why)out.push(`${file}:${line(css,match.index+match[0].indexOf(key))}: ${key}: ${why}; use design tokens`)
 }
 return out
}
export function checkTs(source,file){
 if(file==='src/design/render-tokens.ts')return []
 const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS)
 const out=[],initializers=new Map()
 function collect(node){if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.initializer)initializers.set(node.name.text,node.initializer);ts.forEachChild(node,collect)}
 collect(ast)
 function check(key,node,seen=new Set()){
  key=normalize(key)
  if(!visual.test(key)&&!key.startsWith('--'))return
  if(ts.isIdentifier(node)&&initializers.has(node.text)&&!seen.has(node.text)){seen.add(node.text);check(key,initializers.get(node.text),seen);return}
  if(ts.isConditionalExpression(node)){check(key,node.whenTrue,new Set(seen));check(key,node.whenFalse,new Set(seen));return}
  if(ts.isParenthesizedExpression(node)){check(key,node.expression,seen);return}
  let value
  if(ts.isStringLiteralLike(node)||ts.isNumericLiteral(node))value=node.text
  else if(ts.isTemplateExpression(node))value=node.head.text+node.templateSpans.map(s=>' DYNAMIC '+s.literal.text).join('')
  else return
  const why=reason(key,value)
  if(why)out.push(`${file}:${ast.getLineAndCharacterOfPosition(node.getStart()).line+1}: ${key}: ${why}; use design tokens`)
 }
 function visit(node){
  if(ts.isPropertyAssignment(node)&&node.name&&(ts.isIdentifier(node.name)||ts.isStringLiteral(node.name)))check(node.name.text,node.initializer)
  if(ts.isShorthandPropertyAssignment(node))check(node.name.text,node.name)
  if(ts.isJsxAttribute(node)&&ts.isIdentifier(node.name)&&node.initializer){
   const expr=ts.isJsxExpression(node.initializer)?node.initializer.expression:node.initializer
   if(expr)check(node.name.text,expr)
  }
  if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.EqualsToken&&ts.isPropertyAccessExpression(node.left)&&node.left.expression.getText(ast).endsWith('.style'))check(node.left.name.text,node.right)
  if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==='setProperty'&&node.expression.expression.getText(ast).endsWith('.style')&&node.arguments.length===2&&ts.isStringLiteral(node.arguments[0]))check(node.arguments[0].text,node.arguments[1])
  ts.forEachChild(node,visit)
 }
 visit(ast)
 return out
}
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)])}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const diagnostics=walk(path.join(root,'src')).filter(f=>/\.(css|tsx?)$/.test(f)&&!/\.test\.[jt]sx?$/.test(f)).flatMap(f=>{
  const relative=path.relative(root,f).split(path.sep).join('/')
  return (f.endsWith('.css')?checkCss:checkTs)(fs.readFileSync(f,'utf8'),relative)
 })
 if(diagnostics.length){console.error(diagnostics.join('\n'));process.exitCode=1}else console.log('Design tokens: no hardcoded visual values')
}
