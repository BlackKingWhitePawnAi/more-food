import {expect,test} from '@playwright/test'

test('green header sits above an unclipped rounded foreground sheet at normal and enlarged text',async({page,isMobile},info)=>{
  test.setTimeout(90000)
  const widths=isMobile?[393,320]:[1280,768]
  for(const width of widths){
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    if(width===320||width===768)await page.addStyleTag({content:'html{font-size:200%}'})
    const header=page.locator('main > header')
    const surface=page.getByTestId('main-content-sheet')
    await expect(header.getByRole('heading',{level:1,name:'Рацион'})).toBeVisible()
    if(width===widths[0])await expect(surface.getByTestId('page-onboarding')).toBeVisible()
    const geometry=await surface.evaluate(sheet=>{
      const main=sheet.closest('main')!,header=main.querySelector('header')!,shell=main.parentElement!
      const bounds=sheet.getBoundingClientRect(),mainBox=main.getBoundingClientRect(),headerBox=header.getBoundingClientRect()
      const styles=getComputedStyle(sheet),shellColor=getComputedStyle(shell).backgroundColor
      const normalize=(token:string)=>{
        const probe=document.createElement('span');probe.style.color='var('+token+')';document.body.append(probe);const color=getComputedStyle(probe).color;probe.remove();return color
      }
      const colorContrast=(a:string,b:string)=>{
        const relative=(color:string)=>color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,value,i)=>sum+value*[.2126,.7152,.0722][i]!,0)
        const x=relative(a),y=relative(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
      }
      return {corners:[styles.borderTopLeftRadius,styles.borderTopRightRadius,styles.borderBottomLeftRadius,styles.borderBottomRightRadius],
        left:bounds.left-mainBox.left,right:bounds.right-mainBox.right,headerGap:bounds.top-headerBox.bottom,
        green:shellColor===normalize('--primary-container'),foreground:styles.backgroundColor===normalize('--surface-container-low'),
        colorContrast:colorContrast(getComputedStyle(header.querySelector('h1')!).color,shellColor),
        overflow:styles.overflow,shadow:styles.boxShadow,headerButtons:[...header.querySelectorAll('button')].filter(b=>b.getClientRects().length>0).map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height,contrast:colorContrast(getComputedStyle(b).color,getComputedStyle(b,'::before').backgroundColor)})),
        pageFits:document.documentElement.scrollWidth<=document.documentElement.clientWidth}
    })
    expect(geometry.green).toBe(true)
    expect(geometry.foreground).toBe(true)
    expect(geometry.colorContrast).toBeGreaterThanOrEqual(4.5)
    expect(geometry.corners).toEqual(['24px','24px','0px','0px'])
    expect(Math.abs(geometry.left)).toBeLessThan(1)
    expect(Math.abs(geometry.right)).toBeLessThan(1)
    expect(geometry.headerGap).toBeGreaterThanOrEqual(0)
    expect(geometry.overflow).toBe('visible')
    expect(geometry.shadow).not.toBe('none')
    expect(geometry.headerButtons.every(b=>b.width>=48&&b.height>=48&&b.contrast>=4.5)).toBe(true)
    expect(geometry.pageFits).toBe(true)
    await page.screenshot({path:info.outputPath('sheet-'+width+'.png')})
    await page.route('https://tile.openstreetmap.org/**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmv0AAAAASUVORK5CYII=','base64')}))
    await header.getByRole('button',{name:'Карта',exact:true}).click()
    await expect(header.getByRole('heading',{name:'Карта',level:1})).toBeVisible()
    await expect(surface.getByRole('button',{name:'Моё местоположение'})).toBeVisible()
    await header.getByRole('button',{name:'Назад к разделу'}).click()
    await header.getByRole('button',{name:'Открыть сканер'}).click()
    const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
    await expect(scanner).toBeVisible()
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    await expect(scanner).toHaveCount(0)
    const settings=page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true})
    await settings.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
    await page.getByRole('button',{name:'Закрыть настройки'}).click()
    await expect(settings).toBeFocused()
  }
})
