import {expect,test,type Locator,type Page} from '@playwright/test'
import {catalogueCreateTrigger} from './catalogue-header-helper'
import type {Ingredient,Nutrition,Product} from '../src/domain/catalogue/types'

const full:Nutrition={basis:'per100g',kcal:100,proteinG:0,fatG:2,carbsG:20}
const partial:Nutrition={basis:'per100g',kcal:100,proteinG:null,fatG:0,carbsG:null}
const rows=[
  {key:'complete',name:'Проверка КБЖУ полные',nutrition:full,label:'КБЖУ: 4/4'},
  {key:'partial',name:'Проверка КБЖУ частичные длинное название для проверки переноса текста',nutrition:partial,label:'КБЖУ: 2/4'},
  {key:'missing',name:'Проверка КБЖУ неизвестные',nutrition:undefined,label:'КБЖУ неизвестны'},
]
async function seed(page:Page){
  const ingredients:Ingredient[]=rows.map(row=>({id:'stable-'+row.key,name:row.name,nameNormalized:row.name.toLowerCase(),baseUnit:'g',aliases:[],source:'manual',defaultNutrition:row.nutrition}))
  const products:Product[]=rows.map(row=>({id:'stable-product-'+row.key,ingredientId:'stable-'+row.key,name:row.name,purchaseMode:'loose',packageUnit:'g',source:'manual',nutrition:row.nutrition,updatedAt:'2026-12-30T00:00:00Z'}))
  await page.evaluate(({ingredients,products})=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['ingredients','products'],'readwrite')
      ingredients.forEach(row=>tx.objectStore('ingredients').put(row))
      products.forEach(row=>tx.objectStore('products').put(row))
      tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }),{ingredients,products})
}
async function settleLayout(page:Page,scale:string){
  // A viewport resize and rem change may leave the off-screen card layout
  // stale until focus and the next paint. Measure only the requested scale.
  await expect.poll(()=>page.locator('html').evaluate(el=>getComputedStyle(el).fontSize)).toBe(scale==='200%'?'32px':'16px')
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
}
async function geometry(card:Locator,label:string){
  return card.evaluate((element,text)=>{
    const cardBox=element.getBoundingClientRect()
    const summary=element.querySelector('summary')!
    const arrow=summary.querySelector('[data-expansion-chevron]')!
    const status=Array.from(element.querySelectorAll('span')).find(node=>node.textContent===text)
    const rect=(node:Element)=>{const r=node.getBoundingClientRect();return [r.x-cardBox.x,r.y-cardBox.y,r.width,r.height]}
    return {summary:rect(summary),arrow:rect(arrow),badge:status?rect(status):null,overflow:element.scrollWidth-element.clientWidth,documentOverflow:document.documentElement.scrollWidth-innerWidth}
  },label)
}
for(const kind of ['ingredient','product'] as const)test(kind+' keeps nutrition status and summary geometry through native disclosure',async({page})=>{
  test.setTimeout(180000)
  await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('./')
  const screen=page.getByRole('region',{name:'Каталог продуктов'})
  const openCatalogue=async()=>{
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await expect(page.getByTestId('catalogue-header')).toBeVisible()
    await expect(catalogueCreateTrigger(screen)).toBeEnabled()
    await expect(screen.getByRole('list',{name:'Ингредиенты',exact:true})).toBeVisible()
  }
  await openCatalogue()
  await seed(page)
  for(const theme of ['light','dark']){
    await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
    await page.reload();await openCatalogue()
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
    if(kind==='product')await screen.getByRole('button',{name:/^Товары \(/}).click()
    const list=screen.getByRole('list',{name:kind==='product'?'Товары':'Ингредиенты',exact:true})
    await expect(list).toBeVisible()
    await screen.getByRole('searchbox',{name:'Найти в каталоге'}).fill('Проверка КБЖУ')
    for(const width of [320,360,393,430])for(const scale of ['100%','200%']){
      await page.setViewportSize({width,height:900})
      await page.evaluate(scale=>{document.documentElement.style.fontSize=scale},scale)
      for(const row of rows){
        const card=list.getByRole('listitem').filter({has:page.getByRole('heading',{name:row.name,exact:true})})
        const status=card.getByText(row.label,{exact:true}),summary=card.locator('summary'),details=card.locator('details')
        await expect(status).toBeVisible()
        await summary.scrollIntoViewIfNeeded();await summary.focus()
        await settleLayout(page,scale)
        const before=await geometry(card,row.label)
        expect(before.badge,'badge must be present before opening').not.toBeNull()
        for(const key of ['Enter','Space']){
          await summary.focus();await page.keyboard.press(key)
          await expect(details).toHaveAttribute('open','')
          await expect(status).toHaveCount(1);await expect(status).toBeVisible()
          await expect(card.getByText('КБЖУ заполнено',{exact:true})).toHaveCount(0)
          if(row.nutrition)await expect(card.locator('dl[aria-label="КБЖУ на 100 г"] dd')).toHaveCount(4)
          await settleLayout(page,scale)
          const after=await geometry(card,row.label)
          expect(after.badge).not.toBeNull()
          for(const part of ['summary','arrow','badge'] as const){
            for(let index=0;index<4;index++)expect(Math.abs(before[part]![index]!-after[part]![index]!),JSON.stringify({kind,theme,width,scale,row:row.key,part,before,after})).toBeLessThanOrEqual(1)
          }
          expect(after.overflow).toBeLessThanOrEqual(1);expect(after.documentOverflow).toBeLessThanOrEqual(1)
          await expect(card.getByText('Вручную',{exact:true})).toBeVisible()
          await summary.focus();await page.keyboard.press(key);await expect(details).not.toHaveAttribute('open','')
          await settleLayout(page,scale)
          const closed=await geometry(card,row.label)
          for(const part of ['summary','arrow','badge'] as const)for(let index=0;index<4;index++)expect(Math.abs(before[part]![index]!-closed[part]![index]!)).toBeLessThanOrEqual(1)
        }
      }
    }
  }
})
