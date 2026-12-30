import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Button} from '../../ui/components'
import type {TourPage} from './eligibility'
import styles from './Onboarding.module.css'

export type OnboardingStep={anchor:readonly string[];title:string;text:string}

export const pageTourSteps:Record<TourPage,readonly OnboardingStep[]>={
 'meal-plan':[
  {anchor:['tour-calendar-title'],title:'Рацион — ваш дневник',text:'Здесь собраны планы приготовления, съеденные блюда и цели питания.'},
  {anchor:['day-ration-dashboard'],title:'Ваш день под контролем',text:'Следите за КБЖУ, отмечайте съеденное и сравнивайте результат с дневной целью.'},
  {anchor:['tour-plan-cook'],title:'Запланируйте готовку',text:'Выберите рецепт и день приготовления. Приложение поможет рассчитать, сколько продуктов потребуется.'},
  {anchor:['tour-plan-eat'],title:'Добавьте употребление',text:'На сегодня или прошедшую дату запишите съеденное. Выберите будущий день, чтобы запланировать еду; планирование также доступно в форме записи.'},
  {anchor:['tour-scanner'],title:'Быстрое добавление',text:'Сканируйте продукт или блюдо камерой. Проверьте распознавание и выберите нужное действие.'},
  {anchor:['tour-notifications'],title:'Важные напоминания',text:'Здесь собраны подсказки о покупках, сроках годности и питании.'},
  {anchor:['tour-settings'],title:'Всё по вашим правилам',text:'Настройте цели питания, уведомления и резервные копии. Здесь же можно повторить обзор.'},
 ],
 shopping:[
  {anchor:['tour-page-heading'],title:'Закупки без лишнего',text:'В этом разделе вы увидите план покупок и сможете пополнять запасы.'},
  {anchor:['tour-shopping-plan'],title:'Покупайте по плану',text:'Прогноз подскажет, каких ингредиентов не хватает для запланированной готовки.'},
  {anchor:['tour-shopping-buy'],title:'Пополняйте запасы',text:'Отмечайте покупки и сроки годности, чтобы знать, что есть дома.'},
 ],
 recipes:[
  {anchor:['tour-page-heading'],title:'Идеи для каждого дня',text:'Здесь можно собрать свою книгу рецептов и выбрать блюдо из готовой подборки.'},
  {anchor:['tour-recipes-library'],title:'Выберите готовое блюдо',text:'В библиотеке можно найти рецепт для завтрака, обеда или ужина.'},
  {anchor:['tour-recipes-new'],title:'Добавьте любимый рецепт',text:'Запишите ингредиенты и порции или создайте копию существующего рецепта.'},
 ],
 products:[
  {anchor:['tour-page-heading'],title:'Ваш каталог продуктов',text:'Здесь хранятся ингредиенты для рецептов и конкретные товары из магазина.'},
  {anchor:['tour-products-tabs'],title:'Основа ваших рецептов',text:'Переключайтесь между ингредиентами для приготовления и товарами из магазина.'},
  {anchor:['tour-products-add'],title:'Добавьте ингредиент или товар',text:'Откройте меню «Добавить». Свяжите конкретный товар с ингредиентом, чтобы учитывать фасовку, КБЖУ и покупки.'},
 ],
 analytics:[
  {anchor:['tour-page-heading'],title:'Смотрите на питание целиком',text:'Графики помогут увидеть динамику и сравнить план с фактом.'},
  {anchor:['tour-analytics-period'],title:'Выберите период',text:'Посмотрите, как меняется ваше питание за неделю, месяц или выбранные даты.'},
  {anchor:['tour-analytics-summary'],title:'План и факт',text:'Сравнивайте план и записанные в дневнике калории, белки, жиры и углеводы.'},
 ],
 map:[
  {anchor:['tour-map'],title:'Еда рядом с вами',text:'В этом разделе можно выбрать город, найти заведения и сохранить интересные места.'},
  {anchor:['tour-map-city'],title:'Найдите свой город',text:'Выберите город и посмотрите магазины и заведения поблизости.'},
  {anchor:['tour-map-search'],title:'Исследуйте эту область',text:'Запускайте поиск в нужной области карты и сохраняйте интересные места.'},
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
function targetViewport(anchor?:HTMLElement):Viewport{
 const v=viewport(),nav=document.querySelector('nav[aria-label="Основная навигация"]')?.parentElement
 if(nav&&(!anchor||!nav.contains(anchor))&&getComputedStyle(nav).position==='fixed'){
  const top=nav.getBoundingClientRect().top
  if(top>v.top&&top<v.bottom)v.bottom=top
 }
 return v
}
function intersects(a:DOMRect,b:DOMRect){return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}
function scrollBehavior():ScrollBehavior{return window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}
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
 const [index,setIndex]=useState(0),[showReveal,setShowReveal]=useState(false),[showReturn,setShowReturn]=useState(false)
 const cardRef=useRef<HTMLElement>(null),ringRef=useRef<SVGSVGElement>(null),heading=useRef<HTMLHeadingElement>(null),revealNext=useRef(false),jumped=useRef(false),focusForward=useRef(false),focusReturn=useRef(false)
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
 useLayoutEffect(()=>{if(focusForward.current){focusForward.current=false;cardRef.current?.querySelector<HTMLElement>('[data-testid="tour-forward"]')?.focus({preventScroll:true})}},[index])
 useLayoutEffect(()=>{if(showReturn&&focusReturn.current){focusReturn.current=false;cardRef.current?.querySelector<HTMLElement>('[data-testid="tour-return"]')?.focus({preventScroll:true})}},[showReturn])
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
  const candidateRing=ringRef.current,candidateCard=cardRef.current
  if(!candidateRing||!candidateCard||!step)return
  const ring:SVGSVGElement=candidateRing,card:HTMLElement=candidateCard,paths=ring.querySelectorAll('path')
  let frame=0,until=0,scrollPendingUntil=0,observed:HTMLElement|undefined
  const observer=new ResizeObserver(()=>schedule())
  observer.observe(card)
  const hide=()=>{ring.dataset.hidden='true';ring.removeAttribute('data-anchor-testid');delete ring.dataset.partial}
  function place(){
   // A step may have several responsive instances of the *same* anchor
   // (mobile/desktop settings); never fall back to another, unrelated control.
   const primary=anchors(step!.anchor)[0]
   const vv=targetViewport(primary),height=vv.bottom-vv.top
   if(observed!==primary){if(observed)observer.unobserve(observed);observed=primary;if(primary)observer.observe(primary)}
   const cardBox=card.getBoundingClientRect()
   if(card.dataset.sticky==='true'&&cardBox.height>height*.48)delete card.dataset.sticky
   if(revealNext.current&&primary){
    revealNext.current=false
    const box=primary.getBoundingClientRect(),fits=cardBox.height<=height*.48&&box.height+cardBox.height+34<=height
    if(!inside(box,vv)||intersects(box,cardBox)||!inside(cardBox,vv)){
     if(fits){
      card.dataset.sticky='true'
      scrollPendingUntil=performance.now()+600
      // Header targets precede the coach in normal flow; return to the top
      // instead of placing them beneath a sticky card.
      if(primary.compareDocumentPosition(card)&Node.DOCUMENT_POSITION_FOLLOWING){
       window.scrollTo({top:0,behavior:scrollBehavior()})
      }else{
       const freeTop=vv.top+cardBox.height+18
       const destination=freeTop+Math.max(0,(vv.bottom-freeTop-box.height-8)/2)
       window.scrollBy({top:box.top-destination,behavior:scrollBehavior()})
      }
     }else delete card.dataset.sticky
    }
   }
   const actualCard=card.getBoundingClientRect(),box=primary?.getBoundingClientRect()
   const canShow=box&&inside(box,vv)&&!intersects(box,actualCard)
   // A large target may exceed even the full viewport; after a deliberate
   // jump only, outline its visible part rather than an unrelated fallback.
   const canPartial=jumped.current&&box&&box.height>height&&box.bottom>vv.top&&box.top<vv.bottom&&!intersects(box,actualCard)
   const returnNeeded=jumped.current
   // Passive scrolling may move both the target and coach outside the
   // viewport. Do not add/remove an unreachable action in that case: doing
   // so would resize the card above the visible content, moving scrollY.
   const coachInView=actualCard.bottom>vv.top&&actualCard.top<vv.bottom
   const reveal=coachInView?Boolean(primary&&!jumped.current&&performance.now()>=scrollPendingUntil):undefined
   const returnButton=card.querySelector<HTMLElement>('[data-testid="tour-return"]')
   if(returnButton&&box){
    const returnHeight=returnButton.offsetHeight||48
    card.dataset.returnEdge=box.top<vv.top+returnHeight+16?'bottom':'top'
    card.style.setProperty('--tour-return-bottom',Math.max(8,window.innerHeight-vv.bottom+8)+'px')
   }
   if(!primary||!box||(!canShow&&!canPartial)||document.querySelector('dialog[open]')){
    hide()
    return {reveal,returnNeeded}
   }
   const padding=7,left=Math.max(vv.left,box.left-padding),top=Math.max(vv.top,box.top-padding)
   const width=Math.min(vv.right,box.right+padding)-left,markerHeight=Math.min(vv.bottom,box.bottom+padding)-top
   if(width<16||markerHeight<16){hide();return {reveal,returnNeeded}}
   Object.assign(ring.style,{left:left+'px',top:top+'px',width:width+'px',height:markerHeight+'px'})
   ring.setAttribute('viewBox',`0 0 ${width} ${markerHeight}`)
   markerPaths(width,markerHeight).forEach((path,i)=>paths[i]?.setAttribute('d',path))
   ring.dataset.anchorTestid=primary.dataset.testid
   if(canPartial)ring.dataset.partial='true';else delete ring.dataset.partial
   delete ring.dataset.hidden
   return {reveal:coachInView?false:undefined,returnNeeded}
  }
  function draw(time:number){
   frame=0
   const result=place()
   if(result.reveal!==undefined)setShowReveal(result.reveal)
   setShowReturn(result.returnNeeded)
   // Follow the short section entrance or a resized layout until it settles.
   if(time<Math.max(until,scrollPendingUntil))frame=requestAnimationFrame(draw)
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
 function advance(next:number,fromBack=false){
  jumped.current=false;setShowReveal(false);setShowReturn(false)
  focusForward.current=fromBack&&next===0
  revealNext.current=true;setIndex(next)
 }
 function reveal(){
  const primary=anchors(step!.anchor)[0],card=cardRef.current
  if(!primary||!card)return
  // A deliberate jump is allowed when enlarged text or a large card makes
  // simultaneous visibility impossible. Keep a small return affordance.
  delete card.dataset.sticky;jumped.current=true;focusReturn.current=true
  setShowReveal(false);setShowReturn(true)
  primary.scrollIntoView({block:'center',inline:'nearest',behavior:scrollBehavior()})
 }
 function returnToCoach(){
  const card=cardRef.current;if(!card)return
  jumped.current=false;focusReturn.current=false;setShowReturn(false)
  card.scrollIntoView({block:'start',inline:'nearest',behavior:scrollBehavior()})
  card.querySelector<HTMLElement>('[data-testid="tour-forward"]')?.focus({preventScroll:true})
 }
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
    {index>0&&<Button key="back" variant="tonal" aria-label="Назад в обзоре" onClick={()=>advance(index-1,true)}>Назад</Button>}
    <Button key="forward" data-testid="tour-forward" aria-label={index===steps.length-1?'Завершить обзор':'Далее в обзоре'} onClick={()=>index===steps.length-1?finish():advance(index+1)}>{index===steps.length-1?'Готово':'Далее'}</Button>
   </div>
   <div className={styles.dismiss}>
    <Button variant="text" aria-label="Пропустить этот обзор" onClick={()=>finish()}>Пропустить</Button>
    <Button variant="text" aria-label="Пропустить все обзоры" onClick={()=>finish(true)}>Пропустить все</Button>
   </div>
  </div>
  {showReveal&&<Button variant="tonal" className={styles.reveal} aria-label="Показать элемент обзора" onClick={reveal}>Показать элемент</Button>}
  <Button variant="tonal" className={styles.return} data-testid="tour-return" aria-label="Вернуться к обзору" hidden={!showReturn} onClick={returnToCoach}>К обзору</Button>
  {createPortal(<svg key={index} ref={ringRef} className={styles.marker} data-testid="tour-spotlight" aria-hidden="true" focusable="false" data-hidden="true">
   <path data-testid="tour-marker-stroke" className={styles.markerWash} pathLength="1" fill="none"/>
   <path data-testid="tour-marker-stroke" className={styles.markerInk} pathLength="1" fill="none"/>
  </svg>,document.body)}
 </aside>
}
