import {useId,useLayoutEffect,useRef,useState} from 'react'
import {Button} from '../../ui/components'
import {TOUR_VERSION_KEY} from './eligibility'
import styles from './Onboarding.module.css'

const steps=[
 {anchor:['tour-calendar-title','tour-nav-meal-plan'],title:'Рацион',text:'Планируйте блюда по дням и отмечайте то, что действительно приготовили или съели.'},
 {anchor:['tour-scanner'],title:'Сканер',text:'Сканируйте штрихкод товара или QR чека. Перед сохранением всегда проверьте результат.'},
 {anchor:['tour-nav-products'],title:'Продукты',text:'Здесь ингредиенты, упаковки и КБЖУ. Добавляйте товары и проверяйте данные этикетки.'},
 {anchor:['tour-nav-recipes'],title:'Рецепты',text:'Выбирайте готовые рецепты или создавайте свои. Укажите количество ингредиентов и порций.'},
 {anchor:['tour-nav-shopping'],title:'Закупки',text:'Проверяйте потребность, добавляйте реальные покупки и запасы дома.'},
 {anchor:['tour-nav-analytics'],title:'Графики',text:'Сравнивайте план и факт питания. Неизвестные КБЖУ не считаются нулём.'},
 {anchor:['tour-map'],title:'Карта',text:'Сохраняйте места и меню заведений. Поиск на карте открывается только по вашему действию.'},
 {anchor:['tour-settings'],title:'Настройки',text:'Настройте нормы питания, резервные копии и установку приложения. Обзор можно повторить здесь.'},
] as const
function visibleAnchor(ids:readonly string[]){
 for(const id of ids){
  for(const el of document.querySelectorAll<HTMLElement>('[data-testid="'+id+'"]')){
   const bounds=el.getBoundingClientRect()
   if(bounds.width>0&&bounds.height>0&&getComputedStyle(el).visibility!=='hidden')return el
  }
 }
}
export function WelcomeCue({onStart,onSkip}:{onStart:()=>void;onSkip:()=>void}){
 return <aside className={styles.welcome} aria-label="Добро пожаловать в More Food">
  <div><strong>Добро пожаловать!</strong><p>Познакомьтесь с More Food за несколько коротких шагов.</p></div>
  <div className={styles.actions}><Button onClick={onStart}>Начать обзор</Button><Button variant="text" onClick={onSkip}>Пропустить обзор</Button></div>
 </aside>
}

export function Onboarding({onClose,returnFocus}:{onClose:()=>void;returnFocus:HTMLElement|null}){
 const [index,setIndex]=useState(0),dialogRef=useRef<HTMLDialogElement>(null),cardRef=useRef<HTMLDivElement>(null),ringRef=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null)
 const titleId=useId(),descriptionId=useId(),step=steps[index]!
 useLayoutEffect(()=>{
  const dialog=dialogRef.current
  if(!dialog)return
  dialog.showModal()
  return()=>{if(dialog.open)dialog.close();requestAnimationFrame(()=>{
   const target=returnFocus?.isConnected&&returnFocus.getClientRects().length?returnFocus:document.querySelector<HTMLElement>('[data-testid="tour-scanner"]')
   target?.focus({preventScroll:true})
  })}
 },[returnFocus])
 useLayoutEffect(()=>{
  const dialog=dialogRef.current,card=cardRef.current,ring=ringRef.current
  if(!dialog||!card||!ring)return
  const place=()=>{
   const vv=window.visualViewport,left=vv?.offsetLeft??0,top=vv?.offsetTop??0,w=vv?.width??innerWidth,h=vv?.height??innerHeight
   const margin=12,availableWidth=Math.max(1,w-2*margin),availableHeight=Math.max(1,h-2*margin)
   dialog.style.width=Math.min(360,availableWidth)+'px';card.style.maxHeight=availableHeight+'px'
   const size=card.getBoundingClientRect(),anchor=visibleAnchor(step.anchor)?.getBoundingClientRect()
   const inView=anchor&&anchor.left>=left&&anchor.right<=left+w&&anchor.top>=top&&anchor.bottom<=top+h
   let x=left+(w-size.width)/2,y=top+(h-size.height)/2
   if(inView&&anchor){
    x=Math.max(left+margin,Math.min(left+w-margin-size.width,anchor.left+anchor.width/2-size.width/2))
    if(anchor.bottom+margin+size.height<=top+h-margin)y=anchor.bottom+margin
    else if(anchor.top-margin-size.height>=top+margin)y=anchor.top-margin-size.height
    else {x=left+(w-size.width)/2;y=top+(h-size.height)/2}
    // If centered fallback overlaps the target, omit the ring rather than
    // obscure controls or project a fake duplicate anchor.
    const overlap=x<anchor.right&&x+size.width>anchor.left&&y<anchor.bottom&&y+size.height>anchor.top
    ring.hidden=overlap
    Object.assign(ring.style,{left:anchor.left-3+'px',top:anchor.top-3+'px',width:anchor.width+6+'px',height:anchor.height+6+'px'})
   }else ring.hidden=true
   dialog.style.left=Math.max(left+margin,x)+'px';dialog.style.top=Math.max(top+margin,y)+'px'
  }
  place();heading.current?.focus({preventScroll:true})
  const observer=new ResizeObserver(place);observer.observe(card)
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true)
  window.visualViewport?.addEventListener('resize',place);window.visualViewport?.addEventListener('scroll',place)
  return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);window.visualViewport?.removeEventListener('resize',place);window.visualViewport?.removeEventListener('scroll',place)}
 },[step])
 function finish(){
  try{localStorage.setItem(TOUR_VERSION_KEY,'seen')}catch{/* explicit tour remains usable */}
  dialogRef.current?.close();onClose()
 }
 return <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event=>{event.preventDefault();finish()}}>
  <div ref={ringRef} className={styles.ring} data-testid="tour-spotlight" hidden aria-hidden="true"/>
  <div ref={cardRef} className={styles.card}>
   <p className={styles.step}>Шаг {index+1} из {steps.length}</p>
   <h2 ref={heading} tabIndex={-1} id={titleId}>{step.title}</h2>
   <p id={descriptionId}>{step.text}</p>
   <div className={styles.actions}>
    <Button variant="text" onClick={finish}>Пропустить</Button>
    {index>0&&<Button variant="tonal" onClick={()=>setIndex(i=>i-1)}>Назад</Button>}
    <Button onClick={()=>index===steps.length-1?finish():setIndex(i=>i+1)}>{index===steps.length-1?'Готово':'Далее'}</Button>
   </div>
  </div>
 </dialog>
}
