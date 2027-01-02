import { expect, type Page, type Locator } from '@playwright/test'

/** Real fullscreen wizard entry points; no test-only bypass of review/save. */
export function importWizard(page:Page):Locator{return page.getByTestId('recipe-import-wizard')}
export function importShell(page:Page):Locator{return page.getByRole('dialog').filter({has:importWizard(page)})}
export async function openTextImport(page:Page):Promise<Locator>{
  await page.getByRole('button',{name:'Импорт рецепта',exact:true}).click()
  const wizard=importWizard(page)
  await wizard.getByRole('button',{name:/^Из текста/}).click()
  return wizard
}
export async function openAiImport(page:Page):Promise<Locator>{
  await page.getByRole('button',{name:'Импорт с ИИ',exact:true}).click()
  return importWizard(page)
}
export async function parseTextImport(wizard:Locator,source:string):Promise<void>{
  await wizard.getByLabel('Текст рецепта').fill(source)
  await wizard.getByRole('button',{name:'Распознать рецепт',exact:true}).click()
  await expect(wizard.getByRole('heading',{name:'О рецепте',exact:true})).toBeVisible()
}
export async function startIngredients(wizard:Locator):Promise<void>{
  await wizard.getByRole('button',{name:'К ингредиентам',exact:true}).click()
  await expect(wizard.getByRole('region',{name:'Проверка ингредиента'})).toHaveCount(1)
}
export async function confirmIngredient(wizard:Locator):Promise<void>{
  await wizard.getByRole('button',{name:/^(Подтвердить и продолжить|К итогам)$/}).click()
}
export async function removeIngredient(page:Page,wizard:Locator,reason='Не нужен',comment?:string):Promise<void>{
  const heading=wizard.getByText('Убрать из рецепта',{exact:true}).first()
  await heading.click()
  await wizard.getByLabel('Причина',{exact:true}).selectOption(reason)
  if(reason==='Другое'&&comment!==undefined)await wizard.getByLabel('Комментарий',{exact:true}).fill(comment)
  await wizard.getByRole('button',{name:'Убрать из рецепта',exact:true}).last().click()
  const question=page.getByRole('dialog',{name:'Убрать из рецепта?'})
  await expect(question).toBeVisible()
  await question.getByRole('button',{name:'Убрать',exact:true}).click()
  await expect(wizard.getByText('Убрано из рецепта',{exact:true})).toBeVisible()
}
export async function saveImport(wizard:Locator,finish=true):Promise<void>{
  await expect(wizard.getByRole('heading',{name:'Рецепт готов к сохранению'})).toBeVisible()
  await wizard.getByRole('button',{name:'Сохранить рецепт',exact:true}).click()
  await expect(wizard.getByRole('heading',{name:'Рецепт сохранён',exact:true})).toBeVisible()
  if(finish)await wizard.getByRole('button',{name:'Готово',exact:true}).click()
}
