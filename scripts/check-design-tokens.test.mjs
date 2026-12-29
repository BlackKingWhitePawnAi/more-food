import {test} from 'node:test'
import {mkdirSync,mkdtempSync,copyFileSync,writeFileSync,rmSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {checkCss,checkTs,fontTokenContext} from './check-design-tokens.mjs'
test('CSS visual values and undeclared local tokens must use the canonical scale',()=>{
 const bad=checkCss('.card{padding:13px;color:#abc;font-size:1.4rem;--private-gap:9px;box-shadow:0 2px 4px black;border-radius:7px;margin:var(--fallback, 8px);height:123px;background:rebeccapurple}','src/card.css')
 assert.equal(bad.length,9);assert.ok(bad.every(x=>x.startsWith('src/card.css:1:')))
 assert.deepEqual(checkCss('.card{padding:var(--space-3);color:var(--on-surface);font-size:var(--type-body-size);margin:0;border-radius:var(--radius-card);box-shadow:none}','src/card.css'),[])
 assert.deepEqual(checkCss(':root{--space-2:8px;--surface:#fff}','src/design/tokens.css'),[])
 assert.equal(checkCss(':root{padding:8px}','src/design/tokens.css').length,1)
})
test('JSX, style objects, aliases, conditions and DOM assignment are checked',()=>{
 const bad=checkTs("const gap=13; const o={gap,fontSize:'12px'}; const view=<div style={{color:'#abc',margin:cond?8:0,width:125}}/>; element.style.padding='5px'; Object.assign(element.style,{boxShadow:'0 2px 4px black'})",'src/card.tsx')
 assert.equal(bad.length,7);assert.ok(bad.every(x=>x.startsWith('src/card.tsx:1:')))
 assert.deepEqual(checkTs("const o={gap:'var(--space-2)',color:chartColors.light.primary}; const v=<div style={{padding:'var(--space-1)',height:measuredHeight}}/>; element.style.margin='0'",'src/card.tsx'),[])
})

test('relative gaps, nonsemantic font keywords, modern color functions and DOM cssText cannot bypass guard',()=>{
 const css='.card{font-weight:bold;font-size:small;padding:3vw;gap:calc(2vmin + 1%);color:color(display-p3 1 0 0);outline:thick solid;--custom:3vw}'
 assert.equal(checkCss(css,'src/Example.css').length,7)
 const jsx="const view=<div style={{fontWeight:'bold',fontSize:'small',padding:'3vw',gap:'calc(2vmin + 1%)',color:'color(display-p3 1 0 0)',outline:'thick solid'}}/>; x.style.cssText='padding:13px;color:#abc'"
 assert.equal(checkTs(jsx,'src/Example.jsx').length,8)
 assert.deepEqual(checkCss('.reticle{inset:var(--scanner-reticle-inset);width:100%;height:auto;color:currentColor}','src/Example.css'),[])
})

test('important, modern units, all color properties and font fallback lists are checked',()=>{
 const css='.card{font-weight:900!important;line-height:1.1 !important;accent-color:#f00;caret-color:red;text-decoration-color:#abc;font-family:var(--font-family-system), Arial;padding:2vi;margin:2mm}'
 assert.equal(checkCss(css,'src/Example.css').length,8)
 const js="const x=<div style={{fontWeight:'900!important',lineHeight:'1.1 !important',accentColor:'#f00',caretColor:'red',textDecorationColor:'#abc',fontFamily:'var(--font-family-system), Arial',padding:'2vi',margin:'2mm'}}/>"
 assert.equal(checkTs(js,'src/Example.tsx').length,8)
})

test('fixed flex and grid tracks use named layout dimensions; fractions remain responsive',()=>{
 assert.equal(checkCss('.x{flex:0 0 48px;grid-template-columns:minmax(136px,1fr) 1fr;PADDING:13px;COLOR:red;font:menu}','src/Example.css').length,5)
 assert.deepEqual(checkCss('.x{flex:1 1 var(--layout-action-basis);grid-template-columns:repeat(2,minmax(0,1fr))}','src/Example.css'),[])
})

const fontComposition='var(--weight-heading) var(--type-body-size)/var(--leading-body) var(--font-family-system)'
const canonicalCss=readFileSync(fileURLToPath(new URL('../src/design/tokens.css',import.meta.url)),'utf8')
const testCanonicalCss=canonicalCss+'\n:root{--font-body:'+fontComposition+';--font-fallback:'+fontComposition+'}'
const approvedFixture=fontTokenContext(testCanonicalCss)
const literalFonts=[
 '700 96%/1.4 Arial',
 'var(--type-body-size) Arial',
 '700 var(--type-body-size)/var(--leading-body) var(--font-family-system)',
 'bold var(--type-body-size)/var(--leading-body) var(--font-family-system)',
 'var(--weight-heading) 96%/var(--leading-body) var(--font-family-system)',
 'var(--weight-heading) var(--type-body-size)/1.4 var(--font-family-system)',
 'var(--weight-heading) var(--type-body-size)/120% var(--font-family-system)',
 'var(--weight-heading) var(--type-body-size)/var(--leading-body) "Arial"',
 fontComposition+', sans-serif',
 'var(--font-body, Arial)',
 'var(--font-body, var(--type-body-size) Arial)',
 'var(--font-body, var(--type-body-size)/1.4 var(--font-family-system))',
 'var(--font-body, var(--font-fallback, Arial))',
 'var(--type-body-size) TOKEN',
 'normal var(--type-body-size) var(--font-family-system)',
 'menu'
]
test('font shorthand rejects mixed literal weight, relative size, leading, family and fallbacks',()=>{
 for(const value of literalFonts){
  const diagnostics=checkCss('.card{\n FONT: '+value+' !important;\n}','src/Font.css',approvedFixture)
  assert.equal(diagnostics.length,1,value)
  assert.match(diagnostics[0],/^src\/Font\.css:2: font: literal font shorthand/,value)
 }
})

test('font shorthand accepts inheritance/reset, a semantic reference and token-only compositions',()=>{
 for(const value of [
  'inherit','INHERIT!important','initial','unset','revert','revert-layer',
  'var(--font-body)',fontComposition,
  'var(--weight-heading) /* size */ var(--type-body-size) / var(--leading-body) var(--font-family-system)',
  'var(--font-body, var(--font-fallback))',
  'var(--font-body, '+fontComposition+')'
 ]) assert.deepEqual(checkCss('.card{font:'+value+'}','src/Font.css',approvedFixture),[],value)
})

test('font shorthand uses the same contract for JSX, literal aliases, templates, CSS text and DOM style',()=>{
 const bad=JSON.stringify(literalFonts[0]),mixed=JSON.stringify(literalFonts[1])
 const sources=[
  'const view=<div style={{font:'+bad+'}}/>',
  'const font='+mixed+' as const;const view=<div style={{font}}/>',
  'const view=<div style={{font:cond?'+bad+':"inherit"}}/>',
  'const view=<div style={{font:(cond?'+bad+':"inherit") as string}}/>',
  'const font=(cond?'+mixed+':"inherit") as string;const view=<div style={{font}}/>',
  'const view=<div style={{["font"]:'+mixed+'}}/>',
  'element.style.font='+bad,
  'element.style["font"]='+mixed,
  'element.style.setProperty("font",'+bad+')',
  'element.style.setProperty("font",'+bad+',"important")',
  'element.style.setProperty("FONT",'+bad+',"important")',
  'const prop="FoNt";element.style.setProperty(prop,'+bad+')',
  'element.style.cssText="--font-family-system:Arial";element.style.font='+JSON.stringify(fontComposition),
  'const style=element.style;style["cssText"]="--font-family-system:Arial";style.font='+JSON.stringify(fontComposition),
  'element.style["cssText"]='+JSON.stringify('font:'+literalFonts[0]),
  'const prop="font";element.style[prop]='+bad,
  'const style=element.style;style.font='+bad,
  'const style=element.style;style.setProperty("font",'+bad+',"important")',
  'const style=element["style"],prop="font";style["setProperty"](prop,'+bad+',"important")',
  'const style=element.style;style["cssText"]='+JSON.stringify('font:'+literalFonts[0]),
  'const prop="font";const view=<div style={{[prop]:'+bad+'}}/>',
  'const view=<div style={{"--x":"700 medium/1.4 Arial",font:"var(--x)"}}/>',
  'element.style.setProperty("--FontAlias","var(--font-body)");element.style.font="var(--fontalias)"',
  'const view=<div style={{"--x":condition?"var(--font-body)":"700 medium/1.4 Arial",font:"var(--x)"}}/>',
  'element.style.setProperty("--x","700 medium/1.4 Arial");element.style.font="var(--x)"',
  'const style=element.style;style.setProperty("--x","700 medium/1.4 Arial","important");style.font="var(--x)"',

  'Object.assign(element.style,{font:'+mixed+'})',
  'element.style.cssText='+JSON.stringify('font:'+literalFonts[0]),
  'element.style.cssText="font: "+'+bad,
  'const f='+mixed+';element.style.cssText=`font: ${f}`',
  'const family="Arial";const view=<div style={{font:"var(--type-body-size) "+family}}/>',
  'const family="Arial";const view=<div style={{font:`var(--type-body-size) ${family}`}}/>',
  'const view=<div style={{font:`${unknownSize} Arial`}}/>',
 ]
 for(const source of sources){
  const diagnostics=checkTs(source,'src/Font.tsx',approvedFixture)
  assert.equal(diagnostics.length,1,source)
  assert.match(diagnostics[0],/^src\/Font\.tsx:1: font: literal font shorthand/,source)
 }
 const good=[
  'const view=<div style={{font:"inherit"}}/>',
  'const view=<div style={{font:'+JSON.stringify(fontComposition)+'}}/>',
  'const font="var(--font-body)" as const;const view=<div style={{font}}/>',
  'const size="var(--type-body-size)",family="var(--font-family-system)";const view=<div style={{font:size+" "+family}}/>',
  'const size="var(--type-body-size)",family="var(--font-family-system)";const view=<div style={{font:`${size} ${family}`}}/>',
  'element.style.setProperty("font",'+JSON.stringify(fontComposition)+')',
  'const style=element.style;style.setProperty("font",'+JSON.stringify(fontComposition)+',"important")',
  'element.style.setProperty("FONT",'+JSON.stringify(fontComposition)+',"important")',
  'element.style.setProperty("FoNt","inherit")',
  'element.style.cssText="--FontAlias:var(--font-body)";element.style.font="var(--FontAlias)"',
  'element.style.setProperty("--FontAlias","var(--font-body)");element.style.font="var(--FontAlias)"',
  'const prop="font";element.style[prop]="inherit"',
  'const view=<div style={{"--x":'+JSON.stringify(fontComposition)+',font:"var(--x)"}}/>',
  'const view=<div style={{"--x":condition?"var(--font-body)":"var(--font-fallback)",font:"var(--x)"}}/>',
  'element.style.setProperty("--x",'+JSON.stringify(fontComposition)+');element.style.font="var(--x)"',

  'element.style.cssText='+JSON.stringify('font:'+fontComposition),
  'const f='+JSON.stringify(fontComposition)+';element.style.cssText="font: "+f',
  'const layer={font:kind==="place"?mapFonts.place:mapFonts.other}'
 ]
 for(const source of good)assert.deepEqual(checkTs(source,'src/Font.tsx',approvedFixture),[],source)
})

test('real design-token CLI rejects shorthand in CSS and TSX, with nonzero exit and file:line diagnostics',()=>{
 // Isolated throwaway project below the repository so the script can load
 // its locked TypeScript dependency naturally, including on Windows.
 const workspace=mkdtempSync(fileURLToPath(new URL('../.design-check-',import.meta.url)))
 try{
  const scripts=join(workspace,'scripts'),src=join(workspace,'src')
  mkdirSync(scripts);mkdirSync(src);mkdirSync(join(src,'design'))
  writeFileSync(join(src,'design','tokens.css'),testCanonicalCss)
  const entry=join(scripts,'check-design-tokens.mjs')
  copyFileSync(fileURLToPath(new URL('./check-design-tokens.mjs',import.meta.url)),entry)
  const css=join(src,'sample.css'),jsx=join(src,'View.tsx')
  writeFileSync(css,'.card{\nfont: 700 96%/1.4 Arial;\n}')
  writeFileSync(join(src,'aliases.css'),'.local{--x:700 medium/1.4 Arial}')
  writeFileSync(join(src,'consumer.css'),'.card{font:var(--x)}')
  writeFileSync(jsx,'const view=<div style={{font:"var(--type-body-size) Arial"}}/>')
  const fail=spawnSync(process.execPath,[entry],{cwd:workspace,encoding:'utf8'})
  assert.equal(fail.status,1,fail.stderr)
  assert.match(fail.stderr,/src\/sample\.css:2: font: literal font shorthand/)
  assert.match(fail.stderr,/src\/View\.tsx:1: font: literal font shorthand/)
  assert.match(fail.stderr,/src\/consumer\.css:1: font: literal font shorthand/)
  writeFileSync(css,'.card{font:'+fontComposition+'}')
  writeFileSync(join(src,'aliases.css'),'.local{--x:var(--font-body)}')
  writeFileSync(jsx,'const view=<div style={{font:"inherit"}}/>')
  const pass=spawnSync(process.execPath,[entry],{cwd:workspace,encoding:'utf8'})
  assert.equal(pass.status,0,pass.stderr)
  assert.match(pass.stdout,/Design tokens: no hardcoded visual values/)
 }finally{rmSync(workspace,{recursive:true,force:true})}
})

test('font shorthand resolves local CSS aliases to central roles and rejects literals, cycles and unknown references',()=>{
 for(const source of [
  '.x{--x:700 medium/1.4 Arial;font:var(--x)}',
  '.x{--x:var(--y);--y:700 medium/1.4 Arial;font:var(--x)}',
  '.x{--x:var(--y);--y:var(--x);font:var(--x)}',
  '.x{font:var(--unknown-font)}',
  '.x{--FontAlias:var(--font-body);font:var(--fontalias)}',
  '.x{--font-family-system:Arial;font:'+fontComposition+'}'
 ]){
  const diagnostics=checkCss(source,'src/Font.css',approvedFixture)
  assert.ok(diagnostics.some(d=>d.includes('font: literal font shorthand')),source)
 }
 for(const source of [
  '.x{--x:var(--font-body);font:var(--x)}',
  '.x{--FontAlias:var(--font-body);FONT:var(--FontAlias)}',
  '.x{--x:var(--y);--y:'+fontComposition+';font:var(--x)}',
  '.x{--font-family-system:var(--font-fallback);font:'+fontComposition+'}'
 ])assert.deepEqual(checkCss(source,'src/Font.css',approvedFixture),[],source)
 const foreign=fontTokenContext(testCanonicalCss,['.source{--x:700 medium/1.4 Arial}'])
 assert.equal(checkCss('.card{font:var(--x)}','src/Consumer.css',foreign).length,1)
 const shared=fontTokenContext(testCanonicalCss,['.source{--x:var(--font-body)}'])
 assert.deepEqual(checkCss('.card{font:var(--x)}','src/Consumer.css',shared),[])
 assert.deepEqual(checkTs('const view=<div style={{font:"var(--x)"}}/>','src/Consumer.tsx',shared),[])
})

test('CSSOM property names are case-insensitive while custom property names preserve case',()=>{
 assert.equal(checkTs("element.style.setProperty('FONT-SIZE','12px')",'src/Style.js').length,1)
 assert.equal(checkTs("element.style.setProperty('fontSize','12px')",'src/Style.js').length,1)
 assert.deepEqual(checkTs("element.style.setProperty('--CaseAlias','var(--font-body)');element.style.setProperty('FONT','var(--CaseAlias)')",'src/Style.js',approvedFixture),[])
})
test('multiline CSS text reports the actual JS expression source line',()=>{
 const source='// owner\nconst style=element.style;\nstyle["cssText"]="color:currentColor;\\nfont:700 96%/1.4 Arial"'
 const diagnostics=checkTs(source,'src/Style.js',approvedFixture)
 assert.equal(diagnostics.length,1)
 assert.match(diagnostics[0],/^src\/Style\.js:3: font: literal font shorthand/)
})
