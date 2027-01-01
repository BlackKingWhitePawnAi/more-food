import assert from 'node:assert/strict'
import {test} from 'node:test'
import {dictionaryKeys,parseRegistry,scanBindings,validateRegistry} from './check-ux-registry.mjs'

const header='| ID | Test ID | Тип | Привязка | i18n keys | Действие / результат | Область |\n| --- | --- | --- | --- | --- | --- | --- |\n'
const line='| meal.editor.save | meal.editor.save | Button | src/Form.tsx | form.save | Save | One control |'
const rows=()=>parseRegistry(header+line)
const dictionary=new Set(['form.save','unused.key'])
const files=(source='<Button data-testid="meal.editor.save">{t(\'form.save\')}</Button>')=>new Map([['src/Form.tsx',source]])
const verify=(r=rows(),f=files(),en=dictionary,ru=dictionary)=>validateRegistry(r,f,en,ru)
test('reads actual code bindings and referenced keys, not query strings or comments',()=>{
 const binding=scanBindings('src/Form.tsx',`// data-testid="fake"
 const query='[data-testid="fake"]'
 const el=<Button data-testid={condition?'legacy':'meal.editor.save'}>{t('form.save')}</Button>
 const options=[{testId:'option.id.select',label:t('form.save')}]`).bindings
 assert.deepEqual([...binding],[['legacy',1],['meal.editor.save',1],['option.id.select',1]])
 assert.deepEqual(verify(),{controls:1,bindings:1})
})
test('rejects duplicate registry IDs, duplicate anchor and unexpected declaration site',()=>{
 const base=rows()[0]
 assert.throws(()=>verify([base,base]),/Duplicate semantic ID/)
 assert.throws(()=>verify([base,{...base,id:'meal.editor.other'}]),/Duplicate registry test ID/)
 assert.throws(()=>verify(rows(),files('<><Button data-testid="meal.editor.save">{t(\'form.save\')}</Button><Button data-testid="meal.editor.save"/></>')),/colliding source binding/)
 assert.throws(()=>verify(rows(),new Map([...files(),['src/Other.tsx','<Button testId="meal.editor.save"/>']])),/colliding source binding/)
})
test('rejects missing and moved anchors; allows exact documented legacy responsive variants',()=>{
 assert.throws(()=>verify(rows(),files('<Button>{t(\'form.save\')}</Button>')),/Missing, moved/)
 const legacy=parseRegistry(header+'| header.settings.open | tour-settings | Button | src/Form.tsx ×2 | form.save | Open | responsive legacy ID |')
 const source='<><button data-testid="tour-settings">{t(\'form.save\')}</button><IconButton data-testid="tour-settings"/></>'
 assert.deepEqual(verify(legacy,files(source)),{controls:1,bindings:2})
 assert.throws(()=>verify(legacy,files(source.replace('<IconButton data-testid="tour-settings"/>',''))),/Missing, moved/)
 assert.throws(()=>parseRegistry(header+line.replace('src/Form.tsx','src/Form.tsx ×2')),/legacy exception/)
 assert.throws(()=>parseRegistry(header+line.replace('One control','')),/Invalid registry row/)
})
test('checks EN and RU plus actual source references, blocks unregistered dotted IDs',()=>{
 assert.throws(()=>verify(rows(),files(),dictionary,new Set()),/Unknown EN\/RU key/)
 assert.throws(()=>verify(rows(),files('<Button data-testid="meal.editor.save">{t(\'unused.key\')}</Button>')),/Key not referenced/)
 assert.throws(()=>verify(rows(),files('<><Button data-testid="meal.editor.save">{t(\'form.save\')}</Button><Button testId="meal.editor.unregistered"/></>')),/Unregistered semantic test ID/)
})
test('resolves actual imported object spreads; unused fragments do not count as dictionary',()=>{
 const input=new Map([
  ['src/i18n/en.ts',"import {fragment} from './messages/one'\nexport const en={...fragment,'common.title':'Title'} as const"],
  ['src/i18n/messages/one.ts',"export const fragment={'common.save':'Save'} as const"],
  ['src/i18n/messages/unused.ts',"export const unused={'unused.key':'Unused'}"],
 ])
 assert.deepEqual([...dictionaryKeys('src/i18n/en.ts',path=>input.get(path))],['common.save','common.title'])
})
