import type {Page} from '@playwright/test'

/** One permanent contextual action; a same-day plan is explicit inside the diary form. */
export async function openPlannedEating(page:Page){
 const trigger=page.getByTestId('tour-plan-eat')
 const label=await trigger.getAttribute('aria-label')
 await trigger.click()
 if(label==='Записать приём пищи')await page.getByRole('dialog',{name:'Записать приём пищи',exact:true}).getByRole('button',{name:'Запланировать приём пищи',exact:true}).click()
}
