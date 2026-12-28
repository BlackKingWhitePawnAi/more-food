import {expect,test} from '@playwright/test'

test('backup preview counts fit narrow screens and enlarged wider system fonts without clipping',async({page,isMobile})=>{
  await page.setViewportSize({width:isMobile?360:1280,height:800})
  await page.goto('./')
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const settings=page.getByRole('dialog',{name:'Настройки'})
  const backup=settings.getByRole('region',{name:'Резервная копия'})
  const download=page.waitForEvent('download')
  await backup.getByRole('button',{name:'Скачать копию'}).click()
  const file=await (await download).path()
  expect(file).toBeTruthy()
  await backup.locator('input[type=file]').setInputFiles(file!)
  await expect(backup.getByText('Файл проверен')).toBeVisible()
  const counts=backup.locator('dl')
  await expect(counts.locator('dt')).toHaveCount(17)
  await expect(counts.locator('dd')).toHaveCount(17)
  const widths=isMobile?[320,360,393]:[1280]
  await page.addStyleTag({content:'html[data-wide-font] *{font-family:"DejaVu Sans","Noto Sans",Ubuntu,sans-serif!important}'})
  for(const wide of [false,true])for(const width of widths)for(const scale of [100,150,200]){
    await page.setViewportSize({width,height:800})
    await page.locator('html').evaluate((el,{wide,scale})=>{
      el.toggleAttribute('data-wide-font',wide)
      el.style.fontSize=scale+'%'
    },{wide,scale})
    const geometry=await counts.evaluate(el=>{
      const dialog=el.closest('dialog')!
      const results=[dialog,el,...el.querySelectorAll('div,dt,dd')].map(node=>({
        text:node===dialog?'dialog':node.tagName==='DL'?'counts':node.textContent,
        width:node.clientWidth,scrollWidth:node.scrollWidth
      }))
      return results.filter(node=>node.scrollWidth>node.width+1)
    })
    expect(geometry,`width=${width}, scale=${scale}, wide=${wide}`).toEqual([])
    await expect(counts.getByText('Импортированные позиции чеков',{exact:true})).toBeVisible()
    await expect(counts.getByText('Заведения',{exact:true})).toBeVisible()
    await expect(counts.getByText('Импорты меню',{exact:true})).toBeVisible()
    await expect(counts.getByText('Передачи QR',{exact:true})).toBeVisible()
    await expect(counts.getByText('Уведомления',{exact:true})).toBeVisible()
    await expect(counts.getByText('Серии приготовлений',{exact:true})).toBeVisible()
  }
})
