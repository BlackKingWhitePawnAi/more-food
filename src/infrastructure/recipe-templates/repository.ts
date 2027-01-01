import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import type {Ingredient} from '../../domain/catalogue/types'
import {normalizeSearch,validateIngredient} from '../../domain/catalogue/validation'
import type {Weekday} from '../../domain/forecast'
import {isRecipeCategory,sameRecipeOrigin,type RecipeDraft,type RecipeItemDraft} from '../../domain/recipes'
import {starterRecipeOrigin,type StarterRecipeTemplate} from '../../domain/recipe-templates'
import {normalizedStarterRows,normalizedStarterUnitLabels,type NormalizedStarterCatalog,type NormalizedStarterIngredient} from '../../domain/recipe-templates/normalized'
import {catalogue,type MoreFoodDatabase} from '../catalogue/repository'
import {PlanningRepository} from '../planning/repository'
import {RecipeRepository} from '../recipes/repository'
import type {StoredRecipe} from '../recipes/types'
import {starterUnitLabels} from './importDraft'

export class StarterMaterializationFailure extends Error {
 constructor(readonly reason:'ingredientId'|'recipeId',message:string){super(message);this.name='StarterMaterializationFailure'}
}

export interface ReadyStarterSelection{
 template:StarterRecipeTemplate
 normalized:NormalizedStarterCatalog
}
interface CookInput{
 id:string;date:string;cookServings:number;eatServings:number;slot?:string;repeat?:{end:string;days:Weekday[]}
}
interface SeriesInput{
 id:string;start:string;days:readonly Weekday[];cookServings:number;eatServings:number;slot?:string
}
function sameName(ingredient:Ingredient,name:string){
 const key=normalizeSearch(name)
 return [ingredient.name,...ingredient.aliases].some(candidate=>normalizeSearch(candidate)===key)
}
function sameDraft(recipe:StoredRecipe,draft:RecipeDraft){
 return Boolean(recipe.recipeOrigin&&draft.recipeOrigin&&sameRecipeOrigin(recipe.recipeOrigin,draft.recipeOrigin)
  &&recipe.title===draft.title&&recipe.servings===draft.servings&&recipe.instructions===draft.instructions&&recipe.category===draft.category
  &&recipe.cookedYield===undefined&&recipe.items.length===draft.items.length
  &&recipe.items.every((item,index)=>{
    const row=draft.items[index]!
    return item.ingredientId===row.ingredientId&&item.productId===undefined&&item.inputUnit===row.inputUnit&&Number(item.inputAmount)===Number(row.inputAmount)&&item.rawText===row.rawText
  }))
}

/** The source and normalizer are immutable read-only inputs; only an explicit
 * Save action invokes this repository. All ingredient/recipe/plan writes share
 * one Dexie transaction. Never overwrite user catalogue or adapted recipes. */
