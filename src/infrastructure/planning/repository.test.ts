import {buildNutritionAnalytics} from '../../domain/analytics'
import 'fake-indexeddb/auto'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {CatalogueRepository,MoreFoodDatabase} from '../catalogue/repository'
import {PlanningRepository,frozenSnapshot,forecastProduct,reversalReasonCode,reversalReason} from './repository'
import {RecipeRepository} from '../recipes/repository'
import type { RecipeCategory, ResolvedRecipe } from '../../domain/recipes'
const MON='2026-12-28',TUE='2026-12-29',FRI='2027-01-01',THU='2026-12-31',SAT='2027-01-02',SUN='2027-01-03'
const q=(n:number)=>n*1000
let db:MoreFoodDatabase, cat:CatalogueRepository, repo:PlanningRepository
const makeRecipe=(id='r',productId:string|undefined='p',qty=500):ResolvedRecipe=>({id,title:'Курица',servings:2,items:[{id:'item',ingredientId:'i',productId,inputAmount:qty,inputUnit:'g',normalizedQty:{milli:q(qty),unit:'g'},conversionFactors:{},nutritionSources:{ingredient:{basis:'per100g',kcal:120,proteinG:20,fatG:4,carbsG:1}}}]})
beforeEach(async()=>{db=new MoreFoodDatabase('planning-test-'+crypto.randomUUID());cat=new CatalogueRepository(db);repo=new PlanningRepository(db,()=>`${MON}T12:00:00Z`,()=>SUN);await cat.saveIngredient({id:'i',name:'Курица',aliases:[],baseUnit:'g',source:'manual',defaultNutrition:{basis:'per100g',kcal:120,proteinG:20,fatG:4,carbsG:1}});await cat.saveProduct({id:'p',ingredientId:'i',name:'Курица 500г',purchaseMode:'packaged',packageQty:q(500),packageUnit:'g',source:'manual'});await cat.setPreferredProduct('i','p');await new RecipeRepository(db).save({id:'r',title:'Курица',servings:2,items:[{id:'item',ingredientId:'i',productId:'p',inputAmount:500,inputUnit:'g'}]})})
afterEach(async()=>{await db.delete()})
describe('planning persistence and transactions',()=>{
  it('returns stable structured purchase failure without changing stock or journal',async()=>{
    const stock=await repo.stock(),operations=await repo.operations()
    await expect(repo.purchase({key:'bad-expiry-code',productId:'p',quantity:q(1),unit:'g',purchasedOn:TUE,expiresOn:MON})).rejects.toMatchObject({code:'INVALID_DATE',reason:'receiptExpiryPurchase',message:'Срок годности раньше даты покупки.'})
    expect(await repo.stock()).toEqual(stock)
    expect(await repo.operations()).toEqual(operations)
  })
  it('exposes stable reversal reason code without changing refusal or eligibility',async()=>{
    await repo.purchase({key:'reason',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    const purchase=(await repo.operations()).find(op=>op.id==='purchase:reason')!
    expect(reversalReasonCode(purchase,await repo.operations(),await repo.stock())).toBeNull()
    await repo.reverseOperation({key:'reason-undo',operationId:purchase.id})
    const operations=await repo.operations(),stock=await repo.stock()
    expect(reversalReasonCode(purchase,operations,stock)).toBe('already')
    expect(reversalReason(purchase,operations,stock)).toBe('Операция уже отменена.')
  })
  it('group ready intake and undo are all-or-nothing and preserve independent facts',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'group-stock',productId:'p',quantity:q(2000),unit:'g',purchasedOn:MON})
    for(const id of ['group-a','group-b']){
      await repo.scheduleCooking({id,recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0})
      await repo.markCooked(id,MON)
    }
    await repo.scheduleEating({id:'group-reserve',batchId:'group-b',date:TUE,servings:1})
    const before=await repo.batches(),stock=await repo.stock(),ops=await repo.operations(),initialMeals=await repo.meals()
    const lots=[{batchId:'group-a',servings:1.25},{batchId:'group-b',servings:1}]
    await expect(repo.eatCookedGroupNow({id:'group-one',date:MON,lots:[lots[0]!,{...lots[1]!,servings:1.5}]})).rejects.toThrow(/не хватает/)
    expect(await repo.meals()).toEqual(initialMeals);expect(await repo.batches()).toEqual(before)
    const input={id:'group-one',date:MON,lots}
    const [created,retry]=await Promise.all([repo.eatCookedGroupNow(input),repo.eatCookedGroupNow(input)])
    expect(created).toEqual(retry);expect(created).toHaveLength(2)
    expect((await repo.batches()).map(b=>b.remainingServings)).toEqual([.75,1])
    await expect(repo.eatCookedGroupNow({...input,lots:lots.slice(0,1)})).rejects.toThrow(/другими/)
    await repo.eatCookedBatchNow({id:'independent-portion',batchId:'group-a',servings:.25,date:MON})
    const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
    const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z')
    expect(inspectPlanningBackup(backup).sourceVersion).toBe(18)
    const broken=JSON.parse(backup);broken.tables.mealPlans.find((m:{id:string})=>m.id===created[0]!.id).consumptionGroup.count=3
    expect(()=>inspectPlanningBackup(JSON.stringify(broken))).toThrow(/группа/)
    const updates=(_changes:unknown,key:unknown)=>{if(key==='group-b')throw new Error('second batch write failure')}
    db.cookedBatches.hook('updating',updates)
    const undoBefore=await repo.batches(),undoMeals=await repo.meals()
    try{await expect(repo.voidConsumption(created[0]!.id)).rejects.toThrow(/second batch write failure/)}finally{db.cookedBatches.hook('updating').unsubscribe(updates)}
    expect(await repo.batches()).toEqual(undoBefore);expect(await repo.meals()).toEqual(undoMeals)
    await Promise.all([repo.voidConsumption(created[0]!.id),repo.voidConsumption(created[1]!.id)])
    expect((await repo.batches()).map(b=>b.remainingServings)).toEqual([1.75,2])
    expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(ops)
    const actual=(await repo.meals()).filter(m=>m.consumptionGroup)
    expect(actual.every(m=>m.consumptionVoidedAt)).toBe(true)
    expect(buildNutritionAnalytics(await repo.meals(),MON,MON).summary.actual.events).toBe(1)
    expect(inspectPlanningBackup(await exportPlanningBackup(db,MON+'T12:00:00.000Z')).data.mealPlans.filter(m=>m.consumptionGroup).every(m=>m.consumptionVoidedAt)).toBe(true)
    expect(await repo.eatCookedGroupNow(input)).toEqual(actual)
  })
  it('undoes exact direct consumption once and preserves subsequent independent debits and backup',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'undo-stock',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    const lotId='purchase:undo-stock'
    await repo.recordStockEating({id:'undo-first',lotId,date:MON,quantity:q(100),unit:'g'})
    await repo.recordStockEating({id:'undo-second',lotId,date:MON,quantity:q(50),unit:'g'})
    await Promise.all([repo.voidConsumption('undo-first'),repo.voidConsumption('undo-first')])
    expect((await repo.stock())[0]?.remainingQty).toBe(q(450))
    expect((await repo.operations()).filter(o=>o.kind==='reversal')).toHaveLength(1)
    expect((await repo.meals()).find(m=>m.id==='undo-first')?.consumptionVoidedAt).toBeDefined()
    expect(buildNutritionAnalytics(await repo.meals(),MON,MON).summary.actual.events).toBe(1)
    const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
    const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z')
    expect(inspectPlanningBackup(backup).data.stockLots[0]?.remainingQty).toBe(q(450))
    await repo.voidConsumption('undo-second')
    expect((await repo.stock())[0]?.remainingQty).toBe(q(500))
    expect(inspectPlanningBackup(await exportPlanningBackup(db,MON+'T12:00:00.000Z')).data.stockLots[0]?.remainingQty).toBe(q(500))
    const bad=JSON.parse(backup);bad.tables.stockOperations=bad.tables.stockOperations.filter((o:{kind:string})=>o.kind!=='reversal')
    expect(()=>inspectPlanningBackup(JSON.stringify(bad))).toThrow()
  })
  it('restores ready portions without reversing cooking stock and retains no-stock facts',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'undo-cook',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    await repo.scheduleCooking({id:'undo-batch',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0})
    await repo.markCooked('undo-batch',MON)
    const stock=await repo.stock(),ops=await repo.operations()
    await repo.eatCookedBatchNow({id:'undo-portion',batchId:'undo-batch',servings:0.5,date:MON})
    await repo.voidConsumption('undo-portion')
    expect((await repo.batches())[0]?.remainingServings).toBe(2)
    await repo.recordProductEating({id:'undo-external',productId:'p',date:MON,quantity:q(25),unit:'g'})
    await repo.voidConsumption('undo-external')
    expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(ops)
    const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
    expect(inspectPlanningBackup(await exportPlanningBackup(db,MON+'T12:00:00.000Z')).data.cookedBatches[0]?.remainingServings).toBe(2)
  })
  it('does not partially restore an ambiguous manual correction',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'undo-conflict',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    const lotId='purchase:undo-conflict'
    await repo.recordStockEating({id:'undo-conflicted',lotId,date:MON,quantity:q(100),unit:'g'})
    await repo.adjust({key:'absolute',lotId,remainingQty:q(350)})
    const before=await repo.stock(),ops=await repo.operations()
    await expect(repo.voidConsumption('undo-conflicted')).rejects.toThrow(/безопасно/)
    expect(await repo.stock()).toEqual(before);expect(await repo.operations()).toEqual(ops)
    expect((await repo.meals())[0]?.consumptionVoidedAt).toBeUndefined()
  })
  it('records scanned consumption only once without buying or using stock',async()=>{
    const input={id:'scan-eat',productId:'p',date:MON,quantity:q(125),unit:'g' as const}
    const results=await Promise.all([repo.recordProductEating(input),repo.recordProductEating(input)])
    expect(results[0]).toEqual(results[1])
    expect(await repo.meals()).toMatchObject([{status:'cooked',actualDate:MON,fromOutsideStock:true,snapshot:{
      items:[{productId:'p',normalizedQty:q(125),normalizedUnit:'g'}],perServing:{kcal:{known:150,estimated:true}},
    }}])
    expect(await repo.operations()).toEqual([])
    expect(await repo.stock()).toEqual([])
    expect(await repo.batches()).toEqual([])
    await expect(repo.recordProductEating({...input,quantity:q(50)})).rejects.toThrow(/другими данными/)
  })
  it('atomically records exact-lot stock intake without a planned row, preserves reservations, time and strict backup',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'stock-fact',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON,expiresOn:FRI})
    const lotId='purchase:stock-fact'
    await repo.scheduleDirectEating({id:'reserve-stock',lotId,date:TUE,quantity:q(200),unit:'g'})
    const input={id:'now-stock',lotId,date:MON,quantity:q(125.25),unit:'g' as const,actualTime:'05:59',slot:'Перекус'}
    const before=await repo.stock()
    await expect(repo.recordStockEating({...input,id:'too-much',quantity:q(301)})).rejects.toThrow(/недостаточно/)
    await expect(repo.recordStockEating({...input,id:'expired',date:SUN})).rejects.toThrow(/недоступна/)
    await expect(repo.recordStockEating({...input,id:'future',date:'2027-01-04'})).rejects.toThrow(/будущей/)
    await expect(repo.recordStockEating({...input,id:'bad-time',actualTime:'25:00'})).rejects.toThrow(/время/)
    const fail=()=>{throw Error('write failed')}
    db.mealPlans.hook('creating',fail)
    try{await expect(repo.recordStockEating(input)).rejects.toThrow(/write failed/)}finally{db.mealPlans.hook('creating').unsubscribe(fail)}
    expect(await repo.stock()).toEqual(before);expect(await repo.operations()).toHaveLength(1);expect(await repo.meals()).toHaveLength(1)
    const {journal}=await import('../diagnostics/journal'),diagnosticSpy=vi.spyOn(journal,'record')
    const [first,again]=await (async()=>{try{
      const results=await Promise.all([repo.recordStockEating(input),repo.recordStockEating(input)])
      const outer=diagnosticSpy.mock.calls.find(c=>c[0]==='planning'&&c[1]==='recordStockEating'&&c[2]==='success')
      const child=diagnosticSpy.mock.calls.find(c=>c[0]==='database'&&c[1]==='transaction'&&c[2]==='success'&&c[5]?.trace?.traceId===outer?.[5]?.trace?.traceId)
      expect(outer?.[5]?.trace?.traceId).toBeTruthy()
      expect(child?.[5]).toMatchObject({context:{transaction:'committed'},trace:{traceId:outer?.[5]?.trace?.traceId,parentSpanId:outer?.[5]?.trace?.spanId}})
      expect(JSON.stringify(diagnosticSpy.mock.calls)).not.toMatch(/now-stock|purchase:stock-fact|05:59|Перекус/)
      return results
    }finally{diagnosticSpy.mockRestore()}})()
    expect(first).toEqual(again);expect(first).toMatchObject({status:'cooked',actualDate:MON,actualTime:'05:59',directProduct:{lotId,quantity:q(125.25),unit:'g'},slot:'Перекус'})
    expect(first.snapshot.perServing.kcal.known).toBeCloseTo(150.3)
    expect(await repo.stock()).toMatchObject([{remainingQty:q(374.75)}])
    expect((await repo.meals()).filter(m=>m.status==='planned').map(m=>m.id)).toEqual(['reserve-stock'])
    expect((await repo.directStock(MON))[0]?.availableQty).toBe(q(174.75))
    expect((await repo.operations()).filter(o=>o.kind==='consume')).toMatchObject([{referenceId:first.id,idempotencyKey:'eat-stock:now-stock',lines:[{beforeQty:q(500),afterQty:q(374.75),consumedQty:q(125.25)}]}])
    await expect(repo.recordStockEating({...input,quantity:q(1)})).rejects.toThrow(/другими/)
    await expect(repo.recordStockEating({...input,actualTime:'06:00'})).rejects.toThrow(/другими/)
    expect(await repo.batches()).toEqual([])
    const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
    const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z')
    expect(inspectPlanningBackup(backup).sourceVersion).toBe(18)
    const target=new MoreFoodDatabase('stock-fact-restore-'+crypto.randomUUID())
    try{await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,MON+'T12:00:00.000Z')).toBe(backup)}finally{await target.delete()}
  })
  it('records ml and pcs exact stock quantity only in the saved base unit',async()=>{
    for(const unit of ['ml','pcs'] as const){
      const id='unit-'+unit
      await cat.saveIngredient({id,name:id,aliases:[],baseUnit:unit,source:'manual'})
      await cat.saveProduct({id:'product-'+id,ingredientId:id,name:id,purchaseMode:'loose',packageUnit:unit,source:'manual'})
      const lotId=await repo.purchase({key:id,productId:'product-'+id,quantity:q(10),unit,purchasedOn:MON})
      const input={id:'consume-'+id,lotId,date:MON,quantity:q(1.125),unit}
      await expect(repo.recordStockEating({...input,unit:'g'})).rejects.toThrow(/единица/)
      const fact=await repo.recordStockEating(input)
      expect(fact.directProduct?.quantity).toBe(q(1.125));expect(fact.directProduct?.unit).toBe(unit)
      expect(fact).not.toHaveProperty('actualTime')
      expect((await repo.stock()).find(lot=>lot.id===lotId)?.remainingQty).toBe(q(8.875))
    }
  })
  it('records an actual ready portion for a past date, preserving time, reservations and a single raw-stock debit',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'past-raw',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    await repo.scheduleCooking({id:'past-cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0})
    await repo.markCooked('past-cook',MON,FRI,true)
    await repo.scheduleEating({id:'past-reserve',batchId:'past-cook',date:FRI,servings:0.5})
    const stock=await repo.stock(),ops=await repo.operations()
    const input={id:'past-ready',batchId:'past-cook',date:TUE,servings:1.25,actualTime:'22:59'}
    await expect(repo.eatCookedBatchNow({...input,id:'before-cook',date:'2026-12-27'})).rejects.toThrow(/партия/i)
    await expect(repo.eatCookedBatchNow({...input,id:'future-ready',date:'2027-01-04'})).rejects.toThrow(/будущей/)
    await expect(repo.eatCookedBatchNow({...input,id:'over-ready',servings:1.75})).rejects.toThrow(/порций/)
    await expect(repo.eatCookedBatchNow({...input,id:'expired-ready',date:SUN})).rejects.toThrow(/предупреждение/)
    const [first,again]=await Promise.all([repo.eatCookedBatchNow(input),repo.eatCookedBatchNow(input)])
    expect(first).toEqual(again);expect(first).toMatchObject({status:'cooked',actualDate:TUE,actualTime:'22:59',immediateBatchConsumption:true,eatServings:1.25})
    await expect(repo.eatCookedBatchNow({...input,actualTime:'18:00'})).rejects.toThrow(/другим/)
    const unknown=await repo.eatCookedBatchNow({id:'past-unknown',batchId:'past-cook',date:TUE,servings:0.25,actualTime:null})
    expect(unknown).not.toHaveProperty('actualTime')
    expect((await repo.batches())[0]?.remainingServings).toBe(0.5)
    expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(ops)
    const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
    expect(inspectPlanningBackup(await exportPlanningBackup(db,MON+'T12:00:00.000Z')).data.mealPlans).toContainEqual(first)
  })
  it('records direct barcode facts without creating catalogue or inventory rows; backup is round-trip strict',async()=>{
    const input={id:'direct-code',date:MON,consumption:{gtin14:'04006381333931',name:'Synthetic drink',quantity:q(450),unit:'ml' as const,source:'manual' as const,nutrition:{basis:'per100ml' as const,kcal:40,proteinG:0,fatG:0,carbsG:10}}}
    const [first,second]=await Promise.all([repo.recordScannedEating(input),repo.recordScannedEating(input)])
    expect(first).toEqual(second);expect(first.snapshot.perServing.kcal.known).toBe(180)
    expect(await db.ingredients.count()).toBe(1);expect(await db.products.count()).toBe(1)
    expect(await repo.stock()).toEqual([]);expect(await repo.operations()).toEqual([])
    await expect(repo.recordScannedEating({...input,consumption:{...input.consumption,quantity:q(200)}})).rejects.toThrow(/другими/)
    const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
    const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z')
    expect(inspectPlanningBackup(backup).data.mealPlans[0]).toEqual(first)
    expect(inspectPlanningBackup(backup).sourceVersion).toBe(18)
    const legacy=JSON.parse(backup);legacy.schemaVersion=10;delete legacy.localePreference
    expect(()=>inspectPlanningBackup(JSON.stringify(legacy))).toThrow()
    legacy.tables.mealPlans=[];expect(inspectPlanningBackup(JSON.stringify(legacy)).sourceVersion).toBe(10)
    const malformed=JSON.parse(backup);malformed.tables.mealPlans[0].scannedConsumption.unit='g'
    expect(()=>inspectPlanningBackup(JSON.stringify(malformed))).toThrow()
    const target=new MoreFoodDatabase('scan-restore-'+crypto.randomUUID())
    try{await restorePlanningBackup(target,backup);expect(await target.mealPlans.get(input.id)).toEqual(first)}finally{await target.delete()}
  })
  it('records confirmed loose ingredient eating and purchase with one canonical no-brand reference, rollback and backup',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    const buy={key:'ingredient-buy',ingredientId:'i',quantity:q(300),unit:'g' as const,purchasedOn:MON,expiresOn:FRI}
    const eat={id:'ingredient-eat',ingredientId:'i',quantity:q(125),unit:'g' as const,date:MON}
    await expect(repo.purchaseIngredient({...buy,expiresOn:'2026-12-01'})).rejects.toThrow(/Срок годности/)
    await expect(repo.recordIngredientEating({...eat,quantity:0})).rejects.toThrow(/количество/)
    expect(await db.products.get('generic-ingredient:i')).toBeUndefined()
    const fail=()=>{throw Error('write failed')}
    db.mealPlans.hook('creating',fail)
    try{await expect(repo.recordIngredientEating(eat)).rejects.toThrow(/write failed/)}finally{db.mealPlans.hook('creating').unsubscribe(fail)}
    expect(await db.products.get('generic-ingredient:i')).toBeUndefined()
    db.stockOperations.hook('creating',fail)
    try{await expect(repo.purchaseIngredient(buy)).rejects.toThrow(/write failed/)}finally{db.stockOperations.hook('creating').unsubscribe(fail)}
    expect(await db.products.get('generic-ingredient:i')).toBeUndefined()
    expect(await repo.stock()).toEqual([]);expect(await repo.meals()).toEqual([])
    await Promise.all([repo.purchaseIngredient(buy),repo.purchaseIngredient(buy)])
    const stock=await repo.stock(),ops=await repo.operations()
    expect(stock).toMatchObject([{productId:'generic-ingredient:i',remainingQty:q(300),expiresOn:FRI}]);expect(ops).toHaveLength(1)
    const [meal,duplicate]=await Promise.all([repo.recordIngredientEating(eat),repo.recordIngredientEating(eat)])
    expect(meal).toEqual(duplicate)
    expect(meal).toMatchObject({fromOutsideStock:true,snapshot:{items:[{ingredientId:'i',productId:'generic-ingredient:i',normalizedQty:q(125)}],perServing:{kcal:{known:150,estimated:true}}}})
    expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(ops)
    expect(await repo.meals()).toHaveLength(1)
    const generic=await db.products.get('generic-ingredient:i')
    expect(generic).toMatchObject({name:'Курица · Без марки',purchaseMode:'loose',packageUnit:'g'})
    for(const field of ['brand','gtin14','packageQty','nutrition','shelfLifeDays'])expect(generic).not.toHaveProperty(field)
    await expect(repo.purchaseIngredient({...buy,quantity:q(1)})).rejects.toThrow(/ключ/i)
    await expect(repo.recordIngredientEating({...eat,quantity:q(1)})).rejects.toThrow(/другими данными/)
    const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
    const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z')
    expect(inspectPlanningBackup(backup).data.mealPlans).toHaveLength(1)
    const target=new MoreFoodDatabase('ingredient-restore-'+crypto.randomUUID())
    try{await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,MON+'T12:00:00.000Z')).toBe(backup)}finally{await target.delete()}
    await db.products.update('generic-ingredient:i',{brand:'Отдельный товар'})
    await expect(repo.purchaseIngredient({...buy,key:'collision'})).rejects.toThrow(/изменена/)
    await expect(repo.recordIngredientEating({...eat,id:'collision'})).rejects.toThrow(/изменена/)
    expect(await repo.meals()).toHaveLength(1);expect(await repo.stock()).toEqual(stock)
  })
  it('records an explicit base quantity for an incomplete historical package without assuming a package size',async()=>{
    const product=(await cat.products())[0]!
    await db.products.put({...product,packageQty:undefined})
    const row=await repo.recordProductEating({id:'scan-incomplete',productId:product.id,date:MON,quantity:q(100),unit:'g'})
    expect(row.snapshot.perServing.kcal).toMatchObject({known:120,estimated:true})
    expect(await repo.stock()).toEqual([]);expect(await repo.operations()).toEqual([])
  })
  it('schedules independent repeats, freezes recipe amounts, survives reload',async()=>{
    const recipe=makeRecipe(),rows=await repo.scheduleCooking({id:'series',recipe,date:MON,cookServings:2,eatServings:2,repeat:{end:SUN,days:[1,2,5,6]}});expect(rows.map(r=>r.date)).toEqual([MON,TUE,FRI,SAT]);expect((await repo.forecast(MON)).purchases.map(p=>p.packCount)).toEqual([1,1,1,1]);
    recipe.items[0]!.normalizedQty.milli=q(1000);expect((await repo.meals())[0]?.snapshot.items[0]?.normalizedQty).toBe(q(500));
    const name=db.name;db.close();db=new MoreFoodDatabase(name);repo=new PlanningRepository(db,()=>`${MON}T12:00:00Z`,()=>SUN);expect(await repo.meals()).toHaveLength(4)
  })
  it('uses preferred product for generic snapshot and validates linked SKU',async()=>{
    const recipe=makeRecipe();delete recipe.items[0]!.productId;
    const snapshot=frozenSnapshot(recipe,await cat.ingredients(),await cat.products());expect(snapshot.items[0]?.productId).toBe('p');
    expect(()=>frozenSnapshot(makeRecipe('r','unknown'),[],[])).toThrow()
  })
  it('normalizes 500ml package with explicit density',async()=>{
    const i=await cat.saveIngredient({id:'oil',name:'Масло',aliases:[],baseUnit:'g',densityGPerMl:.92,source:'manual'});const p=await cat.saveProduct({id:'oilp',ingredientId:i.id,name:'Масло',packageQty:q(500),packageUnit:'ml',purchaseMode:'packaged',source:'manual'});expect(forecastProduct(p,i).packageQty).toBe(q(460))
  })
  it('purchase is idempotent including concurrent duplicate; rejects key reuse with different intent',async()=>{
    const input={key:'receipt',productId:'p',quantity:q(500),unit:'g' as const,purchasedOn:MON};expect(await Promise.all([repo.purchase(input),repo.purchase(input)])).toEqual(['purchase:receipt','purchase:receipt']);expect(await repo.stock()).toHaveLength(1);expect(await repo.operations()).toHaveLength(1);await expect(repo.purchase({...input,quantity:q(250)})).rejects.toThrow(/ключ/i)
  })
  it('returns committed receipt IDs without requiring a subsequent stock list read',async()=>{
    const receipt={key:'buy',productId:'p',quantity:q(500),unit:'g' as const,purchasedOn:MON}
    // A later UI read can fail after the valid write. The caller can still
    // close the receipt as committed and not invite a new duplicate purchase.
    const listRead=vi.spyOn(repo,'stock').mockRejectedValueOnce(new Error('Read temporarily unavailable'))
    expect(await repo.purchase(receipt)).toBe('purchase:buy')
    expect(await repo.purchase(receipt)).toBe('purchase:buy')
    expect(await repo.addExistingStock({...receipt,key:'home'})).toBe('purchase:home')
    expect(await repo.addExistingStock({...receipt,key:'home'})).toBe('purchase:home')
    expect(listRead).not.toHaveBeenCalled()
    await expect(repo.stock()).rejects.toThrow('Read temporarily unavailable')
    listRead.mockRestore()
    expect((await repo.stock()).map(lot=>lot.id).sort()).toEqual(['purchase:buy','purchase:home'])
    expect(await repo.operations()).toHaveLength(2)
  })
  it('one cook raw consume, leftover eat consumes no raw, duplicate confirms idempotently',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:1});await repo.scheduleEating({id:'eat',batchId:'cook',date:TUE,servings:1});await expect(repo.scheduleEating({id:'too',batchId:'cook',date:TUE,servings:1})).rejects.toThrow(/недостаточно/);await expect(repo.markCooked('eat',TUE)).rejects.toThrow(/не готова/)
    await Promise.all([repo.markCooked('cook',MON),repo.markCooked('cook',MON)]);expect((await repo.stock())[0]?.remainingQty).toBe(0);expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(1);expect((await repo.batches())[0]?.remainingServings).toBe(1);await Promise.all([repo.markCooked('eat',TUE),repo.markCooked('eat',TUE)]);expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(1);expect((await repo.batches())[0]?.remainingServings).toBe(0)
  })
  it('shortage does not mutate lot, journal or planned status',async()=>{
    await repo.purchase({key:'partial',productId:'p',quantity:q(250),unit:'g',purchasedOn:MON});await repo.scheduleCooking({id:'m',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2});await expect(repo.markCooked('m',MON)).rejects.toThrow(/не хватает/i);expect((await repo.stock())[0]?.remainingQty).toBe(q(250));expect(await repo.operations()).toHaveLength(1);expect((await repo.meals())[0]?.status).toBe('planned');expect(await repo.batches()).toHaveLength(0)
  })
  it('actual FEFO and expiry inclusive; journal stores lot before/after',async()=>{
    await repo.purchase({key:'late',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON,expiresOn:FRI});await repo.purchase({key:'early',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON,expiresOn:MON});await repo.scheduleCooking({id:'m',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2});await repo.markCooked('m',MON);expect((await repo.stock()).find(l=>l.id==='purchase:early')?.remainingQty).toBe(0);expect((await repo.stock()).find(l=>l.id==='purchase:late')?.remainingQty).toBe(q(500));expect((await repo.operations()).find(o=>o.kind==='consume')?.lines).toMatchObject([{lotId:'purchase:early',beforeQty:q(500),afterQty:0,consumedQty:q(500)}])
  })
  it('adjustment/discard preserves prior purchase and idempotent journal; rejects negative or above initial',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});const a={key:'correction',lotId:'purchase:receipt',remainingQty:q(300)};await repo.adjust(a);await repo.adjust(a);await expect(repo.adjust({...a,key:'bad',remainingQty:q(501)})).rejects.toThrow();await expect(repo.adjust({...a,key:'bad2',remainingQty:-1})).rejects.toThrow();await repo.adjust({key:'discard',lotId:a.lotId,remainingQty:0,discard:true});expect((await repo.stock())[0]?.state).toBe('discarded');expect(await repo.operations()).toHaveLength(3)
  })
  it('shop day setting, move and skip recompute forecast only; no actual stock writes',async()=>{
    await repo.saveSettings([1,3,5],7);await repo.scheduleCooking({id:'series',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2,repeat:{end:SUN,days:[1,2,5,6]}});expect((await repo.forecast(MON)).purchases.map(p=>[p.date,p.packCount])).toEqual([[MON,2],[FRI,2]]);await repo.moveMeal('series:'+TUE,THU);await repo.skipMeal('series:'+SAT);expect((await repo.forecast(MON)).purchases.map(p=>p.date)).toEqual([MON,THU,FRI].map((d,i)=>i===1?'2026-12-30':d));expect(await repo.operations()).toEqual([]);expect(await repo.stock()).toEqual([])
  })
  it('rejects future purchases and actual confirmations, preserves planned dependency dates',async()=>{
    await expect(repo.purchase({key:'future',productId:'p',quantity:q(500),unit:'g',purchasedOn:'2027-01-04'})).rejects.toThrow(/будущем/);await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:1});await repo.scheduleEating({id:'eat',batchId:'cook',date:TUE,servings:1});await expect(repo.moveMeal('cook',FRI)).rejects.toThrow();await expect(repo.skipMeal('cook')).rejects.toThrow();await expect(repo.markCooked('cook','2027-01-04')).rejects.toThrow(/будущем/)
  })
});


