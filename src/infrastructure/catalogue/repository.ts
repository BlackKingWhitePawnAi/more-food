import {diagnose,setDiagnosticDatabaseVersion,type DiagnosticTrace} from '../diagnostics/journal'
import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import Dexie, { type Table } from 'dexie'
import {isGenericIngredientProduct} from '../../domain/catalogue/genericProduct'
import { SHARING_SCHEMA, type ShareTransferRecord } from '../sharing/records'
import { PLANNING_SCHEMA, COOKING_SERIES_SCHEMA, type CookingSeriesRecord, type MealPlanRecord, type CookedBatchRecord, type PlanningSettingsRecord, type StockLotRecord, type StockOperationRecord } from '../planning/types'
import { RECEIPT_SCHEMA, type ReceiptImportRecord, type ReceiptAliasRecord } from '../planning/receiptRecords'
import type { Ingredient, IngredientDraft, Photo, Product, ProductDraft } from '../../domain/catalogue/types'
import { CatalogueError, normalizeGTIN, validateIngredient, validateProduct, validatePhotoProvenance } from '../../domain/catalogue/validation'
import { initializeExpandedCatalogueSeed } from './seed-v2'
import {isHomeRecipe,isHomeRecipeItem,type AnyRecipeRecord,type AnyRecipeItemRecord} from '../recipes/types'
import type {VenueRecord,MenuImportRecord} from '../../domain/venues'
import type {NotificationRecord,NotificationSettings} from '../../domain/notifications'

interface CatalogueMeta { key: string; value: string }

/** Stable DB name; later feature PRs should add versions, never recreate the database. */
export class MoreFoodDatabase extends Dexie {
  declare ingredients: Table<Ingredient, string>
  declare products: Table<Product, string>
  declare photos: Table<Photo, string>
  declare catalogueMeta: Table<CatalogueMeta, string>
  declare recipes: Table<AnyRecipeRecord, string>
  declare recipeItems: Table<AnyRecipeItemRecord, string>
  declare mealPlans: Table<MealPlanRecord, string>
  declare cookedBatches: Table<CookedBatchRecord, string>
  declare stockLots: Table<StockLotRecord, string>
  declare stockOperations: Table<StockOperationRecord, string>
  declare venues: Table<VenueRecord,string>
  declare menuImports: Table<MenuImportRecord,string>
  declare settings: Table<PlanningSettingsRecord, string>
  declare receiptImports: Table<ReceiptImportRecord, string>
  declare receiptAliases: Table<ReceiptAliasRecord, string>
  declare shareTransfers:Table<ShareTransferRecord,string>
  declare cookingSeries:Table<CookingSeriesRecord,string>
  declare notifications:Table<NotificationRecord,string>
  declare notificationSettings:Table<NotificationSettings,string>

  private populatedInThisSession = false
  get freshlyPopulated():boolean { return this.populatedInThisSession }

  constructor(name = 'more-food') {
    super(name)
    this.on('populate',()=>{this.populatedInThisSession=true})
    this.version(1).stores({
      ingredients: 'id,nameNormalized,*aliases',
      products: 'id,ingredientId,&gtin14,photoId',
      photos: 'id',
      catalogueMeta: 'key',
    })
    this.version(2).stores({
      recipes: 'id,title',
      recipeItems: 'id,recipeId,ingredientId,productId',
    })
    this.version(3).stores(PLANNING_SCHEMA)
    this.version(4).stores(RECEIPT_SCHEMA)
    // Additive venue/menu tables and recipe indexes; no legacy rows rewritten.
    this.version(5).stores({venues:'id,kind,nameNormalized,&[source+sourceId]',menuImports:'id,venueId,&[venueId+requestKey],sourceHash',recipes:'id,title,sourceKind,venueId'})
    this.version(6).stores(SHARING_SCHEMA)

    this.version(7).stores(COOKING_SERIES_SCHEMA)
    this.version(8).stores({notifications:'id,&dedupeKey,localDate,createdAt,readAt',notificationSettings:'id'})
  }
}

export class CatalogueRepository {
  constructor(public readonly db: MoreFoodDatabase, private readonly clock = () => new Date().toISOString()) {}

  async initialize(): Promise<void> {
    await diagnose('database','open',async setContext=>{await this.db.open();setDiagnosticDatabaseVersion(this.db.verno);setContext({schemaVersion:this.db.verno})})
    await diagnose('database','seed',()=>initializeExpandedCatalogueSeed(this.db))
  }

  ingredients(): Promise<Ingredient[]> { return this.db.ingredients.toArray() }
  products(): Promise<Product[]> { return this.db.products.toArray() }

  async findByBarcode(code: string): Promise<Product | undefined> {
    return this.db.products.where('gtin14').equals(normalizeGTIN(code)).first()
  }

