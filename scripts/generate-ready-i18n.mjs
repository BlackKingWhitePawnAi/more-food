/** Compact offline vocabulary derived from pinned UniTools bilingual source
 * and normalized More Food recipe definitions (CC BY-SA 4.0).
 * Does not modify either source or any persistent user record. */
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const root=fileURLToPath(new URL('..',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const sourceBytes=readFileSync(join(root,'public/data/unitools-recipes-v2.json'))
const normalizedBytes=readFileSync(join(root,'public/data/starter-normalized-v1.json'))
const source=JSON.parse(sourceBytes),normalized=JSON.parse(normalizedBytes)
if(normalized.sourceSha256!==sha(sourceBytes)||normalized.license!=='CC BY-SA 4.0')throw Error('Starter source mismatch')
const definitions=new Map(normalized.ingredients.map(row=>[row.id,row]))
const recipes=new Map(normalized.recipes.map(row=>[row.slug,row]))
const rows=new Map()
const suffixes={'':'',' (по объёму)':' (by volume)',' (веточки)':' (sprigs)',' (ломтики)':' (slices)'}
for(const template of source.recipes){
 const recipe=recipes.get(template.slug)
 if(!recipe)throw Error('Missing normalized recipe '+template.slug)
 for(const row of recipe.rows){
  if(row.kind==='note')continue
  const definition=definitions.get(row.ingredientId),original=template.ingredients[row.row]
  if(!definition||!original||!definition.name.startsWith(definition.sourceName))throw Error('Missing source ingredient '+row.ingredientId)
  const suffix=definition.name.slice(definition.sourceName.length)
  if(!Object.hasOwn(suffixes,suffix))throw Error('Unexpected suffix '+row.ingredientId)
  const value=[definition.id,definition.name,original.name.en+suffixes[suffix],original.name.en,definition.unit,definition.fdcId]
  if(rows.has(definition.id)&&rows.get(definition.id)[2]!==value[2])throw Error('Ambiguous English name '+definition.id)
  rows.set(definition.id,value)
 }
}
if(rows.size!==definitions.size)throw Error('Incomplete normalized vocabulary')
const result={format:'more-food.ready-vocabulary.v1',license:'CC BY-SA 4.0',source:'https://theunitools.com/en/data',sourceSha256:sha(sourceBytes),normalizedSha256:sha(normalizedBytes),rows:[...rows.values()].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)}
const text=JSON.stringify(result)+'\n',target=join(root,'src/i18n/content/ready-vocabulary.json')
if(process.argv.includes('--check')){
 if(readFileSync(target,'utf8')!==text)throw Error('Ready vocabulary stale; regenerate and review source changes.')
}else writeFileSync(target,text)
console.log('Verified ready ingredient vocabulary:',rows.size)

// Saved canonical materializations use the historical Russian evidence, not
// the UI locale. This compact read-only projection stores only an exact digest
// of that evidence, English presentation, and the permissible catalogue IDs.
// The runtime verifies the digest before projecting any text.
const ruUnits={g:'г',kg:'кг',ml:'мл',l:'л',piece:'шт.',tsp:'ч. л.',tbsp:'ст. л.',clove:'зубчик(и)',pinch:'щепотка',sprig:'веточка',slice:'ломтик',toTaste:'по вкусу'}
const enUnits={g:'g',kg:'kg',ml:'ml',l:'L',piece:'pcs',tsp:'tsp',tbsp:'tbsp',clove:'clove(s)',pinch:'pinch',sprig:'sprig',slice:'slice',toTaste:'to taste'}
const raw=(item,lang)=>{
 const units=lang==='ru'?ruUnits:enUnits
 return item.name[lang]+' — '+(item.quantity===null?units[item.unit]:item.quantity+' '+units[item.unit])+
  (item.note?' · '+item.note[lang]:'')+
  (item.scaling==='fixed'?(lang==='ru'?' · количество фиксированное':' · fixed quantity'):item.scaling==='damped'?(lang==='ru'?' · масштабирование умеренное':' · moderate scaling'):'')
}
const attribution=source.source.attribution+' · '+source.source.license+' · '+source.source.homepage
function instructions(template,notes,lang){
 const steps=template.steps.map((step,index)=>(index+1)+'. '+step.text[lang]+(step.minutes===null?'':' ('+step.minutes+(lang==='ru'?' мин.)':' min)'))).join('\n')
 return lang==='ru'?steps+'\n\nИсточник: '+attribution+
 '\nКоличество в мерных ложках и масса типовых порций — оценки. Исходные фиксированные и умеренно масштабируемые строки сверяйте при изменении порций.'+
 (notes.length?'\n\nУточнить при приготовлении (не входит в количественный расчёт закупок и КБЖУ):\n'+notes.map(n=>'• '+n).join('\n'):''):
 steps+'\n\nSource: '+attribution+
 '\nMeasuring-spoon quantities and typical portion weights are estimates. Check the original fixed and moderately scaled amounts when changing servings.'+
 (notes.length?'\n\nCheck during preparation (not included in shopping or nutrition calculations):\n'+notes.map(n=>'• '+n).join('\n'):'')
}
const savedRecipes=[]
const permittedDefinitions=normalized.ingredients.map(definition=>[definition.id,definition.preferredId??null])
const permittedIndex=new Map(permittedDefinitions.map(([id],index)=>[id,index]))
for(const template of source.recipes){
 const normalizedRecipe=recipes.get(template.slug),sourceRows=[],permitted=[],ruNotes=[],enNotes=[]
 for(const row of normalizedRecipe.rows){
  const item=template.ingredients[row.row]
  if(row.kind==='note'){ruNotes.push(raw(item,'ru'));enNotes.push(raw(item,'en'));continue}
  const definition=definitions.get(row.ingredientId)
  const marker=row.kind==='estimatedMass'?'≈ '+row.milli/1000+' г (USDA FDC '+row.weight.fdcId+', мера '+row.weight.portionId+')':
    row.kind==='estimatedVolume'?'≈ '+row.milli/1000+' мл (мерная ложка NIST)':row.kind==='count'?'Количество в штуках; масса не уточнена':undefined
  sourceRows.push([row.row,row.milli/1000,definition.unit,raw(item,'ru')+(marker?' → '+marker:'')])
  permitted.push([row.row,permittedIndex.get(definition.id)])
 }
 const n=template.nutritionPerServing
 const category=['breakfast','lunch','dinner','dessert','snack'].includes(template.category)?template.category:null
 const evidence=[template.name.ru.trim(),template.baseServings,instructions(template,ruNotes,'ru'),category,[n.calories,n.protein,n.fat,n.carbs],sourceRows]
 const hash=sha(JSON.stringify(evidence))
 savedRecipes.push([template.slug,hash,template.name.en,template.nativeName,instructions(template,enNotes,'en').trim(),permitted])
}
const projection={format:'more-food.saved-starter-presentation.v1',license:source.source.license,source:source.source.homepage,sourceSha256:sha(sourceBytes),normalizedSha256:sha(normalizedBytes),definitions:permittedDefinitions,recipes:savedRecipes}
const projectionText=JSON.stringify(projection)+'\n',projectionTarget=join(root,'src/i18n/content/saved-starter-presentation.json')
if(process.argv.includes('--check')){
 if(readFileSync(projectionTarget,'utf8')!==projectionText)throw Error('Saved starter projection stale; regenerate and review source changes.')
}else writeFileSync(projectionTarget,projectionText)
console.log('Verified saved starter projections:',savedRecipes.length)
