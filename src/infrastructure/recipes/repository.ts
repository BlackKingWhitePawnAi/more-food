import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import { isRecipeOrigin,sameRecipeOrigin,type RecipeDraft,type ResolvedRecipeItem } from '../../domain/recipes'
import { catalogue, type MoreFoodDatabase } from '../catalogue/repository'
import { resolveCatalogueRecipe, type RecipeSaveOptions } from './resolve'
import {isHomeRecipe,isHomeRecipeItem,type RecipeItemRecord,type RecipeRecord,type StoredRecipe,type AnyStoredRecipe} from './types'
import {RestaurantRecipeRepository} from '../venues/repository'

import type {DomainError} from '../../domain/quantities/result'

export type RecipeFailureKind='restaurantReplace'|'originChange'|'editIntent'|'saveConflict'|'copyChanged'|'copyOrigin'|'copyIntent'|'copyConflict'|'usedSeries'|'restaurantDelete'|'usedPlan'
export class RecipeError extends Error {
  constructor(message: string,readonly reason?:RecipeFailureKind,readonly domain?:DomainError) {
    super(message)
    this.name = 'RecipeError'
  }
}

function itemFromRecord({ recipeId, order, ...item }: RecipeItemRecord): ResolvedRecipeItem {
  void recipeId
  void order
  return item
}

function assembleRecipe(record: RecipeRecord, rows: RecipeItemRecord[]): StoredRecipe {
  const items = rows.filter(row => row.recipeId === record.id)
    .sort((a, b) => a.order - b.order).map(itemFromRecord)
  return { ...record, items }
}

export class RecipeRepository {
  constructor(public readonly db: MoreFoodDatabase, private readonly clock = () => new Date().toISOString()) {}