describe('v3 referential integrity and concurrent writes',()=>{
  it('prevents deleting recipe, ingredient and selected product after schedule even with recipe edits',async()=>{
    const recipes=new RecipeRepository(db);await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2});await recipes.save({id:'r',title:'Отредактировано',servings:2,items:[{id:'item',ingredientId:'i',inputAmount:100,inputUnit:'g'}]});
    await expect(recipes.delete('r')).rejects.toThrow(/календаре/);await expect(cat.deleteProduct('p')).rejects.toThrow(/календаре/);await expect(cat.deleteIngredient('i')).rejects.toThrow(/календаре/);expect(await db.products.get('p')).toBeDefined();expect(await db.recipes.get('r')).toBeDefined();expect((await repo.meals())[0]?.snapshot.items[0]?.normalizedQty).toBe(q(500))
  });
  it('protects product with historical discarded stock even after recipe removed',async()=>{
    await new RecipeRepository(db).delete('r');await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});await repo.adjust({key:'discard',lotId:'purchase:receipt',remainingQty:0,discard:true});await expect(cat.deleteProduct('p')).rejects.toThrow(/истории/);expect(await db.products.get('p')).toBeDefined()
  });
  it('concurrent recipe delete vs scheduling never creates dangling plan',async()=>{
    const result=await Promise.allSettled([new RecipeRepository(db).delete('r'),repo.scheduleCooking({id:'race',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2})]);expect(result.filter(x=>x.status==='fulfilled')).toHaveLength(1);const row=await db.mealPlans.get('race');if(row)expect(await db.recipes.get(row.recipeId!)).toBeDefined();else expect(await db.recipes.get('r')).toBeUndefined()
  });
  it('concurrent product delete versus purchase never leaves dangling stock',async()=>{
    await new RecipeRepository(db).delete('r');const result=await Promise.allSettled([cat.deleteProduct('p'),repo.purchase({key:'race',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})]);expect(result.filter(x=>x.status==='fulfilled')).toHaveLength(1);const row=await db.stockLots.get('purchase:race');if(row)expect(await db.products.get(row.productId)).toBeDefined();else expect(await db.products.get('p')).toBeUndefined()
  });
});


