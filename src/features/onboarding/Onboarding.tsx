import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Button} from '../../ui/components'
import type {TourPage} from './eligibility'
import styles from './Onboarding.module.css'

export type OnboardingStep={anchor:readonly string[];title:string;text:string}

export const pageTourSteps:Record<TourPage,readonly OnboardingStep[]>={
 'meal-plan':[
  {anchor:['day-ration-dashboard','tour-calendar-title','tour-nav-meal-plan'],title:'Ваш день под контролем',text:'Следите за КБЖУ, отмечайте съеденное и сравнивайте результат с дневной целью.'},
  {anchor:['tour-plan-cook','tour-calendar-title','tour-nav-meal-plan'],title:'Запланируйте готовку',text:'Выберите рецепт и день приготовления. Приложение поможет рассчитать, сколько продуктов потребуется.'},
  {anchor:['tour-plan-eat','tour-calendar-title','tour-nav-meal-plan'],title:'Отметьте, что съели',text:'Добавьте готовое блюдо или продукт из запасов в дневник питания.'},
  {anchor:['tour-scanner'],title:'Быстрое добавление',text:'Сканируйте продукт или блюдо камерой. Проверьте распознавание и выберите нужное действие.'},
  {anchor:['tour-notifications'],title:'Важные напоминания',text:'Здесь собраны подсказки о покупках, сроках годности и питании.'},
  {anchor:['tour-settings'],title:'Всё по вашим правилам',text:'Настройте цели питания, уведомления и резервные копии. Здесь же можно повторить обзор.'},
 ],
 shopping:[
  {anchor:['tour-shopping-plan','tour-nav-shopping'],title:'Покупайте по плану',text:'Прогноз подскажет, каких ингредиентов не хватает для запланированной готовки.'},
  {anchor:['tour-shopping-buy','tour-nav-shopping'],title:'Пополняйте запасы',text:'Отмечайте фактические покупки и срок годности, чтобы учитывать доступные продукты.'},
 ],
 recipes:[
  {anchor:['tour-recipes-library','tour-nav-recipes'],title:'Выберите готовое блюдо',text:'В библиотеке можно найти рецепт для завтрака, обеда или ужина.'},
  {anchor:['tour-recipes-new','tour-nav-recipes'],title:'Добавьте любимый рецепт',text:'Запишите ингредиенты и порции или создайте копию существующего рецепта.'},
 ],
 products:[
  {anchor:['tour-products-ingredient','tour-nav-products'],title:'Основа ваших рецептов',text:'Ингредиенты описывают продукты, которые нужны для приготовления, и их пищевую ценность.'},
  {anchor:['tour-products-product','tour-nav-products'],title:'Товары с полки магазина',text:'Свяжите конкретный товар с ингредиентом, чтобы учитывать фасовку, КБЖУ и покупки.'},
 ],
 analytics:[
  {anchor:['tour-analytics-period','tour-nav-analytics'],title:'Выберите период',text:'Посмотрите, как меняется ваше питание за неделю, месяц или выбранные даты.'},
  {anchor:['tour-analytics-summary','tour-analytics-period','tour-nav-analytics'],title:'План и факт',text:'Сравнивайте запланированное и фактическое питание по калориям и макронутриентам.'},
 ],
 map:[
  {anchor:['tour-map-city','tour-map'],title:'Найдите свой город',text:'Выберите город и посмотрите магазины и заведения поблизости.'},
  {anchor:['tour-map-search','tour-map-city','tour-map'],title:'Исследуйте эту область',text:'Запускайте поиск в нужной области карты и сохраняйте интересные места.'},
 ],
}

type Viewport={left:number;top:number;right:number;bottom:number}
function viewport():Viewport{
 const vv=window.visualViewport,left=vv?.offsetLeft??0,top=vv?.offsetTop??0
 return {left,top,right:left+(vv?.width??window.innerWidth),bottom:top+(vv?.height??window.innerHeight)}
}
function anchors(ids:readonly string[]){
 return ids.flatMap(id=>Array.from(document.querySelectorAll<HTMLElement>('[data-testid="'+id+'"]'))).filter(el=>{
  const bounds=el.getBoundingClientRect()
  return bounds.width>0&&bounds.height>0&&getComputedStyle(el).visibility!=='hidden'&&!el.closest('[hidden],[inert],[aria-hidden="true"]')
 })
}
function inside(bounds:DOMRect,v:Viewport){
 return bounds.left>=v.left&&bounds.top>=v.top&&bounds.right<=v.right&&bounds.bottom<=v.bottom
}
/** Two slightly different, hand-drawn loops in real CSS pixels: the waviness
 * remains subtle for both a short button and a wide card. */
