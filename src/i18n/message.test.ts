import {expect,it} from 'vitest'
import {createTranslator} from './translate'
import {message,renderMessage} from './message'
it('keeps the same typed message and original parameter across language changes',()=>{
 const descriptor=message('language.resolved',{language:'User provided'})
 expect(renderMessage(createTranslator('en'),descriptor)).toBe('Current language: User provided')
 expect(renderMessage(createTranslator('ru'),descriptor)).toBe('Текущий язык: User provided')
 expect(renderMessage(createTranslator('en'),'Original text')).toBe('Original text')
 const compileOnly=()=>{
  // @ts-expect-error required parameter
  message('language.resolved')
 }
 expect(compileOnly).toBeTypeOf('function')
})