export class ReadyStarterRepository{
 private readonly recipes:RecipeRepository
 private readonly planning:PlanningRepository
 constructor(public readonly db:MoreFoodDatabase,clock=()=>new Date().toISOString(),today?:()=>string){
  this.recipes=new RecipeRepository(db,clock)
  this.planning=new PlanningRepository(db,clock,today)
 }
 private async ingredient(definition:NormalizedStarterIngredient):Promise<Ingredient>{
  if(definition.preferredId){
   const preferred=await this.db.ingredients.get(definition.preferredId)
   // A previously deleted or adapted initial seed must not be restored or
   // silently treated as a different ingredient/unit.
   if(preferred&&preferred.baseUnit===definition.unit&&sameName(preferred,definition.preferredName??definition.sourceName))return preferred
  }
  // Stable source-specific fallback; if the user has changed its identity
  // or someone occupies the ID, use a distinct record instead of overwriting.
  for(let index=0;index<1000;index++){
    const id=definition.id+(index?':'+index:'')
    const current=await this.db.ingredients.get(id)
    if(current){
      if(current.source==='seed'&&current.sourceId===definition.id&&current.baseUnit===definition.unit&&normalizeSearch(current.name)===normalizeSearch(definition.name))return current
      continue
    }
    const next=validateIngredient({id,name:definition.name,baseUnit:definition.unit,aliases:[definition.sourceName],
      source:'seed',sourceId:definition.id,
      sourceUrl:definition.fdcId?'https://fdc.nal.usda.gov/food-details/'+definition.fdcId+'/nutrients':'https://theunitools.com/en/data',
      license:definition.fdcId?'CC BY-SA 4.0; USDA CC0 1.0':'CC BY-SA 4.0',...(definition.nutrition?{defaultNutrition:definition.nutrition}:{})})
    await this.db.ingredients.add(next)
    return next
  }
  throw new StarterMaterializationFailure('ingredientId','Не удалось выбрать свободный идентификатор ингредиента готового рецепта.')
 }
 private async materialize({template,normalized}:ReadyStarterSelection):Promise<StoredRecipe>{
   const origin=starterRecipeOrigin(template),items:RecipeItemDraft[]=[],notes:string[]=[]
   const sourceRows=normalizedStarterRows(template,normalized)
   const prefix='starter-recipe:'+template.slug
   for(const {row,source,ingredient} of sourceRows){
      const raw=source.name.ru+' — '+(source.quantity===null?starterUnitLabels[source.unit]:source.quantity+' '+starterUnitLabels[source.unit])+
        (source.note?' · '+source.note.ru:'')+(source.scaling==='fixed'?' · количество фиксированное':source.scaling==='damped'?' · масштабирование умеренное':'')
      if(row.kind==='note'){notes.push(raw);continue}
      const selected=await this.ingredient(ingredient!)
      const unit=ingredient!.unit
      const marker=row.kind==='estimatedMass'?'≈ '+row.milli/1000+' г (USDA FDC '+row.weight!.fdcId+', мера '+row.weight!.portionId+')':
        row.kind==='estimatedVolume'?'≈ '+row.milli/1000+' мл (мерная ложка NIST)':row.kind==='count'?'Количество в штуках; масса не уточнена':undefined
      items.push({id:prefix+':'+row.row,ingredientId:selected.id,inputAmount:row.milli/1000,inputUnit:unit,
        rawText:raw+(marker?' → '+marker:'')})
   }
   const steps=template.steps.map((step,index)=>(index+1)+'. '+step.text.ru+(step.minutes===null?'':' ('+step.minutes+' мин.)')).join('\n')
   const instructions=steps+'\n\nИсточник: '+origin.attribution+' · '+origin.license+' · '+origin.sourceUrl+
     '\nКоличество в мерных ложках и масса типовых порций — оценки. Исходные фиксированные и умеренно масштабируемые строки сверяйте при изменении порций.'+
     (notes.length?'\n\nУточнить при приготовлении (не входит в количественный расчёт закупок и КБЖУ):\n'+notes.map(n=>'• '+n).join('\n'):'')
   const base:RecipeDraft={id:prefix,title:template.name.ru,servings:template.baseServings,instructions,items,
     ...(isRecipeCategory(template.category)?{category:template.category}:{}),recipeOrigin:origin}
   for(let revision=0;revision<1000;revision++){
     const id=prefix+(revision?':'+revision:'')
     const draft={...base,id,items:items.map(item=>({...item,id:id+':row:'+item.id.slice(prefix.length+1)}))}
     const previous=await this.db.recipes.get(id)
     if(previous){
       const saved=await this.recipes.get(id)
       if(saved&&sameDraft(saved,draft))return saved
       continue
     }
     return this.recipes.save(draft)
   }
   throw new StarterMaterializationFailure('recipeId','Не удалось сохранить готовый рецепт без перезаписи личных рецептов.')
 }
 private writeTables(){
   return [this.db.ingredients,this.db.products,this.db.recipes,this.db.recipeItems,this.db.mealPlans,this.db.cookingSeries]
 }
 save(selection:ReadyStarterSelection){return diagnoseMutation('recipes','saveStarter',(_setContext,trace)=>{
   return diagnoseTransaction(trace,()=>this.db.transaction('rw',this.writeTables(),()=>this.materialize(selection)))
 })}
 schedule(selection:ReadyStarterSelection,input:CookInput){return diagnoseMutation('recipes','scheduleStarter',(_setContext,trace)=>{
   return diagnoseTransaction(trace,()=>this.db.transaction('rw',this.writeTables(),async()=>{
     const recipe=await this.materialize(selection)
     return this.planning.scheduleCooking({...input,recipe})
   }))
 })}
 recordCookingNow(selection:ReadyStarterSelection,input:{id:string;date:string;cookServings:number;expiresOn?:string}){return diagnoseMutation('recipes','recordStarterCookingNow',(_setContext,trace)=>{
   return diagnoseTransaction(trace,()=>this.db.transaction('rw',[...this.writeTables(),this.db.cookedBatches,this.db.stockLots,this.db.stockOperations],async()=>{
     const recipe=await this.materialize(selection)
     return this.planning.recordCookingNow({...input,recipe})
   }))
 })}
 createSeries(selection:ReadyStarterSelection,input:SeriesInput){return diagnoseMutation('recipes','seriesStarter',(_setContext,trace)=>{
   return diagnoseTransaction(trace,()=>this.db.transaction('rw',this.writeTables(),async()=>{
     const recipe=await this.materialize(selection)
     return this.planning.createCookingSeries({...input,recipe})
   }))
 })}
}
export const readyStarterRecipes=new ReadyStarterRepository(catalogue.db)

export function starterRowLabel(row:ReturnType<typeof normalizedStarterRows>[number]){
 return row.row.kind==='note'?'Уточнить при приготовлении':row.row.milli/1000+' '+normalizedStarterUnitLabels[row.ingredient!.unit]
}
