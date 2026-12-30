import type {Page} from '@playwright/test'

/** One permanent contextual action; a same-day plan is explicit inside the diary form. */
export async function openPlannedEating(page:Page){
 const trigger=page.getByTestId('tour-plan-eat')
 const label=await trigger.getAttribute('aria-label')
 await trigger.click()
 if(label==='Добавить употребление')await page.getByRole('dialog',{name:'Добавить употребление',exact:true}).getByRole('button',{name:'Запланировать съесть',exact:true}).click()
}
