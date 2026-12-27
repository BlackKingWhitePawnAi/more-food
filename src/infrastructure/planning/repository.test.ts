import 'fake-indexeddb/auto'
import {afterEach,beforeEach,describe,expect,it} from 'vitest'
import {CatalogueRepository,MoreFoodDatabase} from '../catalogue/repository'
import {PlanningRepository,frozenSnapshot,forecastProduct} from './repository'
import {RecipeRepository} from '../recipes/repository'
import type { ResolvedRecipe } from '../../domain/recipes'
const MON='2026-12-28',TUE='2026-12-29',FRI='2027-01-01',THU='2026-12-31',SAT='2027-01-02',SUN='2027-01-03'
const q=(n:number)=>n*1000
let db:MoreFoodDatabase, cat:CatalogueRepository, repo:PlanningRepository
const makeRecipe=(id='r',productId:string|undefined='p',qty=500):ResolvedRecipe=>({id,title:'Курица',servings:2,items:[{id:'item',ingredientId:'i',productId,inputAmount:qty,inputUnit:'g',normalizedQty:{milli:q(qty),unit:'g'},conversionFactors:{},nutritionSources:{ingredient:{basis:'per100g',kcal:120,proteinG:20,fatG:4,carbsG:1}}}]})
beforeEach(async()=>{db=new MoreFoodDatabase('planning-test-'+crypto.randomUUID());cat=new CatalogueRepository(db);repo=new PlanningRepository(db,()=>`${MON}T12:00:00Z`,()=>SUN);await cat.saveIngredient({id:'i',name:'Курица',aliases:[],baseUnit:'g',source:'manual',defaultNutrition:{basis:'per100g',kcal:120,proteinG:20,fatG:4,carbsG:1}});await cat.saveProduct({id:'p',ingredientId:'i',name:'Курица 500г',purchaseMode:'packaged',packageQty:q(500),packageUnit:'g',source:'manual'});await cat.setPreferredProduct('i','p');await new RecipeRepository(db).save({id:'r',title:'Курица',servings:2,items:[{id:'item',ingredientId:'i',productId:'p',inputAmount:500,inputUnit:'g'}]})})
afterEach(async()=>{await db.delete()})
describe('planning persistence and transactions',()=>{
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
    const input={key:'receipt',productId:'p',quantity:q(500),unit:'g' as const,purchasedOn:MON};await Promise.all([repo.purchase(input),repo.purchase(input)]);expect(await repo.stock()).toHaveLength(1);expect(await repo.operations()).toHaveLength(1);await expect(repo.purchase({...input,quantity:q(250)})).rejects.toThrow(/ключ/i)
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
    const result=await Promise.allSettled([new RecipeRepository(db).delete('r'),repo.scheduleCooking({id:'race',recipe:makeRecipe(),date:MON,cookServings:2,eatServings:2})]);expect(result.filter(x=>x.status==='fulfilled')).toHaveLength(1);const row=await db.mealPlans.get('race');if(row)expect(await db.recipes.get(row.recipeId)).toBeDefined();else expect(await db.recipes.get('r')).toBeUndefined()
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