function markerPaths(w:number,h:number):readonly [string,string]{
 const l=5,r=w-5,t=5,b=h-5,x=(fraction:number)=>l+(r-l)*fraction,y=(fraction:number)=>t+(b-t)*fraction
 return [
  `M ${l+6} ${t+4} Q ${x(.23)} ${t-2} ${x(.45)} ${t+1} T ${r-8} ${t+3} Q ${r+3} ${t+4} ${r} ${y(.29)} T ${r-1} ${b-7} Q ${r-3} ${b+2} ${x(.68)} ${b-1} T ${x(.25)} ${b+1} Q ${l-2} ${b+2} ${l+1} ${b-8} T ${l} ${y(.36)} Q ${l-1} ${t+5} ${l+9} ${t+3}`,
  `M ${l+9} ${t+2} C ${x(.19)} ${t+2} ${x(.35)} ${t-1} ${x(.54)} ${t+2} Q ${x(.84)} ${t-1} ${r-7} ${t+4} Q ${r+1} ${t+7} ${r-2} ${y(.42)} T ${r} ${b-9} Q ${r-2} ${b-1} ${x(.78)} ${b} T ${x(.31)} ${b-1} Q ${l} ${b+1} ${l+2} ${b-8} T ${l+1} ${y(.31)} Q ${l-2} ${t+7} ${l+7} ${t+4}`,
 ]
}

interface OnboardingProps{
 steps:readonly OnboardingStep[]
 pageTitle:string
 auto?:boolean
 onClose:()=>void
 onSkipAll:()=>void
 returnFocus:HTMLElement|null
}

