import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scanSource} from './check-i18n.mjs'
test('tracks new user strings but not typed keys, identifiers, brand or test IDs',()=>{
 const result=scanSource('x.tsx',`export const title='technical.id'; type Key='служебный литерал'; const x=<><p>New visible text</p><button data-testid="test" aria-label="Open" title="Подсказка">More Food</button></>; notify('English alert'); const message='Ошибка';`)
 assert.deepEqual(result.map(x=>x.value),['New visible text','Open','Подсказка','English alert','Ошибка'])
 assert.equal(new Set(result.map(x=>x.fingerprint)).size,5)
})
test('fingerprints survive line/whitespace changes and detect actual translated string changes',()=>{
 const a=scanSource('x.tsx','const x=<p>Проверка</p>')[0]
 const b=scanSource('x.tsx','\n\nconst x=<p>  Проверка  </p>')[0]
 const c=scanSource('x.tsx','const x=<p>Другая проверка</p>')[0]
 assert.equal(a.fingerprint,b.fingerprint);assert.notEqual(a.fingerprint,c.fingerprint)
})
test('semantic notification tones are not hardcodes, but user-facing first arguments still are',()=>{
 const result=scanSource('x.tsx',`notify('Visible', 'info'); notify(message('a.key'), 'success'); notify('Another', 'error')`)
 assert.deepEqual(result.map(x=>x.value),['Visible','Another'])
})
test('technical audit is exact, reasoned and rejects stale/duplicate counts',async()=>{
 const {subtractTechnical}=await import('./check-i18n.mjs')
 const fingerprint='a'.repeat(24),actual={version:1,files:{'src/data.ts':{counts:{[fingerprint]:2},total:2}}}
 const entry={path:'src/data.ts',fingerprint,count:2,reason:'Audited canonical technical data, not displayed UI.'}
 assert.deepEqual(subtractTechnical(actual,{version:1,entries:[entry]}),{version:1,files:{}})
 assert.throws(()=>subtractTechnical(actual,{version:1,entries:[{...entry,count:1}]}),/Stale/)
 assert.throws(()=>subtractTechnical(actual,{version:1,entries:[entry,entry]}),/Duplicate/)
 assert.throws(()=>subtractTechnical(actual,{version:1,entries:[{...entry,reason:'x'}]}),/Invalid/)
})

test('rejects direct captured translations in queued notices, questions and async actions but allows live rendering',()=>{
 const result=scanSource('x.tsx',`notify(t('a.key'),'error'); notifyError(renderMessage(t,reason),error); a.fail(t('b.key')); a.run(save,t('c.key')); ask(flag?{title:t('d.key'),message:message('e.key') }:{title:message('f.key'),confirmLabel:t('g.key')}); notify(message('h.key')); ask({title:messageWith('i.key',{value:message('j.key')})}); const x=<p>{t('k.key')}</p>`)
 assert.deepEqual(result.map(x=>x.kind),['captured-translation:notify','captured-translation:notifyError','captured-translation:fail','captured-translation:run','captured-translation:ask.title','captured-translation:ask.confirmLabel'])
})
