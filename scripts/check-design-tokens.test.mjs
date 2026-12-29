import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkCss,checkTs} from './check-design-tokens.mjs'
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
