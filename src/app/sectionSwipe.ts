import { sections, type SectionId } from './navigation'

export type Direction = -1 | 1
const DISTANCE = 72
const MAX_DURATION = 650
const EDGE = 18
const DOMINANCE = 1.5
const interactive = 'button, a, input, select, textarea, label, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="combobox"], [role="listbox"], [role="option"], [role="slider"], [role="gridcell"], video, audio, [data-no-swipe], [data-no-swipe-start]'
// A passive scroll rail excludes only gestures starting inside it. Drafts
// and in-flight editors retain the stronger, section-wide blocking marker.
const editors = 'form:not([data-swipe-passive]), [data-no-swipe], [role="listbox"], [aria-busy="true"]'
const focusedEditor = 'input, select, textarea, [contenteditable]:not([contenteditable="false"]), [role="combobox"]'

export function adjacentSection(section: SectionId, direction: Direction): SectionId | undefined {
  return sections[sections.findIndex(item=>item.id===section)+direction]?.id
}

export function swipeDirection(dx: number, dy: number, elapsedMs: number): Direction | undefined {
  if (![dx,dy,elapsedMs].every(Number.isFinite) || elapsedMs < 0 || elapsedMs > MAX_DURATION || Math.abs(dx) < DISTANCE ||
      Math.abs(dx) < DOMINANCE * Math.abs(dy)) return undefined
  return dx < 0 ? 1 : -1
}

function visible(el: Element): boolean {
  return !el.closest('[hidden], [inert]') && el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden'
}

function blocked(main: HTMLElement): boolean {
  if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ||
      document.activeElement?.matches(focusedEditor) ||
      (window.visualViewport?.scale ?? 1) > 1.01) return true
  return Array.from(main.querySelectorAll(editors)).some(visible)
}

function scrollableX(target: Element, main: HTMLElement): boolean {
  for(let el:Element|null=target; el&&el!==main; el=el.parentElement) {
    if (el.scrollWidth>el.clientWidth+1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true
  }
  return false
}

/** Passive touch-only recognition. Native scrolling, pinch and browser edge
 * gestures remain untouched; an in-progress edit always blocks a page swipe. */
export function installSectionSwipe(main: HTMLElement, navigate: (direction: Direction)=>void): ()=>void {
  let start: {id:number;x:number;y:number;time:number;scrollY:number} | undefined
  const reset=()=>{start=undefined}
  const onStart=(event:TouchEvent)=>{
    reset()
    if(event.touches.length!==1 || !window.matchMedia('(max-width: 839px)').matches) return
    const target=event.target
    if(!(target instanceof Element)||!main.contains(target)||target.closest(interactive)||blocked(main)||scrollableX(target,main))return
    const touch=event.touches[0]
    if(!touch || touch.clientX < EDGE || touch.clientX > document.documentElement.clientWidth-EDGE) return
    start={id:touch.identifier,x:touch.clientX,y:touch.clientY,time:performance.now(),scrollY:window.scrollY}
  }
  const onMove=(event:TouchEvent)=>{
    if(!start)return
    const touch=event.touches[0]
    if(event.touches.length!==1||!touch||touch.identifier!==start.id){reset();return}
    const dx=Math.abs(touch.clientX-start.x),dy=Math.abs(touch.clientY-start.y)
    if((dy>18&&dy>dx)||Math.abs(window.scrollY-start.scrollY)>10||performance.now()-start.time>MAX_DURATION)reset()
  }
  const onEnd=(event:TouchEvent)=>{
    const origin=start
    reset()
    if(!origin||event.touches.length!==0||Math.abs(window.scrollY-origin.scrollY)>10||blocked(main))return
    const touch=Array.from(event.changedTouches).find(item=>item.identifier===origin.id)
    if(!touch)return
    const direction=swipeDirection(touch.clientX-origin.x,touch.clientY-origin.y,performance.now()-origin.time)
    if(direction!==undefined)navigate(direction)
  }
  // Observe the entire document so a second finger outside main also cancels.
  const options={passive:true,capture:true} as const
  document.addEventListener('touchstart',onStart,options)
  document.addEventListener('touchmove',onMove,options)
  document.addEventListener('touchend',onEnd,options)
  document.addEventListener('touchcancel',reset,options)
  return ()=>{
    document.removeEventListener('touchstart',onStart,options)
    document.removeEventListener('touchmove',onMove,options)
    document.removeEventListener('touchend',onEnd,options)
    document.removeEventListener('touchcancel',reset,options)
  }
}
