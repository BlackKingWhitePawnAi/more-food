import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { calculateNutrition } from '../../domain/nutrition'
import { recipeOperationBlockReason,recipeShareBlockReason,scaleRecipe,updateResolvedIntent,type RecipeDraft,type RecipeIngredientIntent } from '../../domain/recipes'
import { CatalogueRepository, MoreFoodDatabase } from '../catalogue/repository'
import { RecipeRepository } from './repository'
import { PlanningRepository } from '../planning/repository'
import { exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup } from '../backup/planningBackup'
import { recipeBackupCodec,exportRecipeBackup,restoreRecipeBackup } from '../backup/recipeBackup'
import { deserializeBackup,serializeBackup } from '../backup/format'
import { isHomeRecipe,isHomeRecipeItem } from './types'
import { recipeEnvelope } from '../sharing/snapshots'
import { ShareRepository } from '../sharing/repository'
import {validateShareEnvelope} from '../../domain/sharing/schema'
import { reviewImportedDraft } from '../import/review'
import type { ImportedRecipeDraft,ExtractedItem } from '../import/types'

const time='2026-12-31T12:00:00.000Z'
const id='partial'
const flour={id:'flour',name:'Мука',aliases:[],baseUnit:'g' as const,source:'manual' as const,defaultNutrition:{basis:'per100g' as const,kcal:300,proteinG:10,fatG:2,carbsG:60}}
const salt={id:'salt',name:'Соль',aliases:[],baseUnit:'g' as const,source:'manual' as const}
const range:RecipeIngredientIntent={id:'line1',rawText:'Мука 580–585 г',name:'Мука',sourceQuantity:{kind:'range',value:null,min:580,max:585,approximate:false},sourceUnit:'g',unitText:'г',sourceRangeText:{minText:'580',maxText:'585'},sourceAmountText:'580–585',section:'Тесто',note:null,sourceLine:1,componentIndex:0,status:'resolved',ingredientId:'flour',selectedAmount:582.5,selectedUnit:'g',provenance:'user'}
const taste:RecipeIngredientIntent={id:'line2',rawText:'Соль по вкусу',name:'Соль',sourceQuantity:{kind:'to_taste',value:null,min:null,max:null,approximate:false},sourceUnit:null,unitText:null,sourceAmountText:null,section:'Тесто',note:'по вкусу',sourceLine:2,componentIndex:0,status:'kept_unresolved',ingredientId:'salt',provenance:'source'}
const draft:RecipeDraft={id,title:'Тесто',servings:null,category:'lunch',instructions:'Смешать.',items:[{id:range.id,ingredientId:flour.id,inputAmount:582.5,inputUnit:'g',rawText:range.rawText}],ingredientIntents:[range,taste]}

let db:MoreFoodDatabase,repository:RecipeRepository,catalogue:CatalogueRepository
beforeEach(async()=>{
  db=new MoreFoodDatabase('partial-'+crypto.randomUUID())
  repository=new RecipeRepository(db,()=>time);catalogue=new CatalogueRepository(db)
  await catalogue.saveIngredient(flour);await catalogue.saveIngredient(salt)
})
afterEach(async()=>{db.close();await Dexie.delete(db.name)})

