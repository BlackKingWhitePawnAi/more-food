import type {Ingredient} from '../../domain/catalogue/types'
import {normalizeSearch} from '../../domain/catalogue/validation'
import {starterRecipeOrigin,type StarterRecipeTemplate,type StarterUnit} from '../../domain/recipe-templates'
import {quantityMetadata} from '../import/parser'
import type {ExtractedItem,ImportedRecipeDraft,ImportedUnit,ImportIssue} from '../import/types'

export const starterUnitLabels:Record<StarterUnit,string>={g:'г',kg:'кг',ml:'мл',l:'л',piece:'шт.',tsp:'ч. л.',tbsp:'ст. л.',clove:'зубчик(и)',pinch:'щепотка',sprig:'веточка',slice:'ломтик',toTaste:'по вкусу'}
const unit=(source:StarterUnit):ImportedUnit=>source==='piece'?'pcs':(['g','kg','ml','l','tsp','tbsp','clove','pinch','sprig','slice'] as const).find(value=>value===source)??'unknown'
function base(source:StarterUnit){return source==='g'||source==='kg'?'g':source==='ml'||source==='l'?'ml':source==='piece'?'pcs':undefined}

/** Only unique exact name/alias and directly compatible units are suggested.
 * Neither ingredient creation nor conversions happen during browsing/import. */
export function starterTemplateImportDraft(template:StarterRecipeTemplate,ingredients:readonly Ingredient[]):ImportedRecipeDraft{
  const heading=[template.name.ru,'Порций: '+template.baseServings,'Ингредиенты:'].join('\n')+'\n'
  let offset=heading.length
  const items:ExtractedItem[]=template.ingredients.map((source,index)=>{
    const names=[source.name.ru,source.name.en].map(normalizeSearch)
    const matches=ingredients.filter(i=>[i.name,...i.aliases].some(name=>names.includes(normalizeSearch(name))))
    const direct=base(source.unit)
    const suggestion=matches.length===1&&direct===matches[0]!.baseUnit&&source.quantity!==null?matches[0]:undefined
    const rawText=source.name.ru+' — '+(source.quantity===null?starterUnitLabels[source.unit]:String(source.quantity)+' '+starterUnitLabels[source.unit])+
      (source.note?' · '+source.note.ru:'')+(source.scaling==='linear'?'':source.scaling==='damped'?' · масштабирование умеренное':' · количество фиксированное')
    const span={line:index+4,start:offset,end:offset+rawText.length};offset+=rawText.length+1
    const issues:ImportIssue[]=[]
    if(source.quantity===null)issues.push({code:'optional-quantity',message:'Количество не указано. Уточните его или явно исключите строку из количественного рецепта.',blocking:true})
    else if(!direct)issues.push({code:'measure-volume-required',message:'Исходная мера требует подтверждённого пересчёта. Укажите количество в граммах, миллилитрах или штуках.',blocking:true})
    if(!matches.length)issues.push({code:'unmatched-ingredient',message:'Точное название или синоним не найден в каталоге.',blocking:true})
    else if(matches.length>1)issues.push({code:'ambiguous-ingredient',message:'Несколько точных совпадений. Выберите подходящий ингредиент.',blocking:true})
    else if(direct&&matches[0]!.baseUnit!==direct)issues.push({code:'conversion-required',message:'Единица найденного ингредиента отличается; требуется подтверждённый пересчёт.',blocking:true})
    return {id:'starter-'+template.slug+'-'+index,rawText,span,name:source.name.ru,brand:null,amount:source.quantity,amountText:source.quantity===null?null:String(source.quantity),rawAmountText:source.quantity===null?null:String(source.quantity),
      unit:unit(source.unit),rawUnitText:starterUnitLabels[source.unit],qualifier:source.note?.ru,
      quantity:quantityMetadata(source.quantity,undefined,rawText),sourceLine:span.line,componentIndex:0,section:null,note:source.note?.ru??null,candidateIds:matches.map(i=>i.id),
      ...(suggestion?{ingredientId:suggestion.id}:{}),productCandidateIds:[],
      matchStatus:suggestion?'exact':matches.length>1?'ambiguous':matches.length?'suggested':'unmatched',issues}
  })
  const instructions=template.steps.map((step,index)=>`${index+1}. ${step.text.ru}${step.minutes===null?'':` (${step.minutes} мин.)`}`).join('\n')
  const origin=starterRecipeOrigin(template)
  const notes=`Источник рецепта: ${origin.attribution} · ${origin.license} · ${origin.sourceUrl}\nПорций в источнике: ${template.baseServings}. Строки с фиксированным/умеренным масштабированием проверяйте отдельно при изменении числа порций.`
  const category=template.category==='breakfast'||template.category==='dessert'||template.category==='snack'?template.category:null
  return {title:template.name.ru,servings:template.baseServings,category,items,instructions,notes,issues:[],
    rawText:heading+items.map(row=>row.rawText).join('\n')+'\n\nПриготовление:\n'+instructions+'\n\n'+notes,requiresReview:true}
}
