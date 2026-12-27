import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SearchSelect, type SearchOption } from '../../src/ui/SearchSelect'
import '../../src/styles.css'

const options: SearchOption[] = [
  {value:'',label:'Выберите ингредиент'},
  {value:'beet',label:'Свёкла свежая',keywords:['буряк'],group:'Предложенные варианты'},
  {value:'buckwheat',label:'Гречневая крупа',keywords:['ядрица','гречка'],group:'Предложенные варианты'},
  {value:'milk',label:'Молоко пастеризованное (очень длинное наименование упаковки производителя)',keywords:['молочный продукт','пастеризация'],group:'Все ингредиенты'},
  {value:'beet',label:'Свёкла свежая',group:'Все ингредиенты'},
  ...Array.from({length:150},(_,i)=>({value:'v'+i,label:'Ингредиент номер '+i,keywords:['тест'],group:'Все ингредиенты'})),
]
function Harness(){
  const [value,setValue]=useState('beet')
  const [enabled,setEnabled]=useState(true)
  const [saved,setSaved]=useState('')
  const [submits,setSubmits]=useState(0)
  const modal=useRef<HTMLDialogElement>(null)
  return <main style={{padding:16,maxWidth:420,margin:'auto',display:'grid',gap:12}}>
    <form style={{display:'grid',gap:12,minWidth:0}} onSubmit={e=>{e.preventDefault();setSubmits(n=>n+1);setSaved(String(new FormData(e.currentTarget).get('ingredient')))}} >
      <SearchSelect label="Ингредиент" id="ingredient-trigger" name="ingredient" required value={value} options={options} disabled={!enabled} onChange={setValue} error={!value?'Выберите ингредиент.':undefined}/>
      <SearchSelect label="Пустой каталог" value="" options={[]} onChange={()=>{throw new Error('Unexpected empty choice')}} />
      <label>Заметка <input name="note" defaultValue="Черновик" style={{width:'100%',minWidth:0}}/></label>
      <button type="submit">Сохранить</button>
    </form>
    <button onClick={()=>setEnabled(old=>!old)}>Переключить доступность</button>
    <button onClick={()=>modal.current?.showModal()}>Открыть диалог</button>
    <dialog aria-label="Диалог выбора" ref={modal}><SearchSelect label="В диалоге" value={value} options={options} onChange={setValue}/></dialog>
    <output data-testid="current">{value}</output><output data-testid="saved">{saved}</output><output data-testid="submits">{submits}</output>
  </main>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Harness/></StrictMode>)
