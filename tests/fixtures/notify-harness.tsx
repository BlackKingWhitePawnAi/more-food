import { createRoot } from 'react-dom/client'
import { useRef } from 'react'
import { NotifyProvider,useNotify } from '../../src/ui/notify'
import { Button,Field } from '../../src/ui/components'
import '../../src/styles.css'

function Harness(){
  const notify=useNotify()
  const top=useRef<HTMLDialogElement>(null)
  const bottom=useRef<HTMLDialogElement>(null)
  const nonmodal=useRef<HTMLDialogElement>(null)
  return <>
    <Button onClick={()=>{notify('A','error');notify('B','info');notify('C','success')}}>Три уведомления</Button>
    <Button onClick={()=>notify('D','error')}>Ещё уведомление</Button>
    <Button onClick={()=>{notify('A','error');notify('D','error');notify('D','error')}}>Повторить</Button>
    <Button onClick={()=>notify('Длинное сообщение '.repeat(24),'error')}>Длинное уведомление</Button>
    <Button onClick={()=>notify('Сбой','error',{label:'Сообщить',icon:'edit',onSelect:()=>notify('Отчёт открыт','info')})}>Ошибка с действием</Button>
    <Button onClick={()=>notify('Технический сбой','error',{label:'Открыть отчёт',icon:'edit',onSelect:()=>top.current?.showModal(),dismissOnSelect:true})}>Ошибка отчёта</Button>
    <Button onClick={()=>notify('Съедено: 1 порц.','success',{label:'Отменить',icon:'undo',dismissOnSelect:true,onSelect:()=>notify('Запись отменена','info')})}>Употребить порцию</Button>
    <Button onClick={()=>notify('Успех','success')}>Показать успех</Button>
    <Button onClick={()=>notify('Информация','info')}>Показать информацию</Button>
    <Button onClick={()=>{notify('Первый сбой','error');notify('Второй сбой','error');notify('Третий сбой','error')}}>Три ошибки</Button>
    <Button onClick={()=>bottom.current?.showModal()}>Открыть нижний</Button>
    <Button onClick={()=>nonmodal.current?.show()}>Открыть немодальный</Button>
    <Field label="Точное поле" hint="Подсказка" error="Проверьте значение"><input defaultValue="?" /></Field>
    {/* Top dialog is intentionally FIRST in DOM; open it SECOND. */}
    <dialog ref={top} aria-label="Верхний" style={{height:260,width:300,overflow:'auto',padding:16}}>
      <Button onClick={()=>notify('Ошибка','error')}>Показать ошибку</Button>
      <div style={{height:520}}>Длинное содержимое</div>
      <Button onClick={()=>top.current?.close()}>Закрыть верхний</Button>
    </dialog>
    <dialog ref={bottom} aria-label="Нижний">
      <Button onClick={()=>top.current?.showModal()}>Открыть верхний</Button>
      <Button onClick={()=>bottom.current?.close()}>Закрыть нижний</Button>
    </dialog>
    <dialog ref={nonmodal} aria-label="Немодальный">
      <Button onClick={()=>nonmodal.current?.close()}>Закрыть немодальный</Button>
    </dialog>
  </>
}
createRoot(document.getElementById('root')!).render(<NotifyProvider><Harness/></NotifyProvider>)