  async saveIngredient(draft: IngredientDraft, options: {refreshRecipeId?:string} = {}): Promise<Ingredient> {return diagnoseMutation('catalogue','saveIngredient',async(_setContext,trace)=>{
    const next = validateIngredient(draft)
    return diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.ingredients, this.db.products,...(options.refreshRecipeId?[this.db.recipes,this.db.recipeItems]:[])], async () => {
      const current = await this.db.ingredients.get(next.id)
      if (current?.baseUnit !== undefined && current.baseUnit !== next.baseUnit) {
        // Unit changes can invalidate future recipe/stock references: require a new entity.
        throw new CatalogueError('Базовую единицу сохранённого ингредиента изменить нельзя.','baseUnitImmutable')
      }
      // A density/weight edit must not invalidate previously linked product packages.
      const linked = await this.db.products.where('ingredientId').equals(next.id).toArray()
      for (const product of linked) {
        const { gtin14, updatedAt, ...fields } = product
        // Keep the unmodified canonical card associated with a renamed ingredient.
        // A user-edited or ordinary SKU is never renamed implicitly.
        if(current&&current.name!==next.name&&isGenericIngredientProduct(product,current)){
          await this.db.products.put(validateProduct({...fields,name:next.name+' · Без марки'},next,this.clock()))
        }else validateProduct({ ...fields, ...(gtin14 ? {gtin: gtin14} : {}) }, next, updatedAt)
      }
      if (current?.preferredProductId) next.preferredProductId = current.preferredProductId
      // Explicit edit from a recipe card updates that recipe's ingredient
      // fallback, not its chosen SKU, pinned amounts or historical meal/batch snapshots.
      if(options.refreshRecipeId){
        const recipe=await this.db.recipes.get(options.refreshRecipeId)
        const rows=(await this.db.recipeItems.where('recipeId').equals(options.refreshRecipeId).toArray())
          .filter(isHomeRecipeItem).filter(row=>row.ingredientId===next.id)
        if(!current||!recipe||!isHomeRecipe(recipe)||!rows.length)
          throw new CatalogueError('Ингредиент больше не связан с этим рецептом.','ingredientNotLinked')
        const changed=rows.filter(row=>JSON.stringify(row.nutritionSources?.ingredient)!==JSON.stringify(next.defaultNutrition))
        if(changed.length){
          await this.db.recipeItems.bulkPut(changed.map(row=>{
            const {ingredient:_old,...sources}=row.nutritionSources??{}
            void _old
            return {...row,nutritionSources:{...sources,...(next.defaultNutrition?{ingredient:{...next.defaultNutrition}}:{})}}
          }))
          await this.db.recipes.put({...recipe,updatedAt:this.clock()})
        }
      }
      await this.db.ingredients.put(next)
      return next
    }))
  })}

  async saveProduct(draft: ProductDraft, photo?: Photo,diagnosticTrace?:DiagnosticTrace): Promise<Product> {return diagnoseMutation('catalogue','saveProduct',async(_setContext,trace)=>{
    try {
      return await diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.ingredients, this.db.products, this.db.photos], async () => {
        const ingredient = await this.db.ingredients.get(draft.ingredientId)
        if (!ingredient) throw new CatalogueError('Ингредиент не найден.','ingredientMissing')
        const existing = await this.db.products.get(draft.id)
        if (existing && existing.ingredientId !== draft.ingredientId) {
          throw new CatalogueError('Нельзя перенести сохранённый товар к другому ингредиенту.','ingredientImmutable')
        }
        if (photo) {
          this.validatePhoto(photo)
          if (draft.photoId !== photo.id) throw new CatalogueError('Фото должно соответствовать карточке товара.','photoMismatch')
          // New immutable blob ID: do not overwrite a photo referenced by another product.
          if (await this.db.photos.get(photo.id)) throw new CatalogueError('Фото с таким ID уже сохранено.','photoDuplicate')
          await this.db.photos.add(photo)
        }
        if (draft.photoId && !(await this.db.photos.get(draft.photoId))) throw new CatalogueError('Фото не найдено.','photoMissing')
        const next = validateProduct(draft, ingredient, this.clock())
        if (next.gtin14) {
          const duplicate = await this.db.products.where('gtin14').equals(next.gtin14).first()
          if (duplicate && duplicate.id !== next.id) throw new CatalogueError('Товар с таким GTIN уже сохранён.','gtinDuplicate')
        }
        await this.db.products.put(next)
        if (existing?.photoId && existing.photoId !== next.photoId) {
          await this.removeUnreferencedPhoto(existing.photoId)
        }
        return next
      }))
    } catch (error) {
      if (error instanceof Error && error.name === 'ConstraintError') throw new CatalogueError('Товар с таким GTIN уже сохранён.','gtinDuplicate')
      throw error
    }
  },diagnosticTrace)}

  async setPreferredProduct(ingredientId: string, productId?: string): Promise<void> {return diagnoseMutation('catalogue','setPreferredProduct',async(_setContext,trace)=>{
    await diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.ingredients, this.db.products], async () => {
      const ingredient = await this.db.ingredients.get(ingredientId)
      if (!ingredient) throw new CatalogueError('Ингредиент не найден.','ingredientMissing')
      if (productId) {
        const product = await this.db.products.get(productId)
        if (!product || product.ingredientId !== ingredient.id) throw new CatalogueError('Товар не относится к ингредиенту.','productMismatch')
        ingredient.preferredProductId = product.id
      } else {
        delete ingredient.preferredProductId
      }
      await this.db.ingredients.put(ingredient)
    }))
  })}

  async deleteIngredient(id: string): Promise<void> {return diagnoseMutation('catalogue','deleteIngredient',async(_setContext,trace)=>{
    await diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.ingredients, this.db.products, this.db.recipes, this.db.recipeItems, this.db.mealPlans, this.db.cookedBatches,this.db.cookingSeries], async () => {
      if(await this.db.cookingSeries.filter(rule=>rule.snapshot.items.some(i=>i.ingredientId===id)).count())throw new CatalogueError('Ингредиент используется в серии приготовлений.','ingredientSeries')
      if (await this.db.mealPlans.filter(m=>(m.snapshot.items.some(i=>i.ingredientId===id)||Boolean(m.snapshot.restaurant?.components.some(i=>i.ingredientId===id)))).count() || await this.db.cookedBatches.filter(b=>b.snapshot.items.some(i=>i.ingredientId===id)).count()) {
        throw new CatalogueError('Ингредиент используется в календаре или истории приготовлений.','ingredientHistory')
      }
      if (await this.db.recipeItems.where('ingredientId').equals(id).count()||await this.db.recipes.filter(row=>isHomeRecipe(row)&&Boolean(row.ingredientIntents?.some(intent=>intent.ingredientId===id))).count()) {
        throw new CatalogueError('Ингредиент используется в рецепте. Сначала измените или удалите рецепт.','ingredientRecipe')
      }
      if (await this.db.products.where('ingredientId').equals(id).count()) {
        throw new CatalogueError('Сначала удалите товары этого ингредиента.','ingredientProducts')
      }
      await this.db.ingredients.delete(id)
    }))
  })}
  async deleteProduct(id: string): Promise<void> {return diagnoseMutation('catalogue','deleteProduct',async(_setContext,trace)=>{
    await diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.ingredients, this.db.products, this.db.photos, this.db.recipes, this.db.recipeItems, this.db.mealPlans, this.db.cookedBatches, this.db.stockLots, this.db.stockOperations,this.db.cookingSeries], async () => {
      if(await this.db.cookingSeries.filter(rule=>rule.snapshot.items.some(i=>i.productId===id)).count())throw new CatalogueError('Товар используется в серии приготовлений.','productSeries')
      if (await this.db.mealPlans.filter(m=>m.snapshot.items.some(i=>i.productId===id)).count() || await this.db.cookedBatches.filter(b=>b.snapshot.items.some(i=>i.productId===id)).count() || await this.db.stockLots.where('productId').equals(id).count() || await this.db.stockOperations.filter(o=>o.lines.some(l=>l.productId===id)).count()) {
        throw new CatalogueError('Товар используется в календаре, запасах или истории операций.','productHistory')
      }
      if (await this.db.recipeItems.where('productId').equals(id).count()||await this.db.recipes.filter(row=>isHomeRecipe(row)&&Boolean(row.ingredientIntents?.some(intent=>intent.productId===id))).count()) {
        throw new CatalogueError('Товар используется в рецепте. Сначала измените или удалите рецепт.','productRecipe')
      }
      const product = await this.db.products.get(id)
      if (!product) return
      const ingredient = await this.db.ingredients.get(product.ingredientId)
      if (ingredient?.preferredProductId === id) {
        delete ingredient.preferredProductId
        await this.db.ingredients.put(ingredient)
      }
      await this.db.products.delete(id)
      if (product.photoId) await this.removeUnreferencedPhoto(product.photoId)
    }))
  })}

  private async removeUnreferencedPhoto(id: string): Promise<void> {
    if (!(await this.db.products.where('photoId').equals(id).count())) {
      await this.db.photos.delete(id)
    }
  }

  private validatePhoto(photo: Photo): void {
    if (!photo.id.trim() || !(photo.blob instanceof Blob) || !['image/jpeg', 'image/png', 'image/webp'].includes(photo.mimeType) ||
        photo.blob.type !== photo.mimeType || photo.blob.size <= 0 || photo.blob.size > 10 * 1024 * 1024) {
      throw new CatalogueError('Допустимо непустое изображение JPEG, PNG или WebP размером до 10 МБ.','photoTypeSize')
    }
    validatePhotoProvenance(photo)
  }

  getPhoto(id: string): Promise<Photo | undefined> { return this.db.photos.get(id) }

  async deletePhoto(id: string): Promise<void> {return diagnoseMutation('catalogue','deletePhoto',async(_setContext,trace)=>{
    await diagnoseTransaction(trace,()=>this.db.transaction('rw', [this.db.photos, this.db.products], async () => {
      if (await this.db.products.where('photoId').equals(id).count()) throw new CatalogueError('Фото используется в карточке товара.','photoInUse')
      await this.db.photos.delete(id)
    }))
  })}
}

export const catalogue = new CatalogueRepository(new MoreFoodDatabase())