it('takes authoritative recipe rows inside the scheduling transaction, rejects explicit stale revision',async()=>{
  const stale=await new RecipeRepository(db).get('r');expect(stale).toBeDefined();
  const changed=await new RecipeRepository(db,()=> '2027-01-03T10:00:00Z').save({id:'r',title:'Новая версия',servings:2,items:[{id:'item',ingredientId:'i',productId:'p',inputAmount:700,inputUnit:'g'}]});
  expect(changed.updatedAt).not.toBe(stale!.updatedAt);await expect(repo.scheduleCooking({id:'stale',recipe:stale!,date:MON,cookServings:2,eatServings:2})).rejects.toThrow(/изменён/);
  const rows=await repo.scheduleCooking({id:'authoritative',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2});expect(rows[0]?.snapshot.items[0]?.normalizedQty).toBe(q(700));expect(rows[0]?.snapshot.title).toBe('Новая версия')
});

describe('copy planned events and cooked batch expiry',()=>{
  it('copies a frozen snapshot into independent cooking batch, never copies actual status or dependents',async()=>{
    await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:1});await repo.scheduleEating({id:'eat',batchId:'cook',date:TUE,servings:1});
    await new RecipeRepository(db).save({id:'r',title:'Новая версия',servings:2,items:[{id:'item',ingredientId:'i',productId:'p',inputAmount:100,inputUnit:'g'}]});
    const copied=await repo.copyMeal({sourceId:'cook',id:'copy',date:FRI});expect(copied).toMatchObject({id:'copy',date:FRI,status:'planned',batchId:'copy',cookServings:2,eatServings:1});expect(copied.snapshot.title).toBe('Курица');expect(copied.snapshot.items[0]?.normalizedQty).toBe(q(500));expect((await repo.meals()).filter(m=>m.batchId==='copy')).toHaveLength(1);
    await repo.purchase({key:'receipt',productId:'p',quantity:q(1000),unit:'g',purchasedOn:MON});await repo.markCooked('cook',MON);await Promise.all([repo.markCooked('copy',FRI),repo.markCooked('copy',FRI)]);expect((await repo.stock())[0]?.remainingQty).toBe(0);expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(2);await expect(repo.copyMeal({sourceId:'cook',id:'bad',date:FRI})).rejects.toThrow(/запланированное/)
  });
  it('copies eating against same batch capacity and rejects extra reservation',async()=>{
    await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:4,eatServings:2});await repo.scheduleEating({id:'eat',batchId:'cook',date:TUE,servings:1});const copy=await repo.copyMeal({sourceId:'eat',id:'eat2',date:FRI});expect(copy).toMatchObject({id:'eat2',batchId:'cook',cookServings:0,eatServings:1});await expect(repo.copyMeal({sourceId:'eat',id:'eat3',date:FRI})).rejects.toThrow(/недостаточно/);await repo.skipMeal('eat2');await expect(repo.copyMeal({sourceId:'eat2',id:'bad',date:FRI})).rejects.toThrow(/запланированное/)
  });
  it('validates inclusive expiry at confirmation, warns via retained planned event, blocks expired actual eating',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0});await repo.scheduleEating({id:'eat-late',batchId:'cook',date:FRI,servings:1});await expect(repo.markCooked('cook',MON,'2026-12-27')).rejects.toThrow(/раньше/);expect((await repo.stock())[0]?.remainingQty).toBe(q(500));await repo.markCooked('cook',MON,TUE);expect((await repo.batches())[0]?.expiresOn).toBe(TUE);expect((await repo.meals()).find(m=>m.id==='eat-late')?.status).toBe('planned');await expect(repo.markCooked('eat-late',FRI)).rejects.toThrow(/просрочена/);await expect(repo.scheduleEating({id:'late2',batchId:'cook',date:FRI,servings:1})).rejects.toThrow(/дата/i);await expect(repo.moveMeal('eat-late',FRI)).rejects.toThrow(/срока/);await repo.moveMeal('eat-late',TUE);await repo.markCooked('eat-late',TUE);expect((await repo.batches())[0]?.remainingServings).toBe(1);expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(1)
  });
  it('supports date correction/clear without rewriting stock journal and rejects expiry before past actual eating',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0});await repo.markCooked('cook',MON);await repo.scheduleEating({id:'eat',batchId:'cook',date:TUE,servings:1});await repo.markCooked('eat',TUE);await expect(repo.setBatchExpiry({batchId:'cook',expiresOn:MON})).rejects.toThrow(/употребления/);await repo.setBatchExpiry({batchId:'cook',expiresOn:TUE});expect((await repo.batches())[0]?.expiresOn).toBe(TUE);await repo.setBatchExpiry({batchId:'cook'});expect((await repo.batches())[0]?.expiresOn).toBeUndefined();expect(await repo.operations()).toHaveLength(2)
  });
});

describe('safe journal reversals, never deleting history',()=>{
  it('reverses an untouched erroneous purchase into discarded zero lot, idempotent under concurrency',async()=>{
    await repo.purchase({key:'wrong',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});const input={key:'undo-wrong',operationId:'purchase:wrong'};await Promise.all([repo.reverseOperation(input),repo.reverseOperation(input)]);const lot=(await repo.stock())[0];expect(lot).toMatchObject({initialQty:q(500),remainingQty:0,state:'discarded'});const ops=await repo.operations();expect(ops).toHaveLength(2);expect(ops.find(o=>o.kind==='reversal')).toMatchObject({referenceId:'purchase:wrong',lines:[{beforeQty:q(500),afterQty:0,consumedQty:q(500)}]});await expect(repo.reverseOperation({...input,key:'undo-twice'})).rejects.toThrow(/уже отменена/);expect(await repo.operations()).toHaveLength(2)
  });
  it('reverses a correction and a later discard by exact inverse, same timestamp safe',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});const lotId='purchase:receipt';await repo.adjust({key:'correction',lotId,remainingQty:q(300)});await repo.reverseOperation({key:'undo-correction',operationId:'adjust:correction'});expect((await repo.stock())[0]?.remainingQty).toBe(q(500));await repo.adjust({key:'discard',lotId,remainingQty:0,discard:true});await repo.reverseOperation({key:'undo-discard',operationId:'adjust:discard'});expect((await repo.stock())[0]).toMatchObject({remainingQty:q(500),state:'active'});const ops=await repo.operations();expect(ops).toHaveLength(5);expect(ops.filter(o=>o.kind==='reversal').map(o=>o.lines[0]?.afterQty)).toEqual([q(500),q(500)])
  });
  it('does not reverse consumed purchase or cooked event; no history/qty side effects',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(800),unit:'g',purchasedOn:MON});await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:1});await repo.scheduleEating({id:'eat',batchId:'cook',date:TUE,servings:1});await repo.markCooked('cook',MON);await expect(repo.reverseOperation({key:'bad1',operationId:'purchase:receipt'})).rejects.toThrow();await expect(repo.reverseOperation({key:'bad2',operationId:'cook:cook'})).rejects.toThrow(/Приготовление нельзя отменить/);expect((await repo.stock())[0]?.remainingQty).toBe(q(300));expect(await repo.operations()).toHaveLength(2)
  });
  it('rejects ambiguous order when a later cycle returns same balance, preserves all stock',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});const lotId='purchase:receipt';await repo.adjust({key:'a',lotId,remainingQty:q(300)});await repo.adjust({key:'b',lotId,remainingQty:q(100)});await repo.adjust({key:'c',lotId,remainingQty:q(300)});await expect(repo.reverseOperation({key:'wrong',operationId:'adjust:a'})).rejects.toThrow(/однозначно/);await expect(repo.reverseOperation({key:'wrong2',operationId:'adjust:c'})).rejects.toThrow(/однозначно/);expect((await repo.stock())[0]?.remainingQty).toBe(q(300));expect(await repo.operations()).toHaveLength(4)
  });
  it('races reversing a purchase against consume without dangling history or negative balance',async()=>{
    await repo.purchase({key:'receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON});await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2});const result=await Promise.allSettled([repo.reverseOperation({key:'undo',operationId:'purchase:receipt'}),repo.markCooked('cook',MON)]);expect(result.filter(x=>x.status==='fulfilled')).toHaveLength(1);const ops=await repo.operations();expect(ops).toHaveLength(2);expect((await repo.stock())[0]?.remainingQty).toBe(0);expect(ops.some(o=>o.kind==='consume')).not.toBe(ops.some(o=>o.kind==='reversal'))
  });
});

