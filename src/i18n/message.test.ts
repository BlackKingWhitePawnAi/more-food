import {expect,it} from 'vitest'
import {createTranslator} from './translate'
import {localizedValue,message,messageWith,messageIdentity,renderMessage} from './message'
import {formatNumber} from './translate'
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

it('composes nested validation or fixed source values and relocalizes without changing identity',()=>{
 const ru=createTranslator('ru'),en=createTranslator('en')
 const inner=message('recipeIntegration.validation.chooseIngredient')
 const first=messageWith('recipe.form.failed',{message:messageWith('recipe.form.position',{count:1,message:inner})})
 expect(renderMessage(ru,first)).toBe(ru('recipe.form.failed',{message:ru('recipe.form.position',{count:1,message:ru('recipeIntegration.validation.chooseIngredient')})}))
 expect(renderMessage(en,first)).toBe(en('recipe.form.failed',{message:en('recipe.form.position',{count:1,message:en('recipeIntegration.validation.chooseIngredient')})}))
 expect(messageIdentity(first)).toBe(messageIdentity(messageWith('recipe.form.failed',{message:messageWith('recipe.form.position',{message:inner,count:1})})))
 expect(messageIdentity(first)).not.toBe(messageIdentity(messageWith('recipe.form.failed',{message:messageWith('recipe.form.position',{count:2,message:inner})})))
 const original='Пользовательский текст'
 const amount=localizedValue((_t,locale)=>formatNumber(locale,1.5)+' '+original)
 const value=messageWith('language.resolved',{language:amount})
 expect(renderMessage(en,value)).toBe('Current language: 1.5 '+original)
 expect(renderMessage(ru,value)).toBe('Текущий язык: 1,5 '+original)
 expect(messageIdentity(value)).toBe(messageIdentity(messageWith('language.resolved',{language:localizedValue((_t,locale)=>formatNumber(locale,1.5)+' '+original)})))
 expect(messageIdentity(value)).not.toBe(messageIdentity(messageWith('language.resolved',{language:original})))
 const compileOnly=()=>{
  // @ts-expect-error nested count remains numeric
  messageWith('recipe.form.position',{count:inner,message:original})
 }
 expect(compileOnly).toBeTypeOf('function')
})