  list(): Promise<StoredRecipe[]> {
    return this.db.transaction('r', [this.db.recipes, this.db.recipeItems], async () => {
      const records = (await this.db.recipes.toArray()).filter(isHomeRecipe)
      const rows = (await this.db.recipeItems.toArray()).filter(isHomeRecipeItem)
      const groups = new Map<string, RecipeItemRecord[]>()
      for (const row of rows) {
        const group = groups.get(row.recipeId) ?? []
        group.push(row)
        groups.set(row.recipeId, group)
      }
      return records.map(record => assembleRecipe(record, groups.get(record.id) ?? []))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title, 'ru'))
    })
  }

  get(id: string): Promise<StoredRecipe | undefined> {
    return this.db.transaction('r', [this.db.recipes, this.db.recipeItems], async () => {
      const record = await this.db.recipes.get(id)
      if (!record||!isHomeRecipe(record)) return undefined
      return assembleRecipe(record, (await this.db.recipeItems.where('recipeId').equals(id).toArray()).filter(isHomeRecipeItem))
    })
  }

  async listAll():Promise<AnyStoredRecipe[]>{
    return this.db.transaction('r',[this.db.recipes,this.db.recipeItems,this.db.venues],async()=>[...await this.list(),...await new RestaurantRecipeRepository(this.db,this.clock).list()])
  }

  async save(draft: RecipeDraft, options: RecipeSaveOptions = {}): Promise<StoredRecipe> {return diagnoseMutation('recipes','save',async(_setContext,trace)=>{
    try {
      return await diagnoseTransaction(trace,()=>this.db.transaction(
        'rw', [this.db.recipes, this.db.recipeItems, this.db.ingredients, this.db.products], async () => {
          const existing = await this.db.recipes.get(draft.id)
          if(existing&&!isHomeRecipe(existing))throw new RecipeError('Ресторанное блюдо нельзя заменить домашним.','restaurantReplace')
          // Imported attribution is immutable. An ordinary edit may omit it,
          // but cannot detach or substitute the licensed source.
          if(draft.recipeOrigin!==undefined&&(!isRecipeOrigin(draft.recipeOrigin)
            ||(existing&&(!existing.recipeOrigin||!isRecipeOrigin(existing.recipeOrigin)||!sameRecipeOrigin(existing.recipeOrigin,draft.recipeOrigin)))))
            throw new RecipeError('Нельзя изменять исходный источник рецепта.','originChange')
          const sourceDraft=existing?.recipeOrigin?{...draft,recipeOrigin:existing.recipeOrigin}:draft
          const oldRows = await this.db.recipeItems.where('recipeId').equals(draft.id).toArray()
          if(existing?.ingredientIntents?.length&&draft.ingredientIntents===undefined)throw new RecipeError('Сохраните сведения об импортированных ингредиентах при редактировании.','editIntent')
          const ingredientIds = [...new Set([...draft.items.map(item => item.ingredientId),...(draft.ingredientIntents??[]).flatMap(item=>item.ingredientId?[item.ingredientId]:[])])]
          const productIds = [...new Set([...draft.items,...draft.ingredientIntents??[]].flatMap(item => item.productId ? [item.productId] : []))]
          const ingredients = (await this.db.ingredients.bulkGet(ingredientIds)).filter(item => item !== undefined)
          const products = (await this.db.products.bulkGet(productIds)).filter(item => item !== undefined)
          const resolved = resolveCatalogueRecipe(sourceDraft, ingredients, products, oldRows.filter(isHomeRecipeItem).map(itemFromRecord), {...options,preserveCopySnapshot:false})
          if (!resolved.ok) throw new RecipeError(resolved.error.message,undefined,resolved.error)
          const { items, ...base } = resolved.value
          const timestamp = this.clock()
          const record: RecipeRecord = { ...base, createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp }
          const rows: RecipeItemRecord[] = items.map((item, order) => ({
            ...item, recipeId: record.id, order,
          }))
          // These statements form a single transaction. bulkAdd rejects another
          // recipe's conflicting row ID rather than overwriting it.
          await this.db.recipeItems.where('recipeId').equals(record.id).delete()
          await this.db.recipes.put(record)
          await this.db.recipeItems.bulkAdd(rows)
          return { ...record, items }
        },
      ))
    } catch (error) {
      if (error instanceof Error && (error.name === 'ConstraintError' || error.name === 'BulkError')) {
        throw new RecipeError('Не удалось сохранить рецепт: конфликт идентификаторов строк.','saveConflict')
      }
      throw error
    }
  })}

  /** Create an independent recipe from a reviewed copy. Source IDs and
   * historical row snapshots are trusted only from this transaction. */
  async copy(expected:StoredRecipe,draft:Omit<RecipeDraft,'id'>,options:RecipeSaveOptions={}):Promise<StoredRecipe>{return diagnoseMutation('recipes','copy',async(_setContext,trace)=>{
    const sourceId=expected.id
    try{
      return await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.db.recipes,this.db.recipeItems,this.db.ingredients,this.db.products],async()=>{
        const source=await this.db.recipes.get(sourceId)
        if(!source||!isHomeRecipe(source)||source.updatedAt!==expected.updatedAt)throw new RecipeError('Исходный рецепт изменился. Откройте копию заново.','copyChanged')
        if(draft.recipeOrigin!==undefined&&(!source.recipeOrigin||!isRecipeOrigin(draft.recipeOrigin)||!sameRecipeOrigin(source.recipeOrigin,draft.recipeOrigin)))
          throw new RecipeError('Нельзя менять источник копии рецепта.','copyOrigin')
        const storedRows=(await this.db.recipeItems.where('recipeId').equals(sourceId).sortBy('order')).filter(isHomeRecipeItem)
        const canonical=(v:unknown)=>JSON.stringify(v,(_key,x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)):x)
        if(canonical(assembleRecipe(source,storedRows))!==canonical(expected))throw new RecipeError('Исходный рецепт изменился. Откройте копию заново.','copyChanged')
        const oldRows=storedRows.map(itemFromRecord)
        if(source.ingredientIntents?.length&&draft.ingredientIntents===undefined)throw new RecipeError('Сохраните сведения об импортированных ингредиентах при копировании.','copyIntent')
        const ingredients=(await this.db.ingredients.bulkGet([...new Set([...draft.items.map(item=>item.ingredientId),...(draft.ingredientIntents??[]).flatMap(item=>item.ingredientId?[item.ingredientId]:[])])])).filter(i=>i!==undefined)
        const products=(await this.db.products.bulkGet([...new Set([...draft.items,...draft.ingredientIntents??[]].flatMap(item=>item.productId?[item.productId]:[]))])).filter(i=>i!==undefined)
        const resolved=resolveCatalogueRecipe({...draft,id:sourceId,recipeOrigin:source.recipeOrigin},ingredients,products,oldRows,{...options,preserveCopySnapshot:true})
        if(!resolved.ok)throw new RecipeError(resolved.error.message,undefined,resolved.error)
        const {items,ingredientIntents,...base}=resolved.value,id=crypto.randomUUID(),timestamp=this.clock()
        const idMap=new Map([...items,...ingredientIntents??[]].map(item=>[item.id,crypto.randomUUID()]))
        const copied=items.map(item=>({...structuredClone(item),id:idMap.get(item.id)!}))
        const record:RecipeRecord={...base,id,createdAt:timestamp,updatedAt:timestamp,...(ingredientIntents===undefined?{}:{ingredientIntents:ingredientIntents.map(item=>({...structuredClone(item),id:idMap.get(item.id)!}))})}
        await this.db.recipes.add(record)
        await this.db.recipeItems.bulkAdd(copied.map((item,order)=>({...item,recipeId:id,order})))
        return {...record,items:copied}
      }))
    }catch(error){
      if(error instanceof Error&&(error.name==='ConstraintError'||error.name==='BulkError'))throw new RecipeError('Не удалось создать копию: конфликт идентификаторов.','copyConflict')
      throw error
    }
  })}

  delete(id: string): Promise<void> {return diagnoseMutation('recipes','delete',(_setContext,trace)=>{
    return diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.recipes, this.db.recipeItems, this.db.mealPlans, this.db.cookedBatches,this.db.cookingSeries], async () => {
      if(await this.db.cookingSeries.where('recipeId').equals(id).count())throw new RecipeError('Рецепт используется в серии приготовлений.','usedSeries')
      const record=await this.db.recipes.get(id)
      if(record&&!isHomeRecipe(record))throw new RecipeError('Ресторанное блюдо можно архивировать, а не удалять.','restaurantDelete')
      if (await this.db.mealPlans.where('recipeId').equals(id).count() || await this.db.cookedBatches.where('recipeId').equals(id).count()) {
        throw new RecipeError('Рецепт используется в календаре или истории приготовлений.','usedPlan')
      }
      await this.db.recipeItems.where('recipeId').equals(id).delete()
      await this.db.recipes.delete(id)
    }))
  })}
}

export const recipes = new RecipeRepository(catalogue.db)
