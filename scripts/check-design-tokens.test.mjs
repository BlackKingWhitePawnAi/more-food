import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkCss,checkTs} from './check-design-tokens.mjs'
test('CSS visual values and undeclared local tokens must use the canonical scale',()=>{
 const bad=checkCss('.card{padding:13px;color:#abc;font-size:1.4rem;--private-gap:9px;box-shadow:0 2px 4px black;border-radius:7px;margin:var(--fallback, 8px)}','src/card.css')
 assert.equal(bad.length,7);assert.ok(bad.every(x=>x.startsWith('src/card.css:1:')))
 assert.deepEqual(checkCss('.card{padding:var(--space-3);color:var(--on-surface);font-size:var(--type-body-size);margin:0;border-radius:var(--radius-card);box-shadow:none}','src/card.css'),[])
 assert.deepEqual(checkCss(':root{--space-2:8px;--surface:#fff}','src/design/tokens.css'),[])
 assert.equal(checkCss(':root{padding:8px}','src/design/tokens.css').length,1)
})
test('JSX, style objects, aliases, conditions and DOM assignment are checked',()=>{
 const bad=checkTs("const gap=13; const o={gap,fontSize:'12px'}; const view=<div style={{color:'#abc',margin:cond?8:0}}/>; element.style.padding='5px'; Object.assign(element.style,{boxShadow:'0 2px 4px black'})",'src/card.tsx')
 assert.equal(bad.length,6);assert.ok(bad.every(x=>x.startsWith('src/card.tsx:1:')))
 assert.deepEqual(checkTs("const o={gap:'var(--space-2)',color:chartColors.light.primary}; const v=<div style={{padding:'var(--space-1)',height:measuredHeight}}/>; element.style.margin='0'",'src/card.tsx'),[])
})
