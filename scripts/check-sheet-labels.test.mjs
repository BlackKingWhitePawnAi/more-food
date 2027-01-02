import {test} from 'node:test'
import assert from 'node:assert/strict'
import {labelFor,validateSnapshot} from './check-sheet-labels.mjs'
const row={id:'settings.example.control',anchor:'legacy-id',kind:'Button',keys:['example.count'],result:'Описание'}
const en=new Map([['example.count',['{count} item','{count} items']]])
const ru=new Map([['example.count',['{count} элемент','{count} элемента']]])
const snap={controls:[{...row,label:'{count} элемент / {count} элемента'}]}
test('exact legacy mapping and templates permitted',()=>assert.equal(validateSnapshot([row],snap,en,ru),1))
test('missing key, mismatched labels and placeholders fail',()=>{
 assert.throws(()=>validateSnapshot([row],snap,new Map(),ru),/Missing EN\/RU/)
 assert.throws(()=>validateSnapshot([row],{controls:[{...snap.controls[0],label:'элемент'}]},en,ru),/mismatch/)
 assert.throws(()=>validateSnapshot([row],{controls:[{...snap.controls[0],label:'{n} элемент / {count} элемента'}]},en,ru),/mismatch/)
})
test('new controls require reviewed snapshot entries',()=>assert.throws(()=>validateSnapshot([row],{controls:[]},en,ru),/Missing snapshot ID/))
test('changed legacy binding fails',()=>assert.throws(()=>validateSnapshot([row],{controls:[{...snap.controls[0],anchor:'new-id'}]},en,ru),/binding/))
test('nonlocalized descriptions are explicitly not a DOM label',()=>{
 const dynamic={...row,keys:[]}
 assert.equal(labelFor(dynamic,ru),'[Описание] Описание')
 assert.equal(validateSnapshot([dynamic],{controls:[{...dynamic,label:'[Описание] Старое описание'}]},en,ru),1)
})
test('new no-key descriptions must match the reviewed registry',()=>{
 const dynamic={...row,keys:[]}
 assert.throws(()=>validateSnapshot([dynamic],{controls:[],repositoryAdditions:[{...dynamic,label:'[Описание] неверно'}]},en,ru),/mismatch/)
})
