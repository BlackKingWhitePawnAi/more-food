import {beginDiagnostic} from '../../infrastructure/diagnostics/journal'
import {useRef,useState} from 'react'
import {Button,Field} from '../../ui/components'
import {useNotify} from '../../ui/notify'

// The public installation URL is fixed; never derive it from the active route,
// URL parameters, or a development origin which may be inaccessible to others.
export const PUBLIC_APP_URL='https://blackkingwhitepawnai.github.io/more-food/'

export function ShareApp(){
 const notify=useNotify()
 const pending=useRef(false)
 const [busy,setBusy]=useState(false)
 const [manual,setManual]=useState(false)
 async function share(){
  if(pending.current)return
  const finish=beginDiagnostic('sharing','shareApp')
  pending.current=true;setBusy(true);setManual(false)
  try{
   if(typeof navigator.share==='function'){
    try{
     await navigator.share({title:'More Food',url:PUBLIC_APP_URL});finish('success')
     return
    }catch(error){
     if(error instanceof DOMException&&error.name==='AbortError'){finish('cancelled','aborted');return}
    }
   }
   try{
    await navigator.clipboard.writeText(PUBLIC_APP_URL)
    finish('success');notify('Ссылка на приложение скопирована.')
   }catch{
    finish('error','unavailable');setManual(true)
    notify('Не удалось скопировать ссылку. Скопируйте её вручную.','info')
   }
  }finally{
   pending.current=false;setBusy(false)
  }
 }
 return <>
  <Button variant="tonal" icon="share" disabled={busy} onClick={()=>void share()}>Поделиться приложением</Button>
  {manual&&<Field label="Ссылка на приложение"><input type="url" readOnly value={PUBLIC_APP_URL} onFocus={event=>event.currentTarget.select()}/></Field>}
 </>
}