describe('partial recipe source intent',()=>{
  it('rejects incompatible standalone recipe backup v2 before producing a file, while full v16 and ordinary v2 still work',async()=>{
    await repository.save(draft)
    const full=await exportPlanningBackup(db,time)
    await expect(exportRecipeBackup(db,time)).rejects.toThrow(/полную резервную копию v16/)
    await expect(restoreRecipeBackup(db,full)).rejects.toThrow(/полную резервную копию v16/)
    const snapshot=inspectPlanningBackup(full).data
    const {ingredients,products,photos,catalogueMeta}=snapshot
    const legacyData={ingredients,products,photos,catalogueMeta,recipes:snapshot.recipes.filter(isHomeRecipe),recipeItems:snapshot.recipeItems.filter(isHomeRecipeItem)}
    await expect(recipeBackupCodec.encode(legacyData)).rejects.toThrow(/полную резервную копию v16/)
    await expect(serializeBackup(recipeBackupCodec,legacyData,time)).rejects.toThrow(/полную резервную копию v16/)
    expect(snapshot.recipes[0]).toMatchObject({servings:null,ingredientIntents:[range,taste]})
    // Unknown portions and source evidence independently require the full format.
    await expect(recipeBackupCodec.encode({...legacyData,recipes:legacyData.recipes.map(row=>({...row,ingredientIntents:undefined}))})).rejects.toThrow(/полную резервную копию v16/)
    await expect(recipeBackupCodec.encode({...legacyData,recipes:legacyData.recipes.map(row=>({...row,servings:2}))})).rejects.toThrow(/полную резервную копию v16/)
    const ordinary=await repository.save({id:'ordinary-v2',title:'Мука',servings:2,items:[{id:'ordinary-v2-row',ingredientId:'flour',inputAmount:100,inputUnit:'g'}]})
    const next=inspectPlanningBackup(await exportPlanningBackup(db,time)).data
    const oldCompatible={ingredients,products,photos,catalogueMeta,recipes:next.recipes.filter(isHomeRecipe).filter(row=>row.id===ordinary.id),recipeItems:next.recipeItems.filter(isHomeRecipeItem).filter(row=>row.recipeId===ordinary.id)}
    expect(deserializeBackup(recipeBackupCodec,await serializeBackup(recipeBackupCodec,oldCompatible,time))).toEqual(oldCompatible)
  })

  it('keeps exact range, chosen amount, source position and unresolved taste after save, copy and v16 backup',async()=>{
    const saved=await repository.save(draft)
    expect(saved.servings).toBeNull()
    expect(saved.items).toHaveLength(1)
    expect(saved.items[0]?.normalizedQty).toEqual({milli:582500,unit:'g'})
    expect(saved.ingredientIntents).toEqual([range,taste])
    const db2=new MoreFoodDatabase(db.name)
    try{expect(await new RecipeRepository(db2).get(id)).toEqual(saved)}finally{db2.close()}
    const n=calculateNutrition(saved)
    expect(n).toMatchObject({ok:true,value:{whole:{kcal:{known:1747.5,status:'partial',missingItems:1,estimated:true}},perServing:{kcal:{status:'unknown',knownItems:0}}}})
    expect(recipeOperationBlockReason(saved)).toContain('порций')
    expect(scaleRecipe(saved,2).ok).toBe(false)
    const copied=await repository.copy(saved,{...draft,title:'Копия'})
    expect(copied.id).not.toBe(id)
    expect(copied.ingredientIntents?.map(row=>row.id)).not.toEqual([range.id,taste.id])
    expect(copied.ingredientIntents?.[0]?.id).toBe(copied.items[0]?.id)
    expect(copied.ingredientIntents?.[1]).toMatchObject({rawText:taste.rawText,status:'kept_unresolved',ingredientId:'salt'})
    expect(await repository.get(id)).toEqual(saved)
    const serialized=await exportPlanningBackup(db,time)
    expect(inspectPlanningBackup(serialized).sourceVersion).toBe(18)
    const target=new MoreFoodDatabase('restored-'+crypto.randomUUID())
    try{await restorePlanningBackup(target,serialized);expect(await new RecipeRepository(target).get(id)).toEqual(saved)}finally{target.close();await Dexie.delete(target.name)}
    // Legacy formats must not accept fields they cannot faithfully represent.
    const bad=JSON.parse(serialized);bad.schemaVersion=15;delete bad.localePreference
    expect(()=>inspectPlanningBackup(JSON.stringify(bad))).toThrow()
    const ordinary=await repository.save({id:'ordinary',title:'Мука',servings:2,items:[{id:'ordinary-row',ingredientId:'flour',inputAmount:100,inputUnit:'g'}]})
    const old=JSON.parse(await exportPlanningBackup(db,time));old.schemaVersion=15;delete old.localePreference
    old.tables.recipes=old.tables.recipes.filter((row:{id:string})=>row.id===ordinary.id)
    old.tables.recipeItems=old.tables.recipeItems.filter((row:{recipeId:string})=>row.recipeId===ordinary.id)
    expect(inspectPlanningBackup(JSON.stringify(old)).data.recipes).toHaveLength(1)
  })

  it('permits culinary-only recipe, never fabricates stock or kcal and blocks every new plan',async()=>{
    const saved=await repository.save({...draft,servings:2,items:[],ingredientIntents:[taste]})
    expect(saved.items).toEqual([])
    expect(calculateNutrition(saved)).toMatchObject({ok:true,value:{whole:{kcal:{known:0,status:'unknown',knownItems:0,missingItems:1}}}})
    expect(recipeOperationBlockReason(saved)).toContain('Соль')
    const planning=new PlanningRepository(db,()=>time,()=> '2026-12-31')
    await expect(planning.scheduleCooking({id:'cook',date:'2026-12-31',recipe:saved,cookServings:2,eatServings:0})).rejects.toThrow(/Соль/)
    await expect(planning.createCookingSeries({id:'series',start:'2026-12-31',recipe:saved,days:[4],cookServings:2,eatServings:0})).rejects.toThrow(/Соль/)
    expect(await db.mealPlans.count()).toBe(0);expect(await db.cookingSeries.count()).toBe(0)
    expect(await db.stockOperations.count()).toBe(0);expect(await db.stockLots.count()).toBe(0)
    expect(()=>recipeEnvelope({transferId:crypto.randomUUID(),createdAt:time},saved,{ingredients:[],products:[]})).toThrow(/Соль/)
    expect((await repository.get(id))?.ingredientIntents).toEqual([taste])
    const data=inspectPlanningBackup(await exportPlanningBackup(db,time)).data
    expect(data.recipeItems).toEqual([])
    expect(data.recipes[0]).toMatchObject({ingredientIntents:[taste]})
  })

  it('rejects mismatched quantitative evidence, prevents deletion of linked catalogue cards, and restores planning after explicit refinement',async()=>{
    const saved=await repository.save({...draft,servings:2})
    const planning=new PlanningRepository(db,()=>time,()=> '2026-12-31')
    await expect(repository.save({...draft,servings:2,ingredientIntents:[{...range,selectedAmount:1},taste]})).rejects.toThrow(/не соответствует/)
    await expect(repository.save({...draft,ingredientIntents:[range,{...taste,ingredientId:'missing'}]})).rejects.toThrow(/не найден/)
    await expect(repository.save({...draft,ingredientIntents:undefined})).rejects.toThrow(/Сохраните сведения/)
    await expect(catalogue.deleteIngredient(salt.id)).rejects.toThrow(/используется в рецепте/)
    expect(await repository.get(id)).toEqual(saved)
    const row={id:taste.id,ingredientId:'salt',inputAmount:3,inputUnit:'g' as const}
    const fixed=await repository.save({...draft,servings:2,items:[...draft.items,row],ingredientIntents:[range,updateResolvedIntent(taste,row)]})
    expect(recipeOperationBlockReason(fixed)).toBeNull()
    expect(recipeShareBlockReason(fixed)).toBeNull()
    const [plan]=await planning.scheduleCooking({id:'cook',date:'2026-12-31',recipe:fixed,cookServings:2,eatServings:0})
    expect(plan?.snapshot.items.map(x=>x.normalizedQty)).toEqual([582500,3000])
    expect(await db.stockOperations.count()).toBe(0)
    const before=await db.mealPlans.get('cook')
    await repository.save({...draft,servings:2,ingredientIntents:[range,taste]})
    expect(await db.mealPlans.get('cook')).toEqual(before)
    expect(inspectPlanningBackup(await exportPlanningBackup(db,time)).data.mealPlans[0]).toEqual(before)
  })

  it('shares fully resolved source evidence without local IDs and restores it on the receiver; tampering fails closed',async()=>{
    const recipe=await repository.save({...draft,servings:2,ingredientIntents:[range]})
    const sender=new ShareRepository(db,()=>time,()=> '2026-12-31')
    const record=await sender.prepare({kind:'recipe',recipeId:recipe.id})
    const envelope=record.envelope
    expect(envelope.kind).toBe('recipe')
    if(envelope.kind!=='recipe')throw Error('recipe expected')
    const wire=envelope.payload.recipe.ingredientIntents!
    expect(wire).toHaveLength(1)
    expect(wire[0]).toMatchObject({itemIndex:0,sourceQuantity:range.sourceQuantity,sourceRangeText:range.sourceRangeText,section:'Тесто',selectedAmount:582.5})
    expect(wire[0]).not.toHaveProperty('id')
    expect(wire[0]).not.toHaveProperty('ingredientId')
    for(const change of [{itemIndex:2},{selectedAmount:1},{id:'foreign-db-id'}]){
      const bad=structuredClone(envelope)
      Object.assign(bad.payload.recipe.ingredientIntents![0]!,change)
      expect(()=>validateShareEnvelope(bad)).toThrow()
    }
    expect(()=>validateShareEnvelope({...envelope,payload:{...envelope.payload,recipe:{...envelope.payload.recipe,ingredientIntents:[...wire,...wire]}}})).toThrow()
    const receiverDb=new MoreFoodDatabase('qr-partial-'+crypto.randomUUID())
    try{
      const receiver=new ShareRepository(receiverDb,()=>time,()=> '2026-12-31')
      const result=await receiver.import(envelope)
      const imported=(await new RecipeRepository(receiverDb).get(result.record.resultIds[0]!))!
      expect(imported.ingredientIntents?.[0]).toMatchObject({sourceQuantity:range.sourceQuantity,sourceRangeText:range.sourceRangeText,id:imported.items[0]?.id,ingredientId:imported.items[0]?.ingredientId})
      expect(imported.items[0]?.id).not.toBe(recipe.items[0]?.id)
      expect(calculateNutrition(imported)).toEqual(calculateNutrition(recipe))
      expect((await receiver.import(envelope)).alreadyImported).toBe(true)
      expect(await receiverDb.stockOperations.count()).toBe(0)
      expect(await receiverDb.mealPlans.count()).toBe(0)
      expect(inspectPlanningBackup(await exportPlanningBackup(receiverDb,time)).data.recipes[0]?.id).toBe(imported.id)
    }finally{receiverDb.close();await Dexie.delete(receiverDb.name)}
  })

  it('records explicit MF1 compatibility as a fresh immutable transfer, preserves source data and restores registry v16',async()=>{
    const {sourceRangeText:_rangeText,...base}=range;void _rangeText
    const exact:RecipeIngredientIntent={...base,rawText:'Мука 582,5 г',sourceAmountText:'582,5',sourceQuantity:{kind:'exact',value:582.5,min:null,max:null,approximate:false},provenance:'source'}
    const saved=await repository.save({...draft,servings:2,items:draft.items.map(row=>({...row,rawText:exact.rawText})),ingredientIntents:[exact]})
    const sender=new ShareRepository(db,()=>time,()=> '2026-12-31')
    const fullId=crypto.randomUUID(),compatibleId=crypto.randomUUID()
    const full=await sender.prepare({kind:'recipe',recipeId:saved.id},fullId)
    const compatible=await sender.prepare({kind:'recipe',recipeId:saved.id,compatibleWithoutEvidence:true},compatibleId)
    expect(full.id).not.toBe(compatible.id)
    expect(full.envelope.kind).toBe('recipe')
    if(full.envelope.kind!=='recipe'||compatible.envelope.kind!=='recipe')throw Error()
    expect(full.envelope.payload.recipe.ingredientIntents).toMatchObject([{section:exact.section,sourceQuantity:exact.sourceQuantity}])
    expect(compatible.envelope.payload.recipe).not.toHaveProperty('ingredientIntents')
    expect(compatible.envelope.payload.recipe.instructions).toBe(saved.instructions)
    expect(compatible.envelope.payload.recipe.items).toEqual(full.envelope.payload.recipe.items)
    expect(await repository.get(saved.id)).toEqual(saved)
    await expect(sender.prepare({kind:'recipe',recipeId:saved.id,compatibleWithoutEvidence:true},fullId)).rejects.toThrow(/уже использован/)
    expect(await sender.prepare({kind:'recipe',recipeId:saved.id,compatibleWithoutEvidence:true},compatibleId)).toEqual(compatible)
    expect(await db.stockOperations.count()).toBe(0)
    const backup=await exportPlanningBackup(db,time)
    expect(inspectPlanningBackup(backup).data.shareTransfers.find(row=>row.id===compatible.id)).toEqual(compatible)
    const corrupt=JSON.parse(backup)
    const evidenceTransfer=corrupt.tables.shareTransfers.find((row:{id:string})=>row.id===full.id)
    evidenceTransfer.selection.compatibleWithoutEvidence=true
    expect(()=>inspectPlanningBackup(JSON.stringify(corrupt))).toThrow(/режим совместимости/)
    const corruptMode=JSON.parse(backup)
    const selected=corruptMode.tables.shareTransfers.find((row:{id:string})=>row.id===compatible.id)
    selected.selection.compatibleWithoutEvidence=false
    expect(()=>inspectPlanningBackup(JSON.stringify(corruptMode))).toThrow(/режим совместимости/)
    const restored=new MoreFoodDatabase('qr-mode-'+crypto.randomUUID())
    try{
      await restorePlanningBackup(restored,backup)
      expect(await new ShareRepository(restored).get(compatible.id)).toEqual(compatible)
      expect(await new RecipeRepository(restored).get(saved.id)).toEqual(saved)
    }finally{restored.close();await Dexie.delete(restored.name)}
  })

  it('requires explicit decisions, preserves literal source and does not force an unmatched ingredient into catalog',()=>{
    const source:ExtractedItem={id:'source',rawText:'Неизвестная приправа 1 ч. л.',span:{line:1,start:0,end:29},name:'Неизвестная приправа',brand:null,amount:1,amountText:'1',rawAmountText:'1',unit:'tsp',rawUnitText:'ч. л.',candidateIds:[],productCandidateIds:[],matchStatus:'unmatched',issues:[]}
    const imported:ImportedRecipeDraft={title:'Блюдо',servings:null,items:[source],instructions:'Смешать.',notes:'',issues:[],rawText:source.rawText,requiresReview:true}
    expect(reviewImportedDraft(imported,{recipeId:id,title:'Блюдо',servings:null,rows:[]},{ingredients:[],products:[]}).ok).toBe(false)
    expect(reviewImportedDraft(imported,{recipeId:id,title:'Блюдо',servings:null,category:'dinner',rows:[{rowId:source.id,confirmed:true,keptUnresolved:true,amount:'1',unit:'tsp'}]},{ingredients:[],products:[]})).toMatchObject({
      ok:true,value:{items:[],servings:null,category:'dinner',ingredientIntents:[{id:'source',rawText:source.rawText,sourceQuantity:{kind:'exact',value:1},selectedUnit:'tsp',selectedAmount:'1',status:'kept_unresolved'}]}})
  })
})