export function Onboarding({steps,pageTitle,auto=false,onClose,onSkipAll,returnFocus}:OnboardingProps){
 const [index,setIndex]=useState(0),cardRef=useRef<HTMLElement>(null),ringRef=useRef<SVGSVGElement>(null),heading=useRef<HTMLHeadingElement>(null),revealNext=useRef(false)
 const titleId=useId(),descriptionId=useId(),step=steps[index]
 const callbacks=useRef({onClose,onSkipAll,returnFocus,auto})
 useLayoutEffect(()=>{callbacks.current={onClose,onSkipAll,returnFocus,auto}},[onClose,onSkipAll,returnFocus,auto])

 function finish(all=false,restore=true){
  const current=callbacks.current
  if(all)current.onSkipAll();else current.onClose()
  if(restore&&!current.auto&&current.returnFocus){
   const target=current.returnFocus
   requestAnimationFrame(()=>{if(target.isConnected&&target.getClientRects().length&&!document.querySelector('dialog[open]'))target.focus({preventScroll:true})})
  }
 }
 useLayoutEffect(()=>{
  if(!auto)heading.current?.focus({preventScroll:true})
 },[auto])
 useEffect(()=>{
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open]'))return
   if(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable="true"]')&&!cardRef.current?.contains(event.target))return
   event.preventDefault()
   const current=callbacks.current,insideCard=event.target instanceof Node&&cardRef.current?.contains(event.target)
   current.onClose()
   if(insideCard&&!current.auto&&current.returnFocus){
    const target=current.returnFocus
    requestAnimationFrame(()=>{if(target.isConnected&&target.getClientRects().length&&!document.querySelector('dialog[open]'))target.focus({preventScroll:true})})
   }
  }
  document.addEventListener('keydown',escape)
  return()=>document.removeEventListener('keydown',escape)
 },[])
 useLayoutEffect(()=>{
  const candidateRing=ringRef.current,card=cardRef.current
  if(!candidateRing||!card||!step)return
  const ring:SVGSVGElement=candidateRing,paths=ring.querySelectorAll('path')
  let frame=0,until=0,observed:HTMLElement|undefined
  const observer=new ResizeObserver(()=>schedule())
  observer.observe(card)
  const hide=()=>{ring.dataset.hidden='true';ring.removeAttribute('data-anchor-testid')}
  function place(){
   const vv=viewport()
   const candidates=anchors(step!.anchor)
   const primary=candidates[0]
   if(revealNext.current&&primary){
    revealNext.current=false
    if(!inside(primary.getBoundingClientRect(),vv)){
     primary.scrollIntoView({block:'nearest',inline:'nearest',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
    }
   }
   const anchor=candidates.find(el=>inside(el.getBoundingClientRect(),vv))
   if(observed!==anchor){if(observed)observer.unobserve(observed);observed=anchor;if(anchor)observer.observe(anchor)}
   // A hidden/off-screen target is not replaced by a fictitious duplicate.
   if(!anchor||document.querySelector('dialog[open]')){hide();return}
   const box=anchor.getBoundingClientRect(),padding=7
   const left=Math.max(vv.left,box.left-padding),top=Math.max(vv.top,box.top-padding)
   const width=Math.min(vv.right,box.right+padding)-left,height=Math.min(vv.bottom,box.bottom+padding)-top
   if(width<16||height<16){hide();return}
   Object.assign(ring.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'})
   ring.setAttribute('viewBox',`0 0 ${width} ${height}`)
   markerPaths(width,height).forEach((path,i)=>paths[i]?.setAttribute('d',path))
   ring.dataset.anchorTestid=anchor.dataset.testid
   delete ring.dataset.hidden
  }
  function draw(time:number){
   frame=0;place()
   // Follow the short section entrance or a resized layout until it settles.
   if(time<until)frame=requestAnimationFrame(draw)
  }
  function schedule(){
   until=performance.now()+380
   if(!frame)frame=requestAnimationFrame(draw)
  }
  // Ignore our own marker attribute updates so measuring cannot create an
  // endless MutationObserver/requestAnimationFrame loop.
  const mutations=new MutationObserver(records=>{if(records.some(record=>record.target!==ring&&!ring.contains(record.target)))schedule()})
  mutations.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','inert','open']})
  place();schedule()
  window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true)
  window.visualViewport?.addEventListener('resize',schedule);window.visualViewport?.addEventListener('scroll',schedule)
  return()=>{
   if(frame)cancelAnimationFrame(frame)
   observer.disconnect();mutations.disconnect()
   window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true)
   window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule)
  }
 },[step])
 if(!step)return null
 function advance(next:number){revealNext.current=true;setIndex(next)}
 return <aside ref={cardRef} className={styles.coach} aria-label={'Обзор раздела: '+pageTitle} data-testid="page-onboarding" data-step-index={index+1} data-step-count={steps.length}>
  <div className={styles.meta}>
   <span className={styles.badge}>Короткий обзор</span>
   <span className={styles.counter} data-testid="tour-progress">Шаг {index+1} из {steps.length}</span>
  </div>
  <div className={styles.progress} aria-hidden="true">{steps.map((_,i)=><span key={i} className={i<=index?styles.completed:undefined}/>)}</div>
  <div className={styles.copy} aria-live="polite" aria-atomic="true">
   <h2 key={titleId+index} ref={heading} tabIndex={-1} id={titleId}>{step.title}</h2>
   <p id={descriptionId}>{step.text}</p>
  </div>
  <div className={styles.actions}>
   <div className={styles.navigation}>
    {index>0&&<Button variant="tonal" aria-label="Назад в обзоре" onClick={()=>advance(index-1)}>Назад</Button>}
    {index===steps.length-1?<Button aria-label="Завершить обзор" onClick={()=>finish()}>Готово</Button>:<Button aria-label="Далее в обзоре" onClick={()=>advance(index+1)}>Далее</Button>}
   </div>
   <div className={styles.dismiss}>
    <Button variant="text" aria-label="Пропустить этот обзор" onClick={()=>finish()}>Пропустить</Button>
    <Button variant="text" aria-label="Пропустить все обзоры" onClick={()=>finish(true)}>Пропустить все</Button>
   </div>
  </div>
  {createPortal(<svg key={index} ref={ringRef} className={styles.marker} data-testid="tour-spotlight" aria-hidden="true" focusable="false" data-hidden="true">
   <path data-testid="tour-marker-stroke" className={styles.markerWash} pathLength="1" fill="none"/>
   <path data-testid="tour-marker-stroke" className={styles.markerInk} pathLength="1" fill="none"/>
  </svg>,document.body)}
 </aside>
}
