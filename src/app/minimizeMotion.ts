// The real modal is closed synchronously by the operation registry. A decorative
// surface (no cloned user data, inputs, media, IDs or interactive elements) then
// follows its measured rectangle into the actual FAB above the unlocked page.
let cleanup:(()=>void)|undefined

export function cancelMinimizeMotion(){cleanup?.()}

export function minimizeMotion():()=>void{
  cancelMinimizeMotion()
  const focused=document.activeElement
  const dialog=(focused instanceof Element?focused.closest<HTMLDialogElement>('dialog[open]'):null)??[...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1)
  if(!dialog)return ()=>{}
  const rect=dialog.getBoundingClientRect(),computed=getComputedStyle(dialog)
  const origin={left:rect.left,top:rect.top,width:rect.width,height:rect.height,radius:computed.borderRadius}
  const preferred=window.matchMedia('(prefers-reduced-motion: reduce)')
  // Run after registry synchronous suspension and React rendering of the FAB.
  return ()=>{
    let frame=0,ghost:HTMLDivElement|undefined,animation:Animation|undefined,observer:MutationObserver|undefined
    let timeout=0
    const dispose=()=>{
      cancelAnimationFrame(frame);clearTimeout(timeout);animation?.cancel();observer?.disconnect();ghost?.remove()
      preferred.removeEventListener('change',dispose)
      if(cleanup===dispose)cleanup=undefined
    }
    cleanup=dispose
    preferred.addEventListener('change',dispose)
    frame=requestAnimationFrame(()=>{
      const fab=document.querySelector<HTMLElement>('[data-operation-fab-trigger]')
      if(!fab||!fab.isConnected||document.querySelector('dialog[open]')){dispose();return}
      fab.focus({preventScroll:true})
      const target=fab.getBoundingClientRect()
      if(preferred.matches||!origin.width||!origin.height||!target.width||!target.height||!HTMLElement.prototype.animate){dispose();return}
      const dx=target.left+target.width/2-origin.left-origin.width/2,dy=target.top+target.height/2-origin.top-origin.height/2
      ghost=document.createElement('div')
      ghost.dataset.minimizeMotion=''
      ghost.setAttribute('aria-hidden','true')
      ghost.inert=true
      Object.assign(ghost.style,{
        position:'fixed',pointerEvents:'none',zIndex:'1000',left:`${origin.left}px`,top:`${origin.top}px`,width:`${origin.width}px`,height:`${origin.height}px`,
        background:'var(--surface)',border:'var(--stroke-hairline) solid var(--outline-variant)',borderRadius:origin.radius,boxShadow:'var(--shadow-2)',transformOrigin:'center',boxSizing:'border-box',overflow:'hidden',
      })
      // Abstract header and two lines echo a dialog without duplicating data.
      for(const [width,height] of [['36%','12px'],['78%','8px'],['56%','8px']]){
        const line=document.createElement('div')
        Object.assign(line.style,{height,width,background:'var(--surface-container)',borderRadius:'var(--radius-card)',margin:'var(--space-4)'})
        ghost.append(line)
      }
      document.body.append(ghost)
      animation=ghost.animate([
        {transform:'translate(0, 0) scale(1)',opacity:1},
        {transform:`translate(${dx}px,${dy}px) scale(${target.width/origin.width},${target.height/origin.height})`,opacity:0.12,borderRadius:getComputedStyle(fab).borderRadius},
      ],{duration:300,easing:'cubic-bezier(.25,.05,.1,1)',fill:'forwards'})
      animation.onfinish=dispose
      // Cancel immediately on reopening a dialog or a disappearing destination.
      observer=new MutationObserver(()=>{if(!fab.isConnected||document.querySelector('dialog[open]'))dispose()})
      observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})
      timeout=window.setTimeout(dispose,400)
    })
  }
}
