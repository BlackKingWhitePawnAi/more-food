import {expect,type Page} from '@playwright/test'
/** Only use after a test intentionally discards changed data. An absent
 * Question is a failure, not permission to continue silently. */
export async function discardChangedDraft(page:Page){
  const question=page.getByRole('dialog',{name:'Закрыть без сохранения?',exact:true})
  await expect(question).toBeVisible()
  await question.getByRole('button',{name:'Не сохранять',exact:true}).click()
  await expect(question).toHaveCount(0)
}
export const fabDiscardQuestion=(page:Page)=>page.getByRole('dialog',{name:'Отменить операцию?',exact:true})