describe('generic ingredients and explicit later SKU allocation',()=>{
  const genericRecipe=async(category?:RecipeCategory)=>{
    await cat.setPreferredProduct('i',undefined)
    await cat.saveIngredient({id:'grain',name:'Крупа',aliases:[],baseUnit:'g',source:'manual',defaultNutrition:{basis:'per100g',kcal:100,proteinG:4,fatG:2,carbsG:20}})
    return new RecipeRepository(db).save({id:'generic',title:'Крупа и курица',servings:2,category,items:[
      {id:'g1',ingredientId:'grain',inputAmount:100,inputUnit:'g'},
      {id:'g2',ingredientId:'grain',inputAmount:50,inputUnit:'g'},
      {id:'i1',ingredientId:'i',inputAmount:100,inputUnit:'g'},
      {id:'pinned',ingredientId:'i',productId:'p',inputAmount:50,inputUnit:'g'}]})
  }
  it('schedules generic-only item with no catalog SKU and freezes ingredient nutrition',async()=>{
    await cat.saveIngredient({id:'solo',name:'Крупа',aliases:[],baseUnit:'g',source:'manual',defaultNutrition:{basis:'per100g',kcal:100,proteinG:4,fatG:2,carbsG:20}})
    const recipe=await new RecipeRepository(db).save({id:'solo',title:'Крупа',servings:2,items:[{id:'solo-row',ingredientId:'solo',inputAmount:200,inputUnit:'g'}]})
    const [m]=await repo.scheduleCooking({id:'solo',recipe,date:MON,cookServings:2,eatServings:2})
    expect(m!.snapshot.items).toEqual([{ingredientId:'solo',normalizedQty:q(200),normalizedUnit:'g'}])
    expect(m!.snapshot.perServing.kcal.known).toBe(100)
    const r=await repo.forecast(MON);expect(r.ingredientDemand).toMatchObject([{ingredientId:'solo',quantity:q(200)}]);expect(r.purchases).toEqual([])
    await Promise.all([repo.markCooked('solo',MON),repo.markCooked('solo',MON)])
    expect(await repo.operations()).toEqual([]);expect(await repo.stock()).toEqual([])
    expect((await repo.mealsTable.get('solo'))?.status).toBe('cooked')
    expect(await repo.batches()).toMatchObject([{id:'solo',producedServings:2,remainingServings:0,snapshot:m!.snapshot}])
  })
  it('cooks mixed ingredients only once, deducts selected stock by FEFO and preserves frozen nutrition',async()=>{
    const recipe=await genericRecipe()
    const [meal]=await repo.scheduleCooking({id:'mixed',recipe,date:MON,cookServings:2,eatServings:1})
    await repo.purchase({key:'short',productId:'p',quantity:q(25),unit:'g',purchasedOn:MON,expiresOn:MON})
    await expect(repo.markCooked('mixed',MON)).rejects.toThrow(/Не хватает/)
    expect((await repo.stock())[0]?.remainingQty).toBe(q(25));expect((await repo.operations()).filter(o=>o.kind==='consume')).toEqual([])
    expect(await repo.batches()).toEqual([]);expect((await repo.mealsTable.get('mixed'))?.status).toBe('planned')
    await repo.purchase({key:'more',productId:'p',quantity:q(100),unit:'g',purchasedOn:MON,expiresOn:TUE})
    await Promise.all([repo.markCooked('mixed',MON),repo.markCooked('mixed',MON)])
    const ops=(await repo.operations()).filter(o=>o.kind==='consume')
    expect(ops).toHaveLength(1)
    expect(ops[0]?.lines).toMatchObject([{lotId:'purchase:short',productId:'p',consumedQty:q(25)},{lotId:'purchase:more',productId:'p',consumedQty:q(25)}])
    expect((await repo.batches())[0]?.snapshot).toEqual(meal!.snapshot)
    expect((await repo.mealsTable.get('mixed'))?.snapshot).toEqual(meal!.snapshot)
  })
  it('deducts only available canonical no-brand stock in FEFO order, including partial and reserved lots, with immutable snapshot',async()=>{
    repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
    await cat.setPreferredProduct('i',undefined)
    const recipe=await new RecipeRepository(db).save({id:'generic-cook',title:'Курица без марки',servings:2,items:[{id:'generic-item',ingredientId:'i',inputAmount:200,inputUnit:'g'}]})
    const [meal]=await repo.scheduleCooking({id:'stock-generic',recipe,date:MON,cookServings:2,eatServings:1})
    const buy=(key:string,amount:number,purchasedOn:string,expiresOn:string)=>repo.purchaseIngredient({key,ingredientId:'i',quantity:q(amount),unit:'g',purchasedOn,expiresOn})
    await buy('expired-generic',500,'2026-12-27','2026-12-27')
    await buy('early-generic',100,MON,MON);const reserved=await buy('reserved-generic',120,MON,FRI)
    await repo.purchase({key:'brand-stock',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON,expiresOn:FRI})
    await repo.scheduleDirectEating({id:'future-direct',lotId:reserved,date:FRI,quantity:q(40),unit:'g'})
    const before=await repo.stock()
    await repo.forecast(MON);expect(await repo.stock()).toEqual(before)
    await Promise.all([repo.markCooked('stock-generic',MON),repo.markCooked('stock-generic',MON)])
    const operations=(await repo.operations()).filter(o=>o.kind==='consume')
    expect(operations).toHaveLength(1);expect(operations[0]!.lines).toMatchObject([
      {lotId:'purchase:early-generic',beforeQty:q(100),afterQty:0,consumedQty:q(100)},
      {lotId:reserved,beforeQty:q(120),afterQty:q(40),consumedQty:q(80)}
    ])
    expect((await repo.stock()).find(l=>l.id==='purchase:expired-generic')?.remainingQty).toBe(q(500))
    expect((await repo.stock()).find(l=>l.id==='purchase:brand-stock')?.remainingQty).toBe(q(500))
    expect((await repo.meals()).find(m=>m.id==='stock-generic')?.snapshot).toEqual(meal!.snapshot)
    expect((await repo.batches()).find(b=>b.id==='stock-generic')?.snapshot).toEqual(meal!.snapshot)
    const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
    const backup=inspectPlanningBackup(await exportPlanningBackup(db,MON+'T12:00:00.000Z'))
    expect(backup.data.stockOperations.find(o=>o.id==='cook:stock-generic')?.lines).toEqual(operations[0]!.lines)
  })
  it('renames unchanged no-brand card with its ingredient while preserving journal, ordinary SKU and frozen recipe',async()=>{
    await cat.setPreferredProduct('i',undefined)
    const recipe=await new RecipeRepository(db).save({id:'generic-rename',title:'Курица',servings:1,items:[{id:'one',ingredientId:'i',inputAmount:50,inputUnit:'g'}]})
    await repo.purchaseIngredient({key:'before-rename',ingredientId:'i',quantity:q(50),unit:'g',purchasedOn:MON})
    const [meal]=await repo.scheduleCooking({id:'stock-renamed',recipe,date:MON,cookServings:1,eatServings:1})
    const stock=await repo.stock(),journal=await repo.operations(),ordinary=await db.products.get('p')
    await cat.saveIngredient({...await db.ingredients.get('i')!,name:'Куриное мясо',id:'i',baseUnit:'g',source:'manual',aliases:[]})
    expect(await db.products.get('generic-ingredient:i')).toMatchObject({name:'Куриное мясо · Без марки'})
    expect(await db.products.get('p')).toEqual(ordinary)
    expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(journal)
    expect((await repo.forecast(MON)).ingredientNetDemand).toMatchObject([{coveredActual:q(50),coveredRequiringProduct:0,additionalShort:0}])
    await repo.purchaseIngredient({key:'after-rename',ingredientId:'i',quantity:q(50),unit:'g',purchasedOn:MON})
    await repo.markCooked('stock-renamed',MON)
    expect((await repo.stock()).reduce((sum,row)=>sum+row.remainingQty,0)).toBe(q(50))
    expect((await repo.mealsTable.get('stock-renamed'))?.snapshot).toEqual(meal!.snapshot)
    await db.products.update('generic-ingredient:i',{brand:'Тестовая марка'})
    const edited=await db.products.get('generic-ingredient:i')
    await cat.saveIngredient({...await db.ingredients.get('i')!,name:'Курица снова',id:'i',baseUnit:'g',source:'manual',aliases:[]})
    expect(await db.products.get('generic-ingredient:i')).toEqual(edited)
  })
  it('does not use a reserved generic ID edited into a branded product',async()=>{
    await cat.setPreferredProduct('i',undefined)
    const recipe=await new RecipeRepository(db).save({id:'generic-renamed',title:'Курица',servings:1,items:[{id:'one',ingredientId:'i',inputAmount:50,inputUnit:'g'}]})
    await repo.purchaseIngredient({key:'generic-edited',ingredientId:'i',quantity:q(100),unit:'g',purchasedOn:MON})
    await db.products.update('generic-ingredient:i',{brand:'Бренд'})
    await repo.scheduleCooking({id:'edited-cook',recipe,date:MON,cookServings:1,eatServings:1})
    await repo.markCooked('edited-cook',MON)
    expect((await repo.stock())[0]?.remainingQty).toBe(q(100))
    expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(0)
  })
  it('binding is partial, preserves frozen nutrition, propagates dependents incl skipped, keeps copies independent and actual stock atomic',async()=>{
    const recipe=await genericRecipe('lunch')
    const rows=await repo.scheduleCooking({id:'generic',recipe,date:MON,cookServings:4,eatServings:1,repeat:{end:TUE,days:[1,2]}})
    const source=rows[0]!,other=rows[1]!
    expect(rows.map(row=>row.snapshot.category)).toEqual(['lunch','lunch'])
    await new RecipeRepository(db).save({...recipe,category:'dinner'})
    expect((await new RecipeRepository(db).get(recipe.id))?.category).toBe('dinner')
    await repo.scheduleEating({id:'planned-dep',batchId:source.id,date:TUE,servings:1})
    await repo.scheduleEating({id:'skipped-dep',batchId:source.id,date:TUE,servings:1});await repo.skipMeal('skipped-dep')
    await repo.copyMeal({sourceId:source.id,id:'copy',date:THU})
    const nutrition=source.snapshot.perServing
    const sourceBefore=await repo.mealsTable.get(source.id)
    await cat.saveProduct({id:'grainSKU',ingredientId:'grain',name:'Крупа 500г',purchaseMode:'packaged',packageQty:q(500),packageUnit:'g',source:'label',nutrition:{basis:'per100g',kcal:300,proteinG:0,fatG:0,carbsG:0}})
    await cat.saveProduct({id:'p2',ingredientId:'i',name:'Курица другая',purchaseMode:'packaged',packageQty:q(500),packageUnit:'g',source:'manual'})
    await expect(repo.assignProduct({mealId:source.id,ingredientId:'grain',productId:'p2'})).rejects.toThrow(/не соответствует/)
    expect(await repo.mealsTable.get(source.id)).toEqual(sourceBefore)
    await repo.assignProduct({mealId:source.id,ingredientId:'grain',productId:'grainSKU'})
    let updated=(await repo.mealsTable.get(source.id))!
    expect(updated.snapshot.items.map(i=>i.productId)).toEqual(['grainSKU','grainSKU',undefined,'p'])
    expect(updated.snapshot.perServing).toEqual(nutrition)
    expect(updated.snapshot.category).toBe('lunch')
    expect((await repo.mealsTable.get('planned-dep'))?.snapshot).toEqual(updated.snapshot)
    expect((await repo.mealsTable.get('skipped-dep'))?.snapshot).toEqual(updated.snapshot)
    expect((await repo.mealsTable.get(other.id))?.snapshot).toEqual(other.snapshot)
    expect((await repo.mealsTable.get('copy'))?.snapshot).toEqual(source.snapshot)
    expect((await new RecipeRepository(db).get('generic'))?.items.map(i=>i.productId)).toEqual([undefined,undefined,undefined,'p'])
    expect((await db.ingredients.get('grain'))?.preferredProductId).toBeUndefined()
    await repo.purchase({key:'grain',productId:'grainSKU',quantity:q(250),unit:'g',purchasedOn:MON})
    await repo.purchase({key:'pinned',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    const lots=await repo.stock();const ops=await repo.operations()
    await expect(repo.markCooked(source.id,MON)).rejects.toThrow(/Крупа 500г/)
    expect(await repo.stock()).toEqual(lots);expect(await repo.operations()).toEqual(ops);expect((await repo.mealsTable.get(source.id))?.status).toBe('planned')
    await repo.assignProduct({mealId:source.id,ingredientId:'i',productId:'p2'})
    updated=(await repo.mealsTable.get(source.id))!
    expect(updated.snapshot.items.map(i=>i.productId)).toEqual(['grainSKU','grainSKU','p2','p'])
    expect(updated.snapshot.perServing).toEqual(nutrition)
    await expect(repo.assignProduct({mealId:source.id,ingredientId:'i',productId:'p'})).rejects.toThrow(/уже распределён/)
    expect(await repo.stock()).toEqual(lots);expect(await repo.operations()).toEqual(ops)
    await repo.purchase({key:'grain-topup',productId:'grainSKU',quantity:q(250),unit:'g',purchasedOn:MON})
    await repo.purchase({key:'other',productId:'p2',quantity:q(500),unit:'g',purchasedOn:MON})
    await Promise.all([repo.markCooked(source.id,MON),repo.markCooked(source.id,MON)])
    expect((await repo.stock()).filter(x=>x.productId==='grainSKU').reduce((sum,x)=>sum+x.remainingQty,0)).toBe(q(200))
    expect((await repo.stock()).find(x=>x.productId==='p2')?.remainingQty).toBe(q(300))
    expect((await repo.stock()).find(x=>x.productId==='p')?.remainingQty).toBe(q(400))
    expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(1)
    await expect(repo.assignProduct({mealId:source.id,ingredientId:'grain',productId:'grainSKU'})).rejects.toThrow(/запланированное/)
    expect((await repo.batchesTable.get(source.id))?.snapshot.perServing).toEqual(nutrition)
    expect((await repo.batchesTable.get(source.id))?.snapshot.category).toBe('lunch')
  })
  it('rejects invalid normalized unit and explicit/invalid preferred SKU without writes',async()=>{
    const recipe=await genericRecipe(),[m]=await repo.scheduleCooking({id:'bad',recipe,date:MON,cookServings:2,eatServings:2})
    await cat.saveProduct({id:'grainSKU',ingredientId:'grain',name:'Крупа',purchaseMode:'packaged',packageQty:q(500),packageUnit:'g',source:'manual'})
    const broken={...m!.snapshot,items:m!.snapshot.items.map((item,index)=>index===0?{...item,normalizedUnit:'ml' as const}:item)}
    await repo.mealsTable.update(m!.id,{snapshot:broken})
    await expect(repo.assignProduct({mealId:m!.id,ingredientId:'grain',productId:'grainSKU'})).rejects.toThrow(/Единицы/)
    expect((await repo.mealsTable.get(m!.id))?.snapshot).toEqual(broken)
    const ingredients=await cat.ingredients(),products=await cat.products()
    expect(()=>frozenSnapshot(recipe,ingredients.map(i=>i.id==='grain'?{...i,preferredProductId:'missing'}:i),products)).toThrow(/Товар/)
    expect(()=>frozenSnapshot({...recipe,items:recipe.items.map((i,index)=>index===0?{...i,productId:'missing'}:i)},ingredients,products)).toThrow(/Товар/)
  })
})

describe('direct eating of actual stock without a recipe or cooked batch',()=>{
  const date=MON, id='purchase:home'
  const receipt={key:'home',productId:'p',quantity:q(800),unit:'g' as const,purchasedOn:date,expiresOn:FRI}
  const schedule=(mealId:string,qty:number,day=MON,lotId=id)=>repo.scheduleDirectEating({id:mealId,lotId,date:day,quantity:q(qty),unit:'g'})
  it('records explicit existing stock once with distinct intent and returns exact viable lots',async()=>{
    expect(await Promise.all([repo.addExistingStock(receipt),repo.addExistingStock(receipt)])).toEqual([id,id])
    await expect(repo.purchase(receipt)).rejects.toThrow(/ключ/i)
    expect(await repo.stock()).toHaveLength(1);expect(await repo.operations()).toMatchObject([{kind:'purchase',note:'Запас дома',intent:JSON.stringify(['existing-stock','p',q(800),'g',MON,FRI])}])
    expect(await repo.directStock(MON)).toMatchObject([{lot:{id},product:{id:'p'},ingredient:{id:'i'},availableQty:q(800)}])
    expect(await repo.directStock(SAT)).toEqual([])
  })
  it('freezes exact SKU nutrition including zero, estimated ingredient fallback and amount; no saves until confirmation',async()=>{
    await cat.saveProduct({id:'p',ingredientId:'i',name:'Готовая курица',purchaseMode:'loose',packageUnit:'g',source:'manual',nutrition:{basis:'per100g',kcal:150,proteinG:0,fatG:null,carbsG:2}})
    await repo.addExistingStock(receipt)
    const row=await schedule('eat-direct',250)
    expect(row).toMatchObject({cookServings:0,eatServings:1,status:'planned',snapshot:{title:'Готовая курица',servings:1,items:[{productId:'p',ingredientId:'i',normalizedQty:q(250),normalizedUnit:'g'}],perServing:{kcal:{known:375,estimated:false},proteinG:{known:0,estimated:false},fatG:{known:10,estimated:true},carbsG:{known:5,estimated:false}}}})
    expect(row.recipeId).toBeUndefined();expect(row.batchId).toBeUndefined();expect(await repo.batches()).toEqual([]);expect(await repo.operations()).toHaveLength(1)
    expect((await repo.directStock(MON))[0]?.availableQty).toBe(q(550))
    await cat.saveProduct({id:'p',ingredientId:'i',name:'Новая этикетка',purchaseMode:'loose',packageUnit:'g',source:'manual',nutrition:{basis:'per100g',kcal:500,proteinG:2,fatG:0,carbsG:0}})
    await Promise.all([repo.markCooked('eat-direct',MON),repo.markCooked('eat-direct',MON)])
    expect((await repo.meals())[0]?.snapshot).toEqual(row.snapshot)
    expect((await repo.stock())[0]?.remainingQty).toBe(q(550));expect(await repo.batches()).toEqual([])
    expect((await repo.operations()).filter(o=>o.kind==='consume')).toMatchObject([{id:'eat-stock:eat-direct',idempotencyKey:'eat-stock:eat-direct',referenceId:'eat-direct',lines:[{lotId:id,beforeQty:q(800),afterQty:q(550),consumedQty:q(250)}]}])
    await expect(repo.reverseOperation({key:'undo',operationId:'eat-stock:eat-direct'})).rejects.toThrow(/Запись о еде нельзя отменить/)
  })
  it('does not guess piece weight or convert unknown nutrition bases; known ml data uses exact volume',async()=>{
    await cat.saveIngredient({id:'piece',name:'Печенье',aliases:[],baseUnit:'pcs',source:'manual'})
    await cat.saveProduct({id:'piece-p',ingredientId:'piece',name:'Готовое печенье',purchaseMode:'loose',packageUnit:'pcs',source:'manual',nutrition:{basis:'per100g',kcal:500,proteinG:0,fatG:20,carbsG:65}})
    await repo.addExistingStock({key:'piece',productId:'piece-p',quantity:q(3),unit:'pcs',purchasedOn:MON})
    const piece=await repo.scheduleDirectEating({id:'cookie',lotId:'purchase:piece',date:MON,quantity:q(1),unit:'pcs'})
    expect(Object.values(piece.snapshot.perServing).every(n=>n.status==='unknown'&&n.known===0&&!n.estimated)).toBe(true)
    await cat.saveIngredient({id:'drink',name:'Напиток',aliases:[],baseUnit:'ml',source:'manual'})
    await cat.saveProduct({id:'drink-p',ingredientId:'drink',name:'Готовый напиток',purchaseMode:'loose',packageUnit:'ml',source:'manual',nutrition:{basis:'per100ml',kcal:40,proteinG:0,fatG:null,carbsG:10}})
    await repo.addExistingStock({key:'drink',productId:'drink-p',quantity:q(500),unit:'ml',purchasedOn:MON})
    const drink=await repo.scheduleDirectEating({id:'drink',lotId:'purchase:drink',date:MON,quantity:q(125),unit:'ml'})
    expect(drink.snapshot.perServing).toMatchObject({kcal:{known:50,status:'complete'},proteinG:{known:0,status:'complete'},fatG:{status:'unknown'},carbsG:{known:12.5,status:'complete'}})
  })
  it('450ml actual intake with missing/incompatible data remains an event, exact compatible values and partial known subtotal survive',async()=>{
    await cat.saveIngredient({id:'drink-i',name:'Напиток тест',aliases:[],baseUnit:'ml',source:'manual'})
    const drink={id:'drink-incompatible',ingredientId:'drink-i',name:'Напиток на 100 г',purchaseMode:'packaged' as const,packageUnit:'ml' as const,packageQty:q(450),source:'manual' as const}
    await cat.saveProduct({...drink,nutrition:{basis:'per100g',kcal:40,proteinG:0,fatG:1,carbsG:5}})
    const lotId=await repo.purchase({key:'drink-unavailable',productId:drink.id,quantity:q(900),unit:'ml',purchasedOn:'2026-12-27'})
    for(const [id,date] of [['prior-unknown','2026-12-27'],['today-unknown',MON]]){
      const event=await repo.scheduleDirectEating({id:id!,lotId,date:date!,quantity:q(450),unit:'ml'})
      expect(event.snapshot.perServing.kcal.status).toBe('unknown')
      await repo.markCooked(id!,date!)
    }
    await cat.saveProduct({...drink,nutrition:{basis:'per100ml',kcal:22,proteinG:0,fatG:null,carbsG:4}})
    const corrected=await repo.recordProductEating({id:'known-prior',productId:drink.id,date:'2026-12-27',quantity:q(100),unit:'ml'})
    expect(corrected.snapshot.perServing.kcal).toMatchObject({known:22,status:'complete'})
    const analytics=buildNutritionAnalytics(await repo.meals(),'2026-12-27',MON)
    expect(analytics.days[0]?.actual).toMatchObject({events:2,totals:{kcal:{known:22,status:'partial'}}})
    expect(analytics.days[1]?.actual).toMatchObject({events:1,totals:{kcal:{known:0,status:'unknown'}}})
    expect((await repo.meals()).find(m=>m.id==='today-unknown')?.snapshot.perServing.kcal.status).toBe('unknown')
    const known=await repo.recordProductEating({id:'new-known',productId:drink.id,date:TUE,quantity:q(450),unit:'ml'})
    expect(known.snapshot.perServing).toMatchObject({kcal:{known:99,status:'complete'},proteinG:{known:0,status:'complete'},fatG:{status:'unknown'}})
    await cat.saveIngredient({id:'fallback-i',name:'Напиток справочный',aliases:[],baseUnit:'ml',source:'manual',defaultNutrition:{basis:'per100ml',kcal:40,proteinG:0,fatG:null,carbsG:10}})
    await cat.saveProduct({...drink,id:'fallback-p',ingredientId:'fallback-i',nutrition:undefined})
    const fallback=await repo.recordProductEating({id:'fallback',productId:'fallback-p',date:TUE,quantity:q(450),unit:'ml'})
    expect(fallback.snapshot.perServing).toMatchObject({kcal:{known:180,status:'complete',estimated:true},proteinG:{known:0,status:'complete',estimated:true},fatG:{status:'unknown'}})
    expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(2);expect(await repo.batches()).toHaveLength(0)
  })
  it('reserves across dates and concurrent requests; copy freezes historical nutrition, move checks inclusive expiry, skip releases',async()=>{
    await repo.addExistingStock(receipt)
    const result=await Promise.allSettled([schedule('a',500),schedule('b',500)])
    expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1)
    const first=(await repo.meals())[0]!
    await expect(repo.copyMeal({sourceId:first.id,id:'too',date:TUE})).rejects.toThrow(/недостаточно/)
    await schedule('small',100,TUE)
    const copy=await repo.copyMeal({sourceId:'small',id:'copy',date:FRI})
    expect(copy.snapshot).toEqual((await repo.meals()).find(m=>m.id==='small')!.snapshot)
    await expect(repo.moveMeal('copy',SAT)).rejects.toThrow(/недоступна/);await repo.moveMeal('copy',MON)
    await repo.skipMeal(first.id)
    expect((await repo.directStock(MON))[0]?.availableQty).toBe(q(600))
    await expect(repo.markCooked(first.id,MON)).rejects.toThrow(/пропущено/)
    expect(await repo.operations()).toHaveLength(1)
  })
  it('rejects wrong unit, impossible dates, missing lot, fractional ticks and expired actual eating atomically',async()=>{
    await repo.addExistingStock(receipt)
    await expect(schedule('early',100,'2026-12-27')).rejects.toThrow()
    await expect(schedule('expired',100,SAT)).rejects.toThrow()
    await expect(schedule('missing',100,MON,'missing')).rejects.toThrow()
    await expect(repo.scheduleDirectEating({id:'bad',lotId:id,date:MON,quantity:123,unit:'ml'})).rejects.toThrow()
    for(const quantity of [0,-1,1.5,Infinity,NaN])await expect(repo.scheduleDirectEating({id:'bad',lotId:id,date:MON,quantity,unit:'g'})).rejects.toThrow()
    await schedule('late',100,FRI)
    await expect(repo.markCooked('late',SAT)).rejects.toThrow(/просрочена/)
    await expect(repo.markCooked('late','2026-12-27')).rejects.toThrow()
    await expect(repo.markCooked('late',FRI,SAT)).rejects.toThrow(/приготовлению/)
    expect((await repo.stock())[0]?.remainingQty).toBe(q(800));expect(await repo.operations()).toHaveLength(1)
  })
  it('stock correction leaves direct shortage visible; no automatic alternative lot or shopping purchase',async()=>{
    await repo.addExistingStock(receipt);await schedule('direct',500,TUE)
    await repo.purchase({...receipt,key:'other',quantity:q(800)})
    await repo.adjust({key:'adjust',lotId:id,remainingQty:q(300)})
    const f=await repo.forecast(MON)
    expect(f.purchases).toEqual([]);expect(f.demand).toMatchObject([{date:TUE,productId:'p',quantity:q(500),mealIds:['direct'],recipeIds:[]}])
    expect(f.warnings).toContainEqual(expect.objectContaining({code:'shortage',mealId:'direct',qty:q(200)}))
    expect(f.days[1]?.coverage).toMatchObject([{needed:q(500),covered:q(300),short:q(200)}])
    await expect(repo.markCooked('direct',TUE)).rejects.toThrow(/недостаточно/)
    expect((await repo.stock()).find(l=>l.id==='purchase:other')?.remainingQty).toBe(q(800))
    expect((await repo.meals())[0]?.status).toBe('planned')
  })
  it('cooking FEFO respects exact-lot reservation even later or outside horizon; journal before/after uses actual not free amount',async()=>{
    await repo.addExistingStock(receipt);await schedule('direct',500,FRI)
    await repo.purchase({...receipt,key:'other',quantity:q(500),expiresOn:SUN})
    await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2})
    const f=await repo.forecast(MON);expect(f.purchases).toEqual([]);expect(f.days[0]?.remaining.p).toBe(q(800));expect(f.days[4]?.remaining.p).toBe(q(300))
    await repo.markCooked('cook',MON)
    expect((await repo.operations()).find(o=>o.id==='cook:cook')?.lines).toMatchObject([{lotId:id,beforeQty:q(800),afterQty:q(500),consumedQty:q(300)},{lotId:'purchase:other',beforeQty:q(500),afterQty:q(300),consumedQty:q(200)}])
    await repo.markCooked('direct',FRI)
    expect((await repo.stock()).map(l=>l.remainingQty).sort()).toEqual([0,q(300)])
    expect(await repo.batches()).toHaveLength(1)
  })
  it('does not steal reserved amount if a cook lacks free stock; purchases forecast only unreserved shortage',async()=>{
    await repo.addExistingStock(receipt);await schedule('direct',500,FRI)
    await repo.scheduleCooking({id:'cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2})
    const f=await repo.forecast(MON);expect(f.purchases).toMatchObject([{purchaseQty:q(500),neededQty:q(200)}])
    await expect(repo.markCooked('cook',MON)).rejects.toThrow(/не хватает/i)
    expect((await repo.stock())[0]?.remainingQty).toBe(q(800))
    await repo.skipMeal('direct');await repo.markCooked('cook',MON)
    expect((await repo.stock())[0]?.remainingQty).toBe(q(300))
  })
})

describe('net ingredient shopping forecast remains read-only',()=>{
 it('counts free actual lots, combines remaining Mon/Thu on explicit expiry and preserves every actual record',async()=>{
  await cat.setPreferredProduct('i',undefined)
  const recipe=await new RecipeRepository(db).save({id:'generic-net',title:'Котлеты',servings:2,items:[{id:'generic-net-row',ingredientId:'i',inputAmount:200,inputUnit:'g'}]})
  await repo.scheduleCooking({id:'monday',recipe,date:MON,cookServings:2,eatServings:2})
  await repo.scheduleCooking({id:'thursday',recipe,date:THU,cookServings:2,eatServings:2})
  await repo.purchase({key:'receipt-net',productId:'p',quantity:q(100),unit:'g',purchasedOn:MON,expiresOn:FRI})
  const before={stock:await repo.stock(),ops:await repo.operations(),meals:await repo.meals(),settings:await repo.settings(),batches:await repo.batches()}
  const f=await repo.forecast(MON,{i:FRI})
  expect(f.ingredientNetDemand).toMatchObject([{date:MON,coveredActual:q(100),short:q(100)},{date:THU,coveredActual:0,short:q(200)}])
  expect(f.ingredientPurchaseSuggestions).toMatchObject([{quantity:q(300),dates:[MON,THU],evidence:'entered-date',expiresOn:FRI}])
  expect(f.purchases).toEqual([])
  expect({stock:await repo.stock(),ops:await repo.operations(),meals:await repo.meals(),settings:await repo.settings(),batches:await repo.batches()}).toEqual(before)
  // Optional actual cooking records nutrition and a batch but does not
  // retroactively consume the free stock that the forecast had projected.
  await repo.markCooked('monday',MON)
  expect(await repo.stock()).toEqual(before.stock)
  expect(await repo.operations()).toEqual(before.ops)
  expect(await repo.batches()).toMatchObject([{id:'monday',producedServings:2,remainingServings:0}])
  const after=await repo.forecast(MON,{i:FRI})
  expect(after.ingredientNetDemand).toMatchObject([{date:THU,coveredActual:q(100),additionalShort:q(100)}])
  expect(after.ingredientNetDemand).toHaveLength(1)
  expect(after.ingredientPurchaseSuggestions).toMatchObject([{quantity:q(100),dates:[THU]}])
  expect(await repo.operations()).toEqual(before.ops)
 })
})

describe('indefinite cooking series persistence and atomic occurrence actions',()=>{
 const SERIES='weekly-cutlets'
 async function startSeries(){
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   const recipe=(await new RecipeRepository(db).get('r'))!
   const input={id:SERIES,recipe,start:MON,days:[1,4] as const,cookServings:2,eatServings:1}
   const [a,b]=await Promise.all([repo.createCookingSeries(input),repo.createCookingSeries(input)])
   expect(a).toEqual(b);expect(await repo.cookingSeries()).toHaveLength(1)
   return a
 }
 it('persists rule only, projects forecast/read-only calendar and freezes old recipe',async()=>{
   const rule=await startSeries()
   expect(await repo.meals()).toEqual([])
   expect((await repo.calendarMeals(MON,SUN)).map(m=>m.date)).toEqual([MON,THU])
   expect((await repo.forecast(MON)).demand.map(m=>[m.date,m.quantity])).toEqual([[MON,q(500)],[THU,q(500)]])
   expect(await repo.meals()).toEqual([]);expect(await repo.operations()).toEqual([])
   await new RecipeRepository(db).save({id:'r',title:'Изменено',servings:2,items:[{id:'item',ingredientId:'i',productId:'p',inputAmount:200,inputUnit:'g'}]})
   expect((await repo.calendarMeals(MON,SUN))[0]?.snapshot).toEqual(rule.snapshot)
   repo=new PlanningRepository(db,()=>MON+'T12:00:00Z',()=>FRI)
   expect((await repo.calendarMeals(MON,SUN))).toEqual([])
   expect((await repo.calendarMeals('2027-01-04','2027-01-10')).map(r=>r.date)).toEqual(['2027-01-04','2027-01-07'])
   expect(await repo.meals()).toEqual([])
 })
 it('projects generic ingredient net shortage and optional cooking without a SKU or stock write',async()=>{
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   await cat.setPreferredProduct('i',undefined)
   const recipe=await new RecipeRepository(db).save({id:'recurring-generic',title:'Котлеты без товара',servings:2,items:[{id:'generic-ingredient',ingredientId:'i',inputAmount:200,inputUnit:'g'}]})
   const rule=await repo.createCookingSeries({id:'weekly-generic',recipe,start:MON,days:[1,4],cookServings:2,eatServings:2})
   await repo.purchase({key:'weekly-generic-receipt',productId:'p',quantity:q(100),unit:'g',purchasedOn:MON,expiresOn:FRI})
   const before={stock:await repo.stock(),ops:await repo.operations(),meals:await repo.meals()}
   const forecast=await repo.forecast(MON,{i:FRI})
   expect(forecast.ingredientNetDemand).toMatchObject([{date:MON,coveredActual:q(100),short:q(100)},{date:THU,coveredActual:0,short:q(200)}])
   expect(forecast.ingredientPurchaseSuggestions).toMatchObject([{quantity:q(300),dates:[MON,THU],evidence:'entered-date'}])
   expect({stock:await repo.stock(),ops:await repo.operations(),meals:await repo.meals()}).toEqual(before)
   await repo.markCooked(rule.id+':'+MON,MON)
   expect(await repo.stock()).toEqual(before.stock);expect(await repo.operations()).toEqual(before.ops)
   const after=await repo.forecast(MON,{i:FRI})
   expect(after.ingredientNetDemand).toMatchObject([{date:THU,coveredActual:q(100),additionalShort:q(100)}])
   expect(await repo.meals()).toHaveLength(1)
 })
 it('failed cook rolls back implicit materialization, retry actual stock debits once, skips/moves do not regenerate',async()=>{
   await startSeries()
   const id=SERIES+':'+MON
   await expect(repo.markCooked(id,MON)).rejects.toThrow(/Не хватает/)
   expect(await repo.meals()).toEqual([])
   await repo.purchase({key:'series-receipt',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
   await Promise.all([repo.markCooked(id,MON),repo.markCooked(id,MON)])
   expect((await repo.meals())[0]).toMatchObject({id,status:'cooked',recurrence:{seriesId:SERIES,originalDate:MON}})
   expect(await repo.operations()).toHaveLength(2);expect((await repo.stock())[0]?.remainingQty).toBe(0)
   await repo.moveMeal(SERIES+':'+THU,FRI)
   const calendar=await repo.calendarMeals(MON,SUN)
   expect(calendar.map(m=>[m.id,m.date,m.status])).toEqual([[id,MON,'cooked'],[SERIES+':'+THU,FRI,'planned']])
   await repo.skipMeal(SERIES+':'+THU)
   expect((await repo.calendarMeals(MON,SUN)).find(m=>m.id===SERIES+':'+THU)?.status).toBe('skipped')
   expect(await repo.operations()).toHaveLength(2)
 })
 it('atomic dependent portion reservation, stale disable preview rejected, history and moved exceptions retained',async()=>{
   await startSeries()
   const first=SERIES+':'+MON,second=SERIES+':'+THU
   const initial=await repo.previewDisableCookingSeries(SERIES)
   expect(initial.cancelIds).toEqual([])
   await expect(repo.scheduleEating({id:'too-many',batchId:first,date:TUE,servings:2})).rejects.toThrow(/недостаточно/)
   expect(await repo.meals()).toEqual([])
   await repo.scheduleEating({id:'eat',batchId:first,date:TUE,servings:1})
   await repo.moveMeal(second,FRI)
   const preview=await repo.previewDisableCookingSeries(SERIES)
   expect(preview.retainedIds).toEqual([{id:first,reason:'dependency'},{id:second,reason:'moved'}])
   await expect(repo.disableCookingSeries(SERIES,initial)).rejects.toThrow(/изменились/)
   expect((await repo.cookingSeries())[0]?.disabledFrom).toBeUndefined()
   await repo.disableCookingSeries(SERIES,preview)
   expect((await repo.cookingSeries())[0]?.disabledFrom).toBe(MON)
   expect((await repo.calendarMeals('2027-01-04','2027-01-10')).filter(m=>m.date>FRI)).toEqual([])
   expect(await repo.meals()).toHaveLength(3);expect(await repo.operations()).toEqual([])
   await expect(repo.skipMeal(SERIES+':2027-01-04')).rejects.toThrow(/недоступно/)
 })
 it('copy of projection is independent; recipe/product/ingredient deletion guards include rules',async()=>{
   await startSeries();const original=SERIES+':'+MON
   const copied=await repo.copyMeal({sourceId:original,id:'independent',date:TUE})
   expect(copied.recurrence).toBeUndefined()
   const preview=await repo.previewDisableCookingSeries(SERIES)
   expect(preview.cancelIds).toEqual([original])
   await repo.disableCookingSeries(SERIES,preview)
   expect((await repo.meals()).find(m=>m.id===original)?.status).toBe('skipped')
   expect((await repo.meals()).find(m=>m.id==='independent')?.status).toBe('planned')
   await expect(new RecipeRepository(db).delete('r')).rejects.toThrow(/серии/)
   await expect(cat.deleteProduct('p')).rejects.toThrow(/серии/)
   await expect(cat.deleteIngredient('i')).rejects.toThrow(/серии/)
 })
})

describe('analytics future series projection',()=>{
 it('projects explicit selected period and its prior/rolling context in bounded chunks, without history backfill or writes',async()=>{
  const {addDays,weekday}=await import('../../domain/forecast')
  const {buildNutritionAnalytics,dateSeries}=await import('../../domain/analytics')
  repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
  const recipe=(await new RecipeRepository(db).get('r'))!
  await repo.createCookingSeries({id:'analytics-weekly',recipe,start:MON,days:[1,4],cookServings:2,eatServings:2})
  const start='2027-01-04',end=addDays(start,365)
  const projected=await repo.analyticsMeals(start,end)
  const a=buildNutritionAnalytics(projected,start,end)
  expect(a.summary.dayCount).toBe(366)
  expect(projected.filter(m=>m.date>=start&&m.date<=end)).toHaveLength(dateSeries(start,end).filter(d=>[1,4].includes(weekday(d))).length)
  expect(a.summary.planned.events).toBe(0)
  expect(a.summary.actual.events).toBe(0)
  expect(projected.filter(m=>m.date<start)).toHaveLength(2) // only Monday/Thursday from today onward
  expect(a.previous.planned.events).toBe(0)
  expect(a.days[0]?.rolling7.planned.kcal.recordedDays).toBe(0)
  expect(await repo.meals()).toEqual([]);expect(await repo.operations()).toEqual([])
  await expect(repo.analyticsMeals(start,addDays(start,366))).rejects.toThrow(/366/)
  await repo.skipMeal('analytics-weekly:'+MON)
  repo=new PlanningRepository(db,()=>FRI+'T12:00:00.000Z',()=>FRI)
  const past=await repo.analyticsMeals(MON,THU)
  expect(past).toMatchObject([{id:'analytics-weekly:'+MON,status:'skipped'}])
  expect(buildNutritionAnalytics(past,MON,THU).summary.completion).toEqual({intended:0,confirmed:0,skipped:0,pending:0})
  expect(await repo.meals()).toHaveLength(1);expect(await repo.operations()).toEqual([])
 })
})
describe('explicit ingredient quick purchase',()=>{
 async function setupGeneric(){
  repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
  await cat.setPreferredProduct('i',undefined)
  await cat.saveIngredient({id:'eggs',name:'Яйца тест',aliases:[],baseUnit:'pcs',source:'manual'})
  const recipe=await new RecipeRepository(db).save({id:'generic-quick',title:'Гречка и яйца',servings:1,items:[
    {id:'quick-grain',ingredientId:'i',inputAmount:80,inputUnit:'g'},
    {id:'quick-eggs',ingredientId:'eggs',inputAmount:2,inputUnit:'pcs'}
  ]})
  await repo.scheduleCooking({id:'quick-plan',recipe,date:MON,cookServings:1,eatServings:1})
  await cat.setPreferredProduct('i','p') // preserve existing unassigned plan; never select this SKU
 }
 const grain={key:'quick-grain',ingredientId:'i',date:MON,quantity:q(80),unit:'g' as const,purchasedOn:MON}
 it('records 80g and 2 pieces in canonical loose lots; idempotent retry, stale distinct keys reject; strict backup round-trip',async()=>{
  await setupGeneric();const before=await repo.meals()
  const forecast=await repo.forecast(MON)
  expect(forecast.ingredientNetDemand).toMatchObject([{ingredientId:'eggs',additionalShort:q(2),unit:'pcs'},{ingredientId:'i',additionalShort:q(80),unit:'g'}])
  expect(await Promise.all([repo.purchaseIngredientNeed(grain),repo.purchaseIngredientNeed(grain)])).toEqual(['purchase:quick-grain','purchase:quick-grain'])
  await expect(repo.purchaseIngredientNeed({...grain,key:'quick-again'})).rejects.toThrow(/Потребность изменилась/)
  await repo.purchaseIngredientNeed({key:'quick-eggs',ingredientId:'eggs',date:MON,quantity:q(2),unit:'pcs',purchasedOn:MON})
  expect((await cat.products()).find(p=>p.id==='generic-ingredient:i')).toMatchObject({name:'Курица · Без марки',ingredientId:'i',source:'manual',purchaseMode:'loose',packageUnit:'g'})
  const generic=(await cat.products()).filter(p=>p.id.startsWith('generic-ingredient:'))
  expect(generic).toHaveLength(2);for(const item of generic){expect(item).not.toHaveProperty('brand');expect(item).not.toHaveProperty('gtin14');expect(item).not.toHaveProperty('nutrition');expect(item).not.toHaveProperty('packageQty');expect(item).not.toHaveProperty('shelfLifeDays')}
  expect(await repo.stock()).toEqual(expect.arrayContaining([expect.objectContaining({productId:'generic-ingredient:i',remainingQty:q(80),unit:'g',expiresOn:undefined}),expect.objectContaining({productId:'generic-ingredient:eggs',remainingQty:q(2),unit:'pcs'})]))
  expect(await repo.operations()).toHaveLength(2)
  expect((await repo.forecast(MON)).ingredientNetDemand.map(r=>r.additionalShort)).toEqual([0,0])
  expect(await repo.meals()).toEqual(before);expect(await repo.batches()).toEqual([])
  expect((await cat.ingredients()).find(i=>i.id==='i')?.preferredProductId).toBe('p')
  const {exportPlanningBackup,restorePlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
  const stamp=MON+'T12:00:00.000Z',backup=await exportPlanningBackup(db,stamp)
  expect(inspectPlanningBackup(backup).data.stockLots).toHaveLength(2)
  const target=new MoreFoodDatabase('quick-restore-'+crypto.randomUUID())
  try{await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,stamp)).toBe(backup)}finally{await target.delete()}
 })
 it('rolls back new canonical product and stock on journal failure; prohibits altered canonical and stale qty',async()=>{
  await setupGeneric()
  await expect(repo.purchaseIngredientNeed({...grain,quantity:q(79)})).rejects.toThrow(/Потребность изменилась/)
  expect(await repo.stock()).toEqual([])
  const fail=()=>{throw new Error('simulated journal failure')}
  db.stockOperations.hook('creating',fail)
  try{await expect(repo.purchaseIngredientNeed(grain)).rejects.toThrow(/simulated journal failure/)}finally{db.stockOperations.hook('creating').unsubscribe(fail)}
  expect(await db.products.get('generic-ingredient:i')).toBeUndefined()
  expect(await repo.stock()).toEqual([]);expect(await repo.operations()).toEqual([])
  await cat.saveProduct({id:'generic-ingredient:i',ingredientId:'i',name:'Курица · Без марки',brand:'Не тот SKU',purchaseMode:'loose',packageUnit:'g',source:'manual'})
  await expect(repo.purchaseIngredientNeed(grain)).rejects.toThrow(/изменена/)
  expect(await repo.stock()).toEqual([]);expect(await repo.operations()).toEqual([])
 })
 it('reuses only a canonical product for later distinct remaining demand',async()=>{
  await setupGeneric();await repo.purchaseIngredientNeed(grain)
  const recipe=(await new RecipeRepository(db).get('generic-quick'))!
  await cat.setPreferredProduct('i',undefined)
  await repo.scheduleCooking({id:'quick-later',recipe,date:TUE,cookServings:1,eatServings:1})
  const next={...grain,key:'quick-later',date:TUE}
  await repo.purchaseIngredientNeed(next)
  expect((await cat.products()).filter(p=>p.id==='generic-ingredient:i')).toHaveLength(1)
  expect((await repo.stock()).filter(l=>l.productId==='generic-ingredient:i').map(l=>l.remainingQty)).toEqual([q(80),q(80)])
 })
})

it('quick ingredient purchase can cover a projected weekly occurrence in the same v8 transaction',async()=>{
 repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
 await cat.setPreferredProduct('i',undefined)
 const recipe=await new RecipeRepository(db).save({id:'quick-weekly',title:'Гречка в серии',servings:1,items:[{id:'quick-weekly-row',ingredientId:'i',inputAmount:80,inputUnit:'g'}]})
 await repo.createCookingSeries({id:'quick-weekly-rule',recipe,start:MON,days:[1],cookServings:1,eatServings:1})
 const before=await repo.cookingSeries()
 expect((await repo.forecast(MON)).ingredientNetDemand).toMatchObject([{date:MON,additionalShort:q(80)}])
 await repo.purchaseIngredientNeed({key:'quick-weekly-buy',ingredientId:'i',date:MON,quantity:q(80),unit:'g',purchasedOn:MON})
 expect((await repo.forecast(MON)).ingredientNetDemand).toMatchObject([{date:MON,coveredActual:q(80),additionalShort:0}])
 expect(await repo.meals()).toEqual([]);expect(await repo.cookingSeries()).toEqual(before)
 expect(await repo.stock()).toMatchObject([{productId:'generic-ingredient:i',remainingQty:q(80)}])
 expect(await repo.operations()).toHaveLength(1)
})

describe('ready meal quick eat and separate cooking',()=>{
 it('classifies explicit expiry, copy, and stock adjustment refusals without private input in diagnostics',async()=>{
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   const {journal}=await import('../diagnostics/journal')
   const spy=vi.spyOn(journal,'record')
   try{
     await expect(repo.setBatchExpiry({batchId:'SECRET_BATCH'})).rejects.toMatchObject({code:'NOT_FOUND'})
     await expect(repo.copyMeal({id:'new',sourceId:'SECRET_SOURCE',date:MON})).rejects.toMatchObject({code:'INVALID_STATE'})
     await expect(repo.adjust({key:'',lotId:'SECRET_LOT',remainingQty:-1,note:'SECRET_NOTE'})).rejects.toMatchObject({code:'invalid'})
     await expect(repo.recordScannedEating({id:'SECRET_EAT',date:MON,consumption:{gtin14:'04006381333931',name:'SECRET_PRODUCT',quantity:-1,unit:'g',nutrition:{basis:'per100g',kcal:100,proteinG:0,fatG:0,carbsG:0},source:'manual'}})).rejects.toMatchObject({name:'ValidationError'})
     const terminals=spy.mock.calls.filter(c=>c[0]!=='database'&&c[2]!=='started')
     expect(terminals.map(c=>[c[0],c[1],c[2],c[4]])).toEqual([
       ['planning','setBatchExpiry','rejected','NOT_FOUND'],['planning','copyMeal','rejected','INVALID_STATE'],['stock','adjust','rejected','invalid'],['planning','recordScannedEating','rejected','invalid']
     ])
     expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET')
   }finally{spy.mockRestore()}
 })

 it('diagnoses actual missing stock separately from a successful retry with safe aggregate details',async()=>{
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   const {journal}=await import('../diagnostics/journal')
   const [planned]=await repo.scheduleCooking({id:'diag-cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0})
   const log=vi.spyOn(journal,'record')
   try{
     await expect(repo.markCooked(planned!.id,MON)).rejects.toThrow(/Не хватает/)
     expect((await repo.meals())[0]).toMatchObject({status:'planned'})
     await repo.addExistingStock({key:'diag-stock',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
     await repo.markCooked(planned!.id,MON)
     const terminals=log.mock.calls.filter(c=>c[1]==='markCooked'&&c[2]!=='started')
     expect(terminals[0]).toEqual(['planning','markCooked','rejected',expect.any(Number),'INSUFFICIENT_STOCK',expect.objectContaining({context:expect.objectContaining({transaction:'rolledBack',missingIngredientsCount:1,requiredIngredientsCount:1})})])
     expect(terminals[1]).toEqual(['planning','markCooked','success',expect.any(Number),undefined,expect.objectContaining({context:expect.objectContaining({transaction:'committed',missingIngredientsCount:0,requiredIngredientsCount:1})})])
     expect(terminals[0]![5]?.trace?.traceId).not.toBe(terminals[1]![5]?.trace?.traceId)
     const txs=log.mock.calls.filter(c=>c[0]==='database'&&c[1]==='transaction'&&c[2]!=='started')
     expect(txs).toEqual(expect.arrayContaining([
       expect.arrayContaining(['database','transaction','rejected',expect.any(Number),'INSUFFICIENT_STOCK',expect.objectContaining({context:{transaction:'notCommitted'}})]),
       expect.arrayContaining(['database','transaction','success',expect.any(Number),undefined,expect.objectContaining({context:{transaction:'committed'}})])
     ]))
     expect(txs[0]![5]?.trace).toMatchObject({traceId:terminals[0]![5]?.trace?.traceId,parentSpanId:terminals[0]![5]?.trace?.spanId})

     expect(JSON.stringify(terminals)).not.toContain('diag-cook')
   }finally{log.mockRestore()}
 })

 it('cooking-only confirmation preserves all portions and does not create actual food intake, then quick eat is atomic/idempotent',async()=>{
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   await repo.purchase({key:'quick-stock',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
   const [planned]=await repo.scheduleCooking({id:'legacy-combined',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2})
   await repo.markCooked(planned!.id,MON,FRI,true)
   expect((await repo.batches())[0]).toMatchObject({remainingServings:2,producedServings:2})
   expect((await repo.meals())[0]).toMatchObject({status:'cooked',eatServings:0})
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   await repo.scheduleEating({id:'reserve',batchId:planned!.id,date:TUE,servings:0.5})
   const {journal}=await import('../diagnostics/journal')
   const log=vi.spyOn(journal,'record')
   const input={id:'eat-now',batchId:planned!.id,servings:1.5}
   const results=await (async()=>{try{
     await expect(repo.eatCookedBatchNow({id:'too-much',batchId:planned!.id,servings:2})).rejects.toThrow(/порций/)
     const values=await Promise.all([repo.eatCookedBatchNow(input),repo.eatCookedBatchNow(input)])
     expect(log.mock.calls.filter(c=>c[0]==='planning'&&c[2]!=='started').map(c=>c.slice(0,3))).toEqual([['planning','eatCookedBatchNow','rejected'],['planning','eatCookedBatchNow','success'],['planning','eatCookedBatchNow','success']])
     return values
   }finally{log.mockRestore()}})()
   expect(results[0]).toEqual(results[1]);expect(results[0]).toMatchObject({actualDate:MON,status:'cooked',cookServings:0,eatServings:1.5,immediateBatchConsumption:true,actualTime:new Date(MON+'T12:00:00Z').toTimeString().slice(0,5)})
   expect((await repo.meals()).find(m=>m.id===planned!.id)).not.toHaveProperty('actualTime')
   expect((await repo.batches())[0]).toMatchObject({remainingServings:0.5})
   expect((await repo.operations()).filter(o=>o.kind==='consume')).toHaveLength(1)
   expect((await repo.meals()).filter(m=>m.id==='eat-now')).toHaveLength(1)
   await expect(repo.eatCookedBatchNow({...input,servings:1})).rejects.toThrow(/другим количеством/)
   const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
   const stamp=MON+'T12:00:00.000Z',backup=await exportPlanningBackup(db,stamp)
   expect(inspectPlanningBackup(backup).data.mealPlans.find(m=>m.id===input.id)?.immediateBatchConsumption).toBe(true)
   const legacy=JSON.parse(backup);legacy.schemaVersion=9;delete legacy.localePreference
   for(const row of legacy.tables.mealPlans)delete row.actualTime
   expect(inspectPlanningBackup(JSON.stringify(legacy)).data).toEqual({...inspectPlanningBackup(backup).data,mealPlans:inspectPlanningBackup(backup).data.mealPlans.map(({actualTime,...meal})=>{void actualTime;return meal})})
   const target=new MoreFoodDatabase('ready-backup-test-'+crypto.randomUUID())
   try{await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,stamp)).toBe(backup)}finally{await target.delete()}
 })
 it('only confirmed expired facts debit free portions; disposal is atomic and backup preserves history',async()=>{
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>MON)
   await repo.purchase({key:'expired-stock',productId:'p',quantity:q(1000),unit:'g',purchasedOn:MON})
   await repo.scheduleCooking({id:'expired-cook',recipe:makeRecipe(),date:MON,cookServings:3,eatServings:0})
   await repo.markCooked('expired-cook',MON,TUE,true)
   await repo.scheduleEating({id:'expired-reserve',batchId:'expired-cook',date:TUE,servings:1})
   repo=new PlanningRepository(db,()=>FRI+'T12:00:00.000Z',()=>FRI)
   const input={id:'expired-fact',batchId:'expired-cook',servings:1}
   await expect(repo.eatCookedBatchNow(input)).rejects.toThrow(/предупреждение/)
   await expect(repo.eatCookedBatchNow({...input,confirmedExpiredOn:MON})).rejects.toThrow(/срок/i)
   const confirmed={...input,confirmedExpiredOn:TUE}
   await Promise.all([repo.eatCookedBatchNow(confirmed),repo.eatCookedBatchNow(confirmed)])
   expect((await repo.batches())[0]?.remainingServings).toBe(2)
   const discard={id:'expired-discard',batchId:'expired-cook',servings:2,confirmedExpiredOn:TUE}
   await expect(repo.discardExpiredBatch(discard)).rejects.toThrow(/запланированные/)
   await repo.skipMeal('expired-reserve')
   const before=await repo.meals()
   await Promise.all([repo.discardExpiredBatch(discard),repo.discardExpiredBatch(discard)])
   expect(await repo.meals()).toEqual(before)
   expect((await repo.batches())[0]).toMatchObject({remainingServings:0,discarded:{id:discard.id,servings:2,date:FRI,expiresOn:TUE}})
   const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
   const stamp=FRI+'T12:00:00.000Z',backup=await exportPlanningBackup(db,stamp)
   expect(inspectPlanningBackup(backup).data.mealPlans.find(m=>m.id===input.id)?.expiredAtConsumption).toBe(TUE)
   const target=new MoreFoodDatabase('expired-backup-'+crypto.randomUUID())
   try{await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,stamp)).toBe(backup)}finally{await target.delete()}
   for(const tamper of [
     (x:ReturnType<typeof JSON.parse>)=>{x.tables.cookedBatches[0].discarded.servings=1},
     (x:ReturnType<typeof JSON.parse>)=>{x.tables.cookedBatches[0].discarded.date=THU},
     (x:ReturnType<typeof JSON.parse>)=>{x.tables.mealPlans.find((m:{id:string})=>m.id===input.id).expiredAtConsumption=FRI},
     (x:ReturnType<typeof JSON.parse>)=>{x.schemaVersion=9;delete x.localePreference},
   ]){
     const broken=JSON.parse(backup);tamper(broken)
     expect(()=>inspectPlanningBackup(JSON.stringify(broken))).toThrow()
   }
 })
 it('legacy future cooking offers the full quantity for explicit planned eating without changing an old confirmed meal',async()=>{
   await repo.purchase({key:'legacy-stock',productId:'p',quantity:q(1000),unit:'g',purchasedOn:MON})
   const [old]=await repo.scheduleCooking({id:'old-combined',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:1})
   await repo.markCooked(old!.id,MON)
   const [future]=await repo.scheduleCooking({id:'planned-combined',recipe:makeRecipe(),date:TUE,cookServings:2,eatServings:2})
   await repo.scheduleEating({id:'planned-for-future',batchId:future!.id,date:TUE,servings:2,cookOnly:true})
   await expect(repo.scheduleEating({id:'excess',batchId:future!.id,date:TUE,servings:0.001,cookOnly:true})).rejects.toThrow(/недостаточно/)
   await repo.markCooked(future!.id,TUE,FRI,true)
   const rows=await repo.meals()
   expect(rows.find(m=>m.id===old!.id)).toMatchObject({status:'cooked',eatServings:1})
   expect(rows.find(m=>m.id===future!.id)).toMatchObject({status:'cooked',eatServings:0})
   expect((await repo.batches()).find(b=>b.id===future!.id)?.remainingServings).toBe(2)
   await repo.markCooked('planned-for-future',TUE)
   expect((await repo.batches()).find(b=>b.id===future!.id)?.remainingServings).toBe(0)
 })
})

describe('time of actual intake',()=>{
 it('persists explicit local HH:mm including past dates, never infers time from a date or update clock',async()=>{
   repo=new PlanningRepository(db,()=>MON+'T12:00:00.000Z',()=>SUN)
   const input={id:'timed-scan',productId:'p',date:MON,quantity:q(125),unit:'g' as const,actualTime:'05:59'}
   const original=await repo.recordProductEating(input)
   expect(original.actualTime).toBe('05:59')
   expect(await repo.recordProductEating(input)).toEqual(original)
   await expect(repo.recordProductEating({...input,actualTime:'06:00'})).rejects.toThrow(/другими/)
   await expect(repo.recordProductEating({...input,id:'invalid',actualTime:'24:00'})).rejects.toThrow(/время/)
   const unknown=await repo.recordProductEating({...input,id:'unknown',actualTime:undefined})
   expect(unknown).not.toHaveProperty('actualTime')
   const direct=await repo.recordScannedEating({id:'time-direct',date:MON,actualTime:'23:10',consumption:{gtin14:'04006381333931',name:'Test drink',quantity:q(450),unit:'ml',source:'manual',nutrition:{basis:'per100ml',kcal:40,proteinG:0,fatG:0,carbsG:10}}})
   expect(direct.actualTime).toBe('23:10')
   const loose=await repo.recordIngredientEating({id:'time-ingredient',ingredientId:'i',date:MON,quantity:q(20),unit:'g',actualTime:'18:00'})
   expect(loose.actualTime).toBe('18:00')
   expect(await repo.operations()).toEqual([]);expect(await repo.stock()).toEqual([])
   const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
   const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z'),parsed=inspectPlanningBackup(backup)
   expect(parsed.sourceVersion).toBe(18)
   expect(parsed.data.mealPlans).toEqual(await repo.meals())
   const legacy=JSON.parse(backup);legacy.schemaVersion=11;delete legacy.localePreference
   expect(()=>inspectPlanningBackup(JSON.stringify(legacy))).toThrow(/actualTime/)
   for(const row of legacy.tables.mealPlans)delete row.actualTime
   expect(inspectPlanningBackup(JSON.stringify(legacy)).data.mealPlans.every(m=>m.actualTime===undefined)).toBe(true)
   const invalid=JSON.parse(backup);invalid.tables.mealPlans.find((m:{id:string})=>m.id===input.id).actualTime='12:60'
   expect(()=>inspectPlanningBackup(JSON.stringify(invalid))).toThrow(/время/)
   const target=new MoreFoodDatabase('timed-restore-'+crypto.randomUUID())
   try{await restorePlanningBackup(target,backup);expect(await exportPlanningBackup(target,MON+'T12:00:00.000Z')).toBe(backup)}finally{await target.delete()}
 })
 it('records local action time for confirmed actual eating, not cooking-only, not a historical date, and never changes a repeat fact',async()=>{
   let instant=new Date(2026,11,28,6,0).toISOString()
   repo=new PlanningRepository(db,()=>instant,()=>MON)
   await repo.purchase({key:'time-stock',productId:'p',quantity:q(1500),unit:'g',purchasedOn:MON})
   await repo.scheduleCooking({id:'time-cook',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:0})
   await repo.markCooked('time-cook',MON)
   expect(await db.mealPlans.get('time-cook')).not.toHaveProperty('actualTime')
   await repo.scheduleEating({id:'time-eat',batchId:'time-cook',date:MON,servings:1})
   await repo.markCooked('time-eat',MON)
   expect((await db.mealPlans.get('time-eat'))?.actualTime).toBe('06:00')
   instant=new Date(2026,11,28,23,0).toISOString()
   await repo.markCooked('time-eat',MON)
   expect((await db.mealPlans.get('time-eat'))?.actualTime).toBe('06:00')
   const quick=await repo.eatCookedBatchNow({id:'time-quick',batchId:'time-cook',servings:1})
   expect(quick.actualTime).toBe('23:00')
   await repo.scheduleDirectEating({id:'time-direct-stock',lotId:'purchase:time-stock',date:MON,quantity:q(100),unit:'g'})
   await repo.markCooked('time-direct-stock',MON)
   expect((await db.mealPlans.get('time-direct-stock'))?.actualTime).toBe('23:00')
   // Historical confirmation should not borrow the timestamp of today's stock operation.
   const before='2026-12-27'
   await repo.scheduleCooking({id:'historical',recipe:makeRecipe(),date:before,cookServings:2,eatServings:1})
   await repo.purchase({key:'time-historical-stock',productId:'p',quantity:q(500),unit:'g',purchasedOn:before})
   await repo.markCooked('historical',before)
   expect(await db.mealPlans.get('historical')).not.toHaveProperty('actualTime')
   await repo.scheduleCooking({id:'future-plan',recipe:makeRecipe(),date:TUE,cookServings:1,eatServings:0})
   const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
   const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z')
   for(const id of ['future-plan','time-cook']){
    const invalid=JSON.parse(backup);invalid.tables.mealPlans.find((m:{id:string})=>m.id===id).actualTime='06:00'
    expect(()=>inspectPlanningBackup(JSON.stringify(invalid))).toThrow(/время/)
   }
 })
})


describe('ready stock disposal and immediate cooking',()=>{
  it('creates cook-only atomically, rejects shortage, and retries once',async()=>{
    const input={id:'new-cook',recipe:makeRecipe(),date:MON,cookServings:2,expiresOn:TUE}
    await expect(repo.recordCookingNow(input)).rejects.toThrow(/хватает/)
    expect(await repo.meals()).toEqual([]);expect(await repo.batches()).toEqual([]);expect(await repo.operations()).toEqual([])
    await repo.purchase({key:'new-cooking-stock',productId:'p',quantity:q(500),unit:'g',purchasedOn:MON})
    const [first,retry]=await Promise.all([repo.recordCookingNow(input),repo.recordCookingNow(input)])
    expect(first).toEqual(retry);expect(first).toMatchObject({status:'cooked',eatServings:0,cookServings:2})
    expect(await repo.batches()).toMatchObject([{remainingServings:2,expiresOn:TUE}])
    expect(await repo.operations()).toHaveLength(2)
    expect(buildNutritionAnalytics(await repo.meals(),MON,MON).summary.actual.events).toBe(0)
  })
  it('disposes only free portions, preserves consumption undo, and verifies the v18 balance',async()=>{
    repo=new PlanningRepository(db,()=>SUN+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'ready-disposal-stock',productId:'p',quantity:q(1000),unit:'g',purchasedOn:MON})
    await repo.recordCookingNow({id:'ready-disposal',recipe:makeRecipe(),date:MON,cookServings:4})
    await repo.scheduleEating({id:'reserved',batchId:'ready-disposal',date:SUN,servings:1})
    const stock=await repo.stock(),ops=await repo.operations(),meals=await repo.meals()
    const input={id:'discard-1',batchId:'ready-disposal',servings:1.25}
    await Promise.all([repo.discardCookedBatch(input),repo.discardCookedBatch(input)])
    expect(await repo.batches()).toMatchObject([{remainingServings:2.75,disposals:[{id:input.id,servings:1.25,date:SUN}]}])
    expect(await repo.meals()).toEqual(meals);expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(ops)
    await expect(repo.discardCookedBatch({...input,servings:1})).rejects.toThrow(/существует/)
    await expect(repo.discardCookedBatch({...input,id:'reserved-discard',servings:2})).rejects.toThrow(/не хватает/)
    await repo.eatCookedBatchNow({id:'eat-after-discard',batchId:input.batchId,servings:.5,date:SUN})
    await repo.voidConsumption('eat-after-discard')
    expect((await repo.batches())[0]?.remainingServings).toBe(2.75)
    await repo.skipMeal('reserved')
    await repo.discardCookedBatch({...input,id:'discard-2',servings:2.75})
    expect((await repo.batches())[0]?.remainingServings).toBe(0)
    expect(buildNutritionAnalytics(await repo.meals(),MON,SUN).summary.actual.events).toBe(0)
    const {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup}=await import('../backup/planningBackup')
    const locale={version:1 as const,mode:'manual' as const,locale:'en'}
    const backup=await exportPlanningBackup(db,MON+'T12:00:00.000Z',false,locale)
    const preview=inspectPlanningBackup(backup)
    expect(preview.sourceVersion).toBe(18);expect(preview.localePreference).toEqual(locale);expect(preview.data.cookedBatches).toEqual(await repo.batches())
    const wrong=JSON.parse(backup);wrong.tables.cookedBatches[0].disposals[0].servings=2
    expect(()=>inspectPlanningBackup(JSON.stringify(wrong))).toThrow(/остаток/)
    wrong.tables.cookedBatches[0].disposals[0].servings=1.25;wrong.schemaVersion=17
    expect(()=>inspectPlanningBackup(JSON.stringify(wrong))).toThrow(/неизвестное поле disposals/)
    wrong.schemaVersion=16;delete wrong.localePreference
    expect(()=>inspectPlanningBackup(JSON.stringify(wrong))).toThrow()
    expect(await restorePlanningBackup(db,backup)).toEqual(locale)
    expect(await repo.batches()).toEqual(preview.data.cookedBatches)
    await repo.discardCookedBatch(input)
    expect(await repo.batches()).toEqual(preview.data.cookedBatches)
  })
  it('checks expired evidence and preserves legacy full disposal after partial disposal',async()=>{
    repo=new PlanningRepository(db,()=>SUN+'T12:00:00.000Z',()=>SUN)
    await repo.purchase({key:'expired-disposal-stock',productId:'p',quantity:q(1000),unit:'g',purchasedOn:MON})
    await repo.recordCookingNow({id:'expired-disposal',recipe:makeRecipe(),date:MON,cookServings:4,expiresOn:FRI})
    const input={id:'partial-expired',batchId:'expired-disposal',servings:1}
    await expect(repo.discardCookedBatch(input)).rejects.toThrow(/просрочке/)
    await repo.discardCookedBatch({...input,confirmedExpiredOn:FRI})
    await expect(repo.discardExpiredBatch({...input,servings:3,confirmedExpiredOn:FRI})).rejects.toThrow(/Ключ/)
    await repo.discardExpiredBatch({...input,id:'legacy-final',servings:3,confirmedExpiredOn:FRI})
    const {exportPlanningBackup,inspectPlanningBackup}=await import('../backup/planningBackup')
    const parsed=inspectPlanningBackup(await exportPlanningBackup(db,SUN+'T12:00:00.000Z'))
    expect(parsed.data.cookedBatches).toEqual(await repo.batches())
    expect(parsed.data.cookedBatches[0]).toMatchObject({remainingServings:0,discarded:{id:'legacy-final',servings:3},disposals:[{id:input.id,expiredOn:FRI,servings:1}]})
  })

})
