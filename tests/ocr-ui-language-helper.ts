import {expect,type Page} from '@playwright/test'

// OCR model defaults follow the browser locale, independently of the app UI.
// These existing Russian selectors deliberately use a manual UI preference
// on the actual origin (including the nested production base).
export async function useRussianOcrUi(page:Page){
  await page.addInitScript(()=>{
    const key='more-food:locale:v1'
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:1,mode:'manual',locale:'ru'}))
  })
}
export async function assertRussianOcrUi(page:Page,browserLocale:string){
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  expect(await page.evaluate(()=>navigator.language)).toBe(browserLocale)
}
