import {useLayoutEffect,type RefObject} from 'react'

/** Anchor a top-layer menu in the *visual* viewport. On mobile the layout
 * viewport often does not shrink when the keyboard appears. */
function positionMenu(field: HTMLInputElement, panel: HTMLElement, reveal: boolean,respectCaption:boolean) {
  const vv=window.visualViewport
  const viewport={left:vv?.offsetLeft??0,top:vv?.offsetTop??0,width:vv?.width??window.innerWidth,height:vv?.height??window.innerHeight}
  const inset=8,gap=4
  const left=viewport.left+inset,right=viewport.left+viewport.width-inset
  const top=viewport.top+inset,bottom=viewport.top+viewport.height-inset
  let rect=field.getBoundingClientRect()
  if(reveal&&(rect.top<top||rect.bottom>bottom)){
    field.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
    rect=field.getBoundingClientRect()
    // Some browsers scroll against the layout viewport rather than the
    // shorter visual viewport. Correct any remaining vertical discrepancy
    // in the nearest scrollable ancestor (including a modal), then the page.
    let delta=rect.bottom>bottom?rect.bottom-bottom:rect.top<top?rect.top-top:0
    for(let ancestor=field.parentElement;delta&&ancestor&&ancestor!==document.body;ancestor=ancestor.parentElement){
      if(ancestor.scrollHeight>ancestor.clientHeight&&/auto|scroll/.test(getComputedStyle(ancestor).overflowY)){
        const previous=ancestor.scrollTop
        ancestor.scrollTop+=delta
        delta-=ancestor.scrollTop-previous
      }
      if(ancestor.matches('dialog[open]'))break
    }
    if(delta&&!field.closest('dialog[open]'))window.scrollBy({top:delta,behavior:'instant'})
    rect=field.getBoundingClientRect()
  }
  const below=Math.max(0,bottom-Math.max(top,rect.bottom+gap))
  // Free text labels remain readable even when the menu flips above the
  // input: the floating caption protrudes beyond the input border.
  const caption=respectCaption?field.parentElement?.querySelector('[data-mf-floating-caption]')?.getBoundingClientRect():undefined
  const aboveEdge=Math.min(rect.top,caption?.top??rect.top)-gap
  const above=Math.max(0,Math.min(bottom,aboveEdge)-top)
  const flip=below<Math.min(192,viewport.height*.42)&&above>below
  const available=flip?above:below
  // If browser has not yet scrolled a focused control into view, reserve
  // the visible region; the next viewport/scroll event reanchors it.
  const width=Math.min(rect.width,Math.max(0,right-left))
  const x=Math.max(left,Math.min(rect.left,right-width))
  panel.style.left=x+'px'
  panel.style.width=width+'px'
  panel.style.top=(flip?Math.min(bottom,aboveEdge):Math.max(top,Math.min(bottom,rect.bottom+gap)))+'px'
  panel.style.maxHeight=Math.max(0,Math.min(available,288))+'px'
  panel.dataset.side=flip?'above':'below'
  panel.toggleAttribute('data-compact',available<100)
  if(reveal){
    const list=panel.querySelector<HTMLElement>('[role=listbox]')
    const item=panel.querySelector<HTMLElement>('[role=option][data-active]')
    if(list&&item)keepActiveVisible(list,item)
  }
}

export function keepActiveVisible(viewport:HTMLElement,item:HTMLElement){
  const itemBox=item.getBoundingClientRect(),listBox=viewport.getBoundingClientRect()
  if(itemBox.top<listBox.top||itemBox.top>=listBox.bottom)viewport.scrollTop+=itemBox.top-listBox.top
  else if(itemBox.height<=listBox.height&&itemBox.bottom>listBox.bottom)viewport.scrollTop+=itemBox.bottom-listBox.bottom
}

export function useAnchoredListbox(expanded:boolean,input:RefObject<HTMLInputElement|null>,menu:RefObject<HTMLDivElement|null>,respectCaption=false){
  useLayoutEffect(()=>{
    if(!expanded||!input.current||!menu.current)return
    const field=input.current,panel=menu.current
    // Manual popover is a native top layer, including inside a modal dialog.
    // A fixed-position fallback works on older browsers with no Popover API.
    if(typeof panel.showPopover==='function')panel.showPopover()
    let frame=0,needsReveal=false
    const schedule=(reveal=false)=>{
      needsReveal||=reveal
      if(frame)return
      frame=requestAnimationFrame(()=>{frame=0;positionMenu(field,panel,needsReveal,respectCaption);needsReveal=false})
    }
    const resize=()=>schedule(true),scroll=()=>schedule()
    positionMenu(field,panel,true,respectCaption)
    const observer=new ResizeObserver(scroll)
    observer.observe(field)
    window.addEventListener('resize',resize)
    document.addEventListener('scroll',scroll,true)
    window.visualViewport?.addEventListener('resize',resize)
    window.visualViewport?.addEventListener('scroll',scroll)
    return ()=>{
      cancelAnimationFrame(frame);observer.disconnect()
      window.removeEventListener('resize',resize)
      document.removeEventListener('scroll',scroll,true)
      window.visualViewport?.removeEventListener('resize',resize)
      window.visualViewport?.removeEventListener('scroll',scroll)
      if(typeof panel.hidePopover==='function'&&panel.matches(':popover-open'))panel.hidePopover()
    }
  },[expanded,input,menu,respectCaption])
}
