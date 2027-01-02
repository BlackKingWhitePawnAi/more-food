import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scanCopy} from './audit-ui-copy.mjs'
test('inventory records visible JSX surfaces, static semantic references and dynamic descriptors per file, not test ids',()=>{
 const result=scanCopy('x.tsx',`const labels={date:'common.date'}; const x=<Field testId="form.date" label={t(labels.date)} placeholder={t('form.placeholder')} aria-label={t('common.date')}><small>{messageWith('form.error',{reason})}</small></Field>; t(\`common.unit.\${unit}\`); notify(message(key)); renderMessage(t,notice);`,new Set(['common.date','form.placeholder','form.error','common.unit.g']))
 assert.deepEqual(result.refs,{'common.date':2,'form.error':1,'form.placeholder':1})
 assert.deepEqual(result.dynamic,{'message: key':1,'renderMessage: notice':1,'t: `common.unit.${unit}`':1,'t: labels.date':1})
 assert.deepEqual(result.attributes,{'aria-label':1,label:1,placeholder:1})
 assert.equal(result.jsxExpressions,1)
 assert.deepEqual(result.templateFamilies,{'common.unit.':1})
})
