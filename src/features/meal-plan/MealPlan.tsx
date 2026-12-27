import { RequiredText } from '../../ui/RequiredText'
import { clearFieldError, markFieldError, validateRequiredFields } from '../../ui/formValidation'
import { useNotify } from '../../ui/notify'
import { useState, type KeyboardEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addDays, buildDemand, isLocalDate, type IngredientDemand, type Weekday } from '../../domain/forecast'
import { calculateConsumption, type NutritionTotals } from '../../domain/nutrition'
import { recipes } from '../../infrastructure/recipes/repository'
import { planning } from '../../infrastructure/planning/repository'
import { catalogue } from '../../infrastructure/catalogue/repository'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { MealPlanRecord } from '../../infrastructure/planning/types'
import { displayDate, fmt, quantityText, useAction, useCurrentLocalDate, weekdays } from '../planning/common'
import styles from '../planning/Planning.module.css'
import { Badge, Button, Card, IconButton } from '../../ui/components'
import { Icon, recipeCategoryIcons } from '../../app/Icon'
import { recipeCategoryLabels, type RecipeCategory } from '../../domain/recipes'
import { SearchSelect } from '../../ui/SearchSelect'
import { calendarSpan, calendarTitle, fullCalendarDate, shiftCalendarDate, shiftDay, type CalendarPeriod } from '../planning/calendar'
const mealNames={date:'дату',cookServings:'число порций приготовления',eatServings:'число съедаемых порций',repeatEnd:'последнюю дату повторения',batchId:'партию',eatDate:'дату употребления',eatCount:'число порций',copyDate:'дату копии',moveDate:'новую дату',batchExpiry:'срок хранения'}
function mealFieldError(form:HTMLFormElement,message:string,name:string){
  const target=form.elements.namedItem(name)
  if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
  return false
}
const labelStatus=(m:MealPlanRecord,today:string)=>m.status==='skipped'?'Пропущено':m.status==='cooked'?(m.cookServings>0?'Приготовлено':'Съедено'):m.date<today?'Просрочено':'Запланировано'
function MealStatus({meal,today}:{meal:MealPlanRecord;today:string}){
  const overdue=meal.status==='planned'&&meal.date<today
  return <Badge tone={meal.status==='cooked'?'success':overdue?'info':'neutral'} icon={meal.status==='cooked'?'check':overdue?'error':meal.status==='skipped'?'close':'meal-plan'}>{labelStatus(meal,today)}</Badge>
}
function RecipeCategoryBadge({category}:{category?:RecipeCategory}){
  return category?<div className={styles.categoryRow}><Badge icon={recipeCategoryIcons[category]}>{recipeCategoryLabels[category]}</Badge></div>:null
}
function EventSource({source,selected}:{source:MealPlanRecord|undefined;selected:string}){
  if(!source)return <p className={styles.error}>Исходное событие больше не найдено. Закройте форму и выберите событие заново.</p>
  return <div className={styles.panel} data-testid="event-source"><strong>{source.snapshot.title}</strong><RecipeCategoryBadge category={source.snapshot.category}/><small>Исходная плановая дата: {fullCalendarDate(source.date)}</small>
    {source.date!==selected&&<p className={styles.muted}>В календаре выбран другой день. Форма продолжает редактировать указанное исходное событие.</p>}
    {source.status!=='planned'&&<p className={styles.error}>Исходное событие больше не запланировано. Закройте форму и выберите другое событие.</p>}
  </div>
}
function UnallocatedIngredients({meal,ingredients,products,busy,onAssign}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];busy:boolean;
  onAssign:(ingredientId:string,productId:string)=>void
}){
  const [choices,setChoices]=useState<Record<string,string>>({})
  const notify=useNotify()
  const ids=[...new Set(meal.snapshot.items.filter(item=>!item.productId).map(item=>item.ingredientId))]
  if(!ids.length)return null
  let ingredientDemand:IngredientDemand[]=[]
  try {ingredientDemand=buildDemand({start:meal.date,end:meal.date,products:[],stock:[],meals:[meal]}).ingredientDemand} catch { /* Invalid/overflowing aggregate: show unresolved quantity, never invent it. */ }
  return <section className={styles.panel} aria-label="Ингредиенты без выбранного товара" data-no-swipe={ids.some(id=>Boolean(choices[id]))||busy||undefined}>
    <div className={styles.headerRow}><h3>Товары для приготовления</h3><Badge tone="info" icon="info">Без товара: {ids.length}</Badge></div>
    <p className={styles.muted}>План и КБЖУ уже сохранены. Выберите товары перед фактическим списанием запасов.</p>
    {ids.map(id=>{
      const ingredient=ingredients.find(i=>i.id===id),name=ingredient?.name??id
      const options=products.filter(p=>p.ingredientId===id)
      const qty=ingredientDemand.filter(row=>row.ingredientId===id).map(row=>quantityText(row.quantity,row.unit)).join(' + ')||'Количество не определено'
      const choice=choices[id]??''
      return <div className={styles.panel} key={id}>
        <strong>{name} · {qty}</strong>
        {options.length>0?<><label><RequiredText>Товар для {name}</RequiredText><select required value={choice} onChange={e=>{const panel=e.currentTarget.closest('section');if(panel)clearFieldError(panel,e.currentTarget);setChoices(old=>({...old,[id]:e.target.value}))}}><option value="">Выберите товар</option>{options.map(p=><option key={p.id} value={p.id}>{[p.name,p.brand,p.purchaseMode==='packaged'&&p.packageQty?quantityText(p.packageQty,p.packageUnit):''].filter(Boolean).join(' · ')}</option>)}</select></label>
          <Button variant="tonal" icon="check" disabled={busy} onClick={event=>{
            if(!options.some(p=>p.id===choice)){
              const panel=event.currentTarget.parentElement,select=panel?.querySelector('select')
              if(panel&&select)markFieldError(panel,select,'Выберите товар для ингредиента.')
              notify('Выберите товар для ингредиента.','error');return
            }
            onAssign(id,choice)
          }}>Выбрать товар</Button></>:<p className={styles.muted}>В каталоге пока нет товаров для этого ингредиента. Добавьте товар в разделе «Продукты» и вернитесь к этому приготовлению.</p>}
      </div>
    })}
  </section>
}
function totalsText(t: NutritionTotals){return ([['kcal','ккал'],['proteinG','Б'],['fatG','Ж'],['carbsG','У']] as const).map(([k,label])=>`${label}: ${t[k].status==='unknown'?'—':fmt(t[k].known)+(t[k].status==='partial'?' + ?':'')+(t[k].estimated?' ≈':'')}`).join(' · ')}
function totals(meals:MealPlanRecord[]){const result=calculateConsumption(meals.map(m=>({perServing:m.snapshot.perServing,consumedServings:m.eatServings})));return result.ok?totalsText(result.value):'Неполный расчёт'}
export function MealPlan(){
  const today=useCurrentLocalDate();const [selected,setSelected]=useState(today),[period,setPeriod]=useState<CalendarPeriod>('month'),[recipeId,setRecipeId]=useState(''),[date,setDate]=useState(today),[cook,setCook]=useState('2'),[eat,setEat]=useState('2'),[slot,setSlot]=useState(''),[repeat,setRepeat]=useState(false),[repeatEnd,setRepeatEnd]=useState(addDays(today,6)),[repeatDays,setRepeatDays]=useState<Weekday[]>([1,2,3,4,5,6,7]),[batchId,setBatchId]=useState(''),[eatDate,setEatDate]=useState(today),[eatCount,setEatCount]=useState('1'),[moveId,setMoveId]=useState(''),[moveDate,setMoveDate]=useState(today),[copyId,setCopyId]=useState(''),[copyDate,setCopyDate]=useState(today),[expiryDrafts,setExpiryDrafts]=useState<Record<string,string>>({})
  const [composer,setComposer]=useState<'cook'|'eat'|null>(null)
  const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),products=useLiveQuery(()=>catalogue.products(),[],[])
  const list=useLiveQuery(()=>recipes.list(),[],[]),meals=useLiveQuery(()=>planning.meals(),[],[]),batches=useLiveQuery(()=>planning.batches(),[],[]),a=useAction()
  const ingredientsById=new Map(ingredients.map(i=>[i.id,i]))
  const selectedRecipe=list.find(r=>r.id===recipeId)
  const recipeOptions=list.map(r=>({
    value:r.id,label:r.title,
    keywords:[...r.items.flatMap(item=>{const ingredient=ingredientsById.get(item.ingredientId);return ingredient?[ingredient.name,...ingredient.aliases]:[]}),...(r.category?[recipeCategoryLabels[r.category]]:[])],
    group:r.category?recipeCategoryLabels[r.category]:undefined,
  }))
  const available=[...meals.filter(m=>m.status==='planned'&&m.cookServings>m.eatServings).map(m=>({id:m.id,label:`${m.snapshot.title} · ${displayDate(m.date)} · ${fmt(m.cookServings-m.eatServings)} порц. (план)`})),...batches.filter(b=>b.remainingServings>0&&(!b.expiresOn||b.expiresOn>=eatDate)).map(b=>({id:b.id,label:`${b.snapshot.title} · ${displayDate(b.cookedDate)} · ${fmt(b.remainingServings)} порц. (готово)`}))]
  const calendar=calendarSpan(selected,period)
  const visible=meals.filter(m=>m.date>=calendar.start&&m.date<=calendar.end)
  const planned=visible.filter(m=>m.status==='planned')
  const actual=meals.filter(m=>m.status==='cooked'&&(m.actualDate??m.date)>=calendar.start&&(m.actualDate??m.date)<=calendar.end)
  const overdue=meals.filter(m=>m.status==='planned'&&m.date<today)
  const forDate=(day:string)=>meals.filter(m=>m.date===day||m.status==='cooked'&&(m.actualDate??m.date)===day)
  const entries=forDate(selected),dayActual=actual.filter(m=>(m.actualDate??m.date)===selected)
  const copySource=meals.find(m=>m.id===copyId),moveSource=meals.find(m=>m.id===moveId)
  function chooseDate(day:string){
    if(!isLocalDate(day))return
    setSelected(day)
    // A selected-day change never changes an open form's explicit date or draft.
  }
  function openComposer(kind:'cook'|'eat'){
    if(composer===kind){setComposer(null);return}
    if(kind==='cook'){setDate(selected);setRepeatEnd(shiftDay(selected,6))}
    else setEatDate(selected)
    setComposer(kind)
  }
  function calendarKey(event:KeyboardEvent<HTMLButtonElement>,day:string){
    let target:string|undefined
    if(event.key==='ArrowLeft')target=shiftDay(day,-1)
    else if(event.key==='ArrowRight')target=shiftDay(day,1)
    else if(event.key==='ArrowUp')target=shiftDay(day,-7)
    else if(event.key==='ArrowDown')target=shiftDay(day,7)
    else if(event.key==='Home')target=calendar.start
    else if(event.key==='End')target=calendar.end
    else if(event.key==='PageUp')target=shiftCalendarDate(day,period,-1)
    else if(event.key==='PageDown')target=shiftCalendarDate(day,period,1)
    if(!target)return
    event.preventDefault();chooseDate(target)
    requestAnimationFrame(()=>document.querySelector<HTMLElement>(`[data-calendar-day="${target}"]`)?.focus())
  }
  // Expiry values live in state even when a different day is selected. Never
  // discard an unsaved change by a section gesture.
  const hasExpiryDraft=Object.entries(expiryDrafts).some(([id,value])=>{
    const batch=batches.find(item=>item.id===id&&item.remainingServings>0)
    if(batch)return value!==(batch.expiresOn??'')
    return Boolean(value&&meals.some(item=>item.id===id&&item.status==='planned'))
  })
  return <section className={styles.screen} aria-label="Календарь рациона" aria-busy={a.busy} data-no-swipe={hasExpiryDraft||a.busy||undefined}>
    <Card className={styles.card}>
      <div className={styles.headerRow}><div className={styles.headingGroup}><Icon name="meal-plan"/><h2>Календарь</h2></div>{overdue.length>0&&<Badge tone="info" icon="error">Прошло без подтверждения: {fmt(overdue.length)}</Badge>}</div>
      <div className={styles.monthNav}><IconButton icon="chevron" label={period==='month'?'Предыдущий месяц':'Предыдущая неделя'} className={styles.previous} onClick={()=>chooseDate(shiftCalendarDate(selected,period,-1))}/><h3 data-testid="calendar-title" aria-live="polite">{calendarTitle(selected,period)}</h3><IconButton icon="chevron" label={period==='month'?'Следующий месяц':'Следующая неделя'} onClick={()=>chooseDate(shiftCalendarDate(selected,period,1))}/></div>
      <div className={styles.calendarTools}><label>Выбранная дата<input type="date" value={selected} onChange={e=>chooseDate(e.target.value)}/></label><label>Вид<select value={period} onChange={e=>setPeriod(e.target.value as CalendarPeriod)}><option value="month">Месяц</option><option value="week">Неделя</option></select></label><Button variant="tonal" className={styles.todayButton} onClick={()=>chooseDate(today)}>Сегодня</Button></div>
      <div className={styles.calendarGrid} role="group" aria-label={period==='month'?'Календарь месяца':'Календарь недели'}>
        {weekdays.map(d=><span key={d.id} className={styles.calendarWeekday}>{d.label}</span>)}
        {calendar.cells.map((day,index)=>{
          if(!day)return <span aria-hidden="true" key={'blank-'+index} className={styles.calendarBlank}/>
          const events=forDate(day),p=events.filter(m=>m.status==='planned').length,c=events.filter(m=>m.status==='cooked'&&(m.actualDate??m.date)===day).length,s=events.filter(m=>m.status==='skipped').length,h=events.filter(m=>m.status==='cooked'&&(m.actualDate??m.date)!==day).length
          const count=p+c+s
          return <button type="button" key={day} data-calendar-day={day} aria-label={fullCalendarDate(day)+(count||h?` · Блюд: ${count}; план: ${p}; подтверждено: ${c}; пропущено: ${s}`+(h?`; факт в другой день: ${h}`:''):' · Нет блюд')} aria-current={day===today?'date':undefined} aria-pressed={day===selected} tabIndex={day===selected?0:-1} className={styles.calendarDate} onClick={()=>chooseDate(day)} onKeyDown={e=>calendarKey(e,day)}>
            <span className={styles.dateNumber}>{Number(day.slice(-2))}</span><span className={styles.dateMarks} aria-hidden="true">{p>0&&<span className={styles.plannedMark}>П{p}</span>}{c>0&&<span className={styles.cookedMark}>✓{c}</span>}{s>0&&<span className={styles.skippedMark}>×{s}</span>}{h>0&&<span className={styles.skippedMark}>↗{h}</span>}</span>
          </button>
        })}
      </div>
      <p className={styles.calendarLegend}><span>П — план</span><span>✓ — подтверждено</span><span>× — пропущено</span><span>Подчёркнуто: сегодня</span>{visible.some(m=>m.status==='cooked'&&m.actualDate&&m.actualDate!==m.date)&&<span>↗ — факт в другой день</span>}</p>
      <div className={styles.composerActions}><Button icon="add" variant={composer==='cook'?'tonal':'primary'} aria-label="Запланировать приготовление" aria-expanded={composer==='cook'} onClick={()=>openComposer('cook')}>Готовить</Button><Button icon="recipes" variant="secondary" aria-label="Запланировать съесть готовую порцию" aria-expanded={composer==='eat'} onClick={()=>openComposer('eat')}>Съесть</Button></div>
      <details className={styles.nutritionDetails}><summary>КБЖУ за период <span className={styles.muted}>План: {planned.length} · факт: {actual.length}</span></summary><div className={styles.nutritionSummary}><div className={styles.metric}><span className={styles.metricLabel}>КБЖУ по плану</span><strong>{totals(planned)}</strong><small>Событий: {planned.length}</small></div><div className={styles.metric}><span className={styles.metricLabel}>КБЖУ фактически</span><strong>{totals(actual)}</strong><small>Подтверждено: {actual.length}</small></div></div></details>
    </Card>

    {composer==='cook'&&<Card className={styles.card}><div className={styles.headerRow}><h2>Новое приготовление</h2><IconButton icon="close" label="Закрыть форму приготовления" onClick={()=>setComposer(null)}/></div>{!list.length&&<p>Сначала добавьте рецепт в разделе «Рецепты». План можно создать из ингредиентов без выбранных товаров.</p>}
    <form className={styles.screen} noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget,recipe=selectedRecipe
      if(!recipe){
        validateRequiredFields(form,{names:mealNames,focus:false})
        const target=form.querySelector<HTMLElement>('#planning-recipe-field')
        a.fail('Выберите рецепт.',form,target??undefined);return
      }
      if(!a.validate(form,mealNames))return
      if(Number(eat)>Number(cook)){a.fail('Съедаемые порции не могут превышать приготовленные.',form,form.elements.namedItem('eatServings') as HTMLElement);return}
      if(repeat&&!repeatDays.length){a.fail('Выберите дни повторения.',form,form.querySelector<HTMLElement>('#repeat-days-group')??undefined);return}
      void a.run(async()=>{const rows=await planning.scheduleCooking({id:crypto.randomUUID(),recipe,date,cookServings:Number(cook),eatServings:Number(eat),slot:slot.trim()||undefined,...(repeat?{repeat:{end:repeatEnd,days:repeatDays}}:{})});setComposer(null);setSelected(rows[0]?.date??date)},'Приготовление добавлено в календарь.',message=>{
        if(/повторени|подходящих дат/i.test(message))return mealFieldError(form,message,'repeatEnd')
        else if(/порци/i.test(message))return mealFieldError(form,message,'cookServings')
        else if(/календарную дату/i.test(message))return mealFieldError(form,message,'date')
      })
    }}>
      {date&&date!==selected&&<div className={styles.warning}><p>Форма сохраняет дату {displayDate(date)}. В календаре выбрана другая дата.</p><Button variant="tonal" onClick={()=>{setDate(selected);setRepeatEnd(shiftDay(selected,6))}}>Использовать выбранную дату</Button></div>}
      <SearchSelect id="planning-recipe-field" label="Рецепт" placeholder="Выберите рецепт" required options={recipeOptions} value={recipeId} disabled={a.busy} error={recipeId&&!selectedRecipe?'Рецепт больше недоступен. Выберите другой рецепт.':undefined} onChange={id=>{const r=list.find(x=>x.id===id);if(r){const target=document.getElementById('planning-recipe-field'),form=target?.closest('form');if(form&&target)clearFieldError(form,target);setRecipeId(id);setCook(String(r.servings));setEat(String(r.servings))}}}/>
      <RecipeCategoryBadge category={selectedRecipe?.category}/>
      <div className={styles.grid}><label><RequiredText>Дата</RequiredText><input name="date" required type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label><RequiredText>Приготовить порций</RequiredText><input name="cookServings" required type="number" min="0.001" step="0.001" value={cook} onChange={e=>setCook(e.target.value)}/></label><label><RequiredText>Съесть в этот день</RequiredText><input name="eatServings" required type="number" min="0" step="0.001" value={eat} onChange={e=>setEat(e.target.value)}/></label><label>Приём пищи (необязательно)<input value={slot} onChange={e=>setSlot(e.target.value)}/></label></div>
      <label className={styles.check}><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> Повторять как новое приготовление</label>
      {repeat&&<fieldset><legend>Повторение до даты</legend><label><RequiredText>Последняя дата</RequiredText><input name="repeatEnd" type="date" min={date} max={date?addDays(date,30):undefined} required value={repeatEnd} onChange={e=>setRepeatEnd(e.target.value)}/></label><RequiredText>Дни повторения</RequiredText><div id="repeat-days-group" role="group" aria-label="Дни повторения" className={styles.weekdays}>{weekdays.map(d=><label key={d.id} className={styles.check}><input type="checkbox" checked={repeatDays.includes(d.id)} onChange={e=>setRepeatDays(old=>e.target.checked?[...old,d.id]:old.filter(x=>x!==d.id))}/>{d.label}</label>)}</div></fieldset>}
      <Button icon="add" disabled={a.busy} type="submit">Добавить приготовление</Button>
    </form></Card>}
    {composer==='eat'&&<Card className={styles.card}><div className={styles.headerRow}><h2>Готовая порция</h2><IconButton icon="close" label="Закрыть форму употребления" onClick={()=>setComposer(null)}/></div><p className={styles.muted}>Сырьё не списывается повторно.</p><form className={styles.screen} noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;void a.run(async()=>{await planning.scheduleEating({id:crypto.randomUUID(),batchId,date:eatDate,servings:Number(eatCount)});setComposer(null);setSelected(eatDate)},'Употребление порции добавлено.',message=>{
      if(/порци/i.test(message))return mealFieldError(form,message,'eatCount')
      else if(/дата/i.test(message))return mealFieldError(form,message,'eatDate')
      else if(/партия.*недоступ/i.test(message))return mealFieldError(form,message,'batchId')
    })}}>{eatDate&&eatDate!==selected&&<div className={styles.warning}><p>Форма сохраняет дату {displayDate(eatDate)}. В календаре выбрана другая дата.</p><Button variant="tonal" onClick={()=>setEatDate(selected)}>Использовать выбранную дату</Button></div>}<label><RequiredText>Партия</RequiredText><select name="batchId" required value={batchId} onChange={e=>setBatchId(e.target.value)}><option value="">Выберите партию</option>{available.map(b=><option key={b.id} value={b.id}>{b.label}</option>)}</select></label><div className={styles.grid}><label><RequiredText>Дата</RequiredText><input name="eatDate" required type="date" value={eatDate} onChange={e=>setEatDate(e.target.value)}/></label><label><RequiredText>Порций</RequiredText><input name="eatCount" required type="number" min="0.001" step="0.001" value={eatCount} onChange={e=>setEatCount(e.target.value)}/></label></div><Button icon="add" disabled={a.busy} type="submit">Добавить употребление</Button></form></Card>}

    {a.error&&<p className={styles.error}>{a.error}</p>}
    <Card className={`${styles.card} ${styles.day} ${selected===today?styles.today:''}`} aria-label="Блюда выбранной даты">
      <div className={styles.headerRow}><h3>{fullCalendarDate(selected)}</h3>{selected===today&&<Badge tone="success">Сегодня</Badge>}</div>
      <small>Факт: {totals(dayActual)}</small>{entries.length===0?<p className={styles.emptyState}>Нет блюд на выбранную дату. Добавьте приготовление или готовую порцию кнопками выше.</p>:<><small>План: {totals(entries.filter(m=>m.status==='planned'))}</small><ul className={styles.list}>{entries.map(m=><li key={m.id}><div className={styles.headerRow}><strong className={styles.itemTitle}>{m.snapshot.title}</strong><MealStatus meal={m} today={today}/></div><RecipeCategoryBadge category={m.snapshot.category}/>{m.status==='cooked'&&m.actualDate&&m.actualDate!==m.date&&<small className={styles.muted}>По плану: {displayDate(m.date)} · факт: {displayDate(m.actualDate)}</small>}<small>{m.slot&&`${m.slot} · `}{m.cookServings?`Приготовить: ${fmt(m.cookServings)} · `:''}Съесть: {fmt(m.eatServings)} порц.</small>{m.status==='planned'&&m.cookServings===0&&batches.some(b=>b.id===m.batchId&&b.expiresOn&&b.expiresOn<m.date)&&<p role="status" className={styles.error}>На плановую дату партия просрочена. Перенесите или пропустите употребление.</p>}{m.status==='planned'&&m.cookServings>0&&m.cookServings>m.eatServings&&<label>Срок хранения после приготовления (необязательно)<input aria-label={`Годен до для ${m.snapshot.title} ${displayDate(m.date)}`} type="date" min={today} value={expiryDrafts[m.id]??''} onChange={e=>{const row=e.currentTarget.closest('li');if(row)a.refresh(row,e.currentTarget);setExpiryDrafts(old=>({...old,[m.id]:e.target.value}))}}/></label>}{m.status==='planned'&&m.cookServings>0&&<UnallocatedIngredients meal={m} ingredients={ingredients} products={products} busy={a.busy} onAssign={(ingredientId,productId)=>{void a.run(()=>planning.assignProduct({mealId:m.id,ingredientId,productId}),'Товар выбран для приготовления. КБЖУ не изменены.')}}/>}{m.status==='planned'&&<div className={styles.actions}><Button className={styles.compactButton} icon="check" type="button" disabled={a.busy} onClick={event=>{
      const row=event.currentTarget.closest('li'),expiry=row?.querySelector<HTMLInputElement>('input[type=date]')
      if(row&&expiry&&!expiry.validity.valid){a.fail('Срок хранения не может быть раньше приготовления.',row,expiry);return}
      void a.run(()=>planning.markCooked(m.id,today,m.cookServings?expiryDrafts[m.id]||undefined:undefined),m.cookServings?'Приготовление подтверждено; сырьё списано.':'Употребление подтверждено.')
    }}>{m.cookServings?'Приготовлено':'Съедено'}</Button><Button variant="text" className={styles.compactButton} icon="close" disabled={a.busy} onClick={()=>void a.run(()=>planning.skipMeal(m.id),'Событие пропущено.')}>Пропустить</Button><Button variant="text" className={styles.compactButton} icon="meal-plan" onClick={()=>{setMoveId(m.id);setMoveDate(m.date);setCopyId('');requestAnimationFrame(()=>document.getElementById('calendar-event-edit')?.scrollIntoView({block:'center'}))}}>Перенести</Button><Button variant="text" className={styles.compactButton} icon="repeat" onClick={()=>{setCopyId(m.id);setCopyDate(shiftDay(m.date,1));setMoveId('');requestAnimationFrame(()=>document.getElementById('calendar-event-edit')?.scrollIntoView({block:'center'}))}}>Копировать</Button></div>}
</li>)}</ul></>}</Card>
    {copyId&&<form className={styles.panel} id="calendar-event-edit" aria-labelledby="copy-event-title" noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;if(copySource?.status!=='planned')return;void a.run(async()=>{await planning.copyMeal({sourceId:copyId,id:crypto.randomUUID(),date:copyDate});setCopyId('');setSelected(copyDate)},'Копия добавлена в календарь.',message=>{if(/дата|порци|партия/i.test(message))return mealFieldError(form,message,'copyDate')})}}><h2 id="copy-event-title">Копировать событие</h2><EventSource source={copySource} selected={selected}/><p className={styles.muted}>Состав блюда не меняется. Копия приготовления создаст отдельную готовку, а копия готовой порции использует дополнительные порции той же партии.</p><label><RequiredText>Дата копии</RequiredText><input name="copyDate" required type="date" value={copyDate} onChange={e=>setCopyDate(e.target.value)}/></label><div className={styles.actions}><Button icon="check" disabled={a.busy||copySource?.status!=='planned'} type="submit">Создать копию</Button><Button variant="text" onClick={()=>setCopyId('')}>Отмена</Button></div></form>}
    {moveId&&<form className={styles.panel} id="calendar-event-edit" aria-labelledby="move-event-title" noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;if(moveSource?.status!=='planned')return;void a.run(async()=>{await planning.moveMeal(moveId,moveDate);setMoveId('');setSelected(moveDate)},'Дата перенесена.',message=>{if(/дата|партия|приготовлен/i.test(message))return mealFieldError(form,message,'moveDate')})}}><h2 id="move-event-title">Перенести событие</h2><EventSource source={moveSource} selected={selected}/><label><RequiredText>Новая дата</RequiredText><input name="moveDate" required type="date" value={moveDate} onChange={e=>setMoveDate(e.target.value)}/></label><div className={styles.actions}><Button icon="check" disabled={a.busy||moveSource?.status!=='planned'} type="submit">Сохранить перенос</Button><Button variant="text" onClick={()=>setMoveId('')}>Отмена</Button></div></form>}
    {batches.some(b=>b.remainingServings>0)&&<Card className={styles.card}><div className={styles.headingGroup}><Icon name="products"/><h2>Готовые партии</h2></div><p className={styles.muted}>Срок хранения указываете вы. Дата включительно; после неё употребление недоступно.</p><ul className={styles.list}>{batches.filter(b=>b.remainingServings>0).map(b=><li key={b.id}><div className={styles.headerRow}><strong className={styles.itemTitle}>{b.snapshot.title}</strong><Badge tone={b.expiresOn&&b.expiresOn<today?'error':'success'} icon="products">{fmt(b.remainingServings)} порц.</Badge></div><RecipeCategoryBadge category={b.snapshot.category}/><small>Приготовлено {displayDate(b.cookedDate)}{b.expiresOn?` · годен до ${displayDate(b.expiresOn)}`:' · срок хранения не указан'}</small>{b.expiresOn&&b.expiresOn<today&&<p role="status" className={styles.error}>Срок хранения истёк, употребление заблокировано.</p>}<form className={styles.actions} data-swipe-passive noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;void a.run(async()=>{await planning.setBatchExpiry({batchId:b.id,expiresOn:expiryDrafts[b.id]??b.expiresOn});setExpiryDrafts(old=>{const next={...old};delete next[b.id];return next})},'Срок хранения обновлён.',message=>{if(/срок хранения/i.test(message))return mealFieldError(form,message,'batchExpiry')})}}><label>Годен до<input name="batchExpiry" aria-label={`Срок хранения партии ${b.snapshot.title} ${displayDate(b.cookedDate)}`} type="date" min={b.cookedDate} value={expiryDrafts[b.id]??b.expiresOn??''} onChange={e=>setExpiryDrafts(old=>({...old,[b.id]:e.target.value}))}/></label><Button variant="tonal" icon="check" type="submit" disabled={a.busy}>Сохранить срок</Button></form></li>)}</ul></Card>}
  </section>
}
