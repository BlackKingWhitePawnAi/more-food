import type {ScannedConsumption} from '../nutrition/scanned'
/** Pure local-date, fixed-point food procurement simulation. No I/O or database mutations. */
import { scaleQuantity } from '../quantities';
import type {RestaurantSnapshotEvidence} from '../venues';
export type LocalDate = string;
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7; // ISO: Monday = 1
export type BaseUnit = 'g' | 'ml' | 'pcs';
export type Milli = number;

export interface ForecastProduct {
  id: string;
  ingredientId: string;
  unit: BaseUnit;
  purchaseMode: 'packaged' | 'loose';
  /** True only for a verified, unmodified canonical no-brand ingredient card. */
  canonicalNoBrand?: true;
  /** Already converted to the product's ingredient base unit. */
  packageQty?: Milli;
  /** Explicit optional step for loose goods; default one fixed-point tick. */
  purchaseStep?: Milli;
  /** Inclusive usable days from purchase; legacy 0 and 1 both mean same-day only. */
  shelfLifeDays?: number;
}
export interface ForecastStockLot {
  id: string;
  productId: string;
  remainingQty: Milli;
  unit: BaseUnit;
  purchasedOn: LocalDate;
  expiresOn?: LocalDate;
  state: 'active' | 'discarded';
}
export interface SnapshotItem {
  ingredientId: string;
  productId?: string;
  /** Normalized quantity for the full frozen snapshot recipe, not per serving. */
  normalizedQty?: Milli;
  normalizedUnit?: BaseUnit;
}
export interface RecipeSnapshot {
  servings: number;
  items: readonly SnapshotItem[];
  restaurant?:RestaurantSnapshotEvidence;
}
export interface DirectProduct { lotId: string; productId: string; ingredientId: string; quantity: Milli; unit: BaseUnit }
interface ForecastMealBase {
  consumptionVoidedAt?:string;
  scannedConsumption?:ScannedConsumption;
  id: string;
  date: LocalDate;
  cookServings: number;
  eatServings: number;
  status: 'planned' | 'cooked' | 'skipped';
  snapshot: RecipeSnapshot;
}
export interface RecipeForecastMeal extends ForecastMealBase { recipeId: string; batchId?: string; immediateBatchConsumption?: true; directProduct?: never; fromOutsideStock?: never; restaurant?:never }
export interface DirectForecastMeal extends ForecastMealBase { immediateBatchConsumption?:never; directProduct: DirectProduct; recipeId?: never; batchId?: never; fromOutsideStock?: never; restaurant?:never }
export interface ExternalProductMeal extends ForecastMealBase {
  immediateBatchConsumption?:never; scannedConsumption?:ScannedConsumption; fromOutsideStock: true; status: 'cooked'; cookServings: 0; eatServings: 1;
  directProduct?: never; recipeId?: never; batchId?: never; restaurant?:never
}
export interface RestaurantForecastMeal extends ForecastMealBase { immediateBatchConsumption?:never; recipeId:string;cookServings:0;batchId?:never;directProduct?:never;fromOutsideStock?:never;restaurant:{venueId:string;creation:{date:string;servings:number;revision:string;slot?:string;actualDate?:string;repeat?:{id:string;start:string;end:string;days:Weekday[]}};voidedAt?:string} }
export type ForecastMeal = RecipeForecastMeal | DirectForecastMeal | RestaurantForecastMeal | ExternalProductMeal;
export function isVoidedRestaurantMeal(m:ForecastMeal){return m.restaurant?.voidedAt!==undefined}
export function isVoidedConsumption(m:ForecastMeal){return m.consumptionVoidedAt!==undefined||isVoidedRestaurantMeal(m)}
export function isActualConsumption(m:ForecastMeal){return m.status==='cooked'&&m.eatServings>0&&!isVoidedConsumption(m)}


export interface ForecastCookedBatch {
  id:string;recipeId:string;snapshot:RecipeSnapshot;remainingServings:number;cookedDate:LocalDate;expiresOn?:LocalDate;
}
export interface LeftoverSuggestion {
  mealId:string;batchId:string;recipeId:string;date:LocalDate;servings:number;expiresOn:LocalDate;
}
export interface PlanningInput {
  start: LocalDate;
  end: LocalDate;
  products: readonly ForecastProduct[];
  stock: readonly ForecastStockLot[];
  meals: readonly ForecastMeal[];
  cookedBatches?:readonly ForecastCookedBatch[];
  /** Omit to allow any day; empty means no shopping dates. */
  shoppingWeekdays?: readonly Weekday[];
  /** Optional forecast-only expiry evidence for a contemplated ingredient purchase. Never copied from a stock lot. */
  expectedIngredientExpiry?: Readonly<Record<string, LocalDate>>;
}
export type WarningCode = 'select-product' | 'unknown-product' | 'invalid-quantity' | 'incompatible-unit' |
  'ingredient-mismatch' | 'unknown-shelf-life' | 'expired-stock' | 'buy-earlier' | 'expiry-shortage' |
  'shortage' | 'missing-package';
export interface PlanningWarning {
  code: WarningCode;
  date: LocalDate;
  productId?: string;
  mealId?: string;
  ingredientId?: string;
  qty?: Milli;
  /** Proposed additional shopping day, not an actual or virtual purchase. */
  suggestedShoppingDate?: LocalDate;
}
export interface Demand {
  date: LocalDate;
  productId: string;
  unit: BaseUnit;
  quantity: Milli;
  recipeIds: readonly string[];
  mealIds: readonly string[];
}
/** Gross recipe need with no SKU allocation. Not a stock shortage or purchase. */
export interface IngredientDemand {
  date: LocalDate;
  ingredientId: string;
  unit: BaseUnit;
  quantity: Milli;
  recipeIds: readonly string[];
  mealIds: readonly string[];
}
export interface IngredientNetDemand extends IngredientDemand {
  /** Actual residual inventory after direct reservations and concrete SKU forecasts. */
  coveredActual: Milli;
  /** Part of coveredActual from lots with no recorded expiry; check freshness. */
  coverageUnknownExpiry: Milli;
  short: Milli;
  /** Residual already suggested SKU purchase, not physical inventory. */
  coveredProjected:Milli;
  /** Coverage from a specific SKU; the cook must explicitly select that product. */
  coveredRequiringProduct:Milli;
  additionalShort:Milli;
}
export interface IngredientPurchaseSuggestion {
  ingredientId:string;
  unit:BaseUnit;
  quantity:Milli;
  buyOn:LocalDate;
  neededBy:LocalDate;
  dates:readonly LocalDate[];
  mealIds:readonly string[];
  evidence:'entered-date'|'catalogue'|'conditional'|'insufficient-date';
  expiresOn?:LocalDate;
  catalogueProductIds?:readonly string[];
  needsExtraShoppingDay:boolean;
}
export interface Purchase {
  date: LocalDate;
  productId: string;
  unit: BaseUnit;
  packCount?: number;
  purchaseQty: Milli;
  neededQty: Milli;
  neededBy: LocalDate;
  recipeIds: readonly string[];
  expiresOn?: LocalDate;
}
export interface Coverage {
  productId: string;
  date: LocalDate;
  needed: Milli;
  covered: Milli;
  short: Milli;
  recipeIds: readonly string[];
}
export interface ProjectedDay {
  date: LocalDate;
  /** Only unexpired, usable quantities. */
  remaining: Record<string, Milli>;
  /** Cumulative unconsumed expired quantities, excluded from remaining. */
  expired: Record<string, Milli>;
  coverage: readonly Coverage[];
}
export interface PlanningResult {
  demand: readonly Demand[];
  ingredientDemand: readonly IngredientDemand[];
  ingredientNetDemand:readonly IngredientNetDemand[];
  ingredientPurchaseSuggestions:readonly IngredientPurchaseSuggestion[];
  leftoverSuggestions:readonly LeftoverSuggestion[];
  purchases: readonly Purchase[];
  days: readonly ProjectedDay[];
  warnings: readonly PlanningWarning[];
}
export interface RepeatInput {
  start: LocalDate;
  end: LocalDate;
  weekdays: readonly Weekday[];
  template: Omit<RecipeForecastMeal, 'id' | 'date' | 'status'>;
  idPrefix: string;
}
const ALL_WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
const MS_DAY = 86_400_000;
const MAX_HORIZON = 366;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

export function isLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}
function assertDate(value: LocalDate): void {
  if (!isLocalDate(value)) throw new RangeError(`Invalid local date: ${value}`);
}
export function addDays(date: LocalDate, days: number): LocalDate {
  assertDate(date);
  if (!Number.isSafeInteger(days)) throw new RangeError('Invalid day offset');
  const result = new Date(Date.parse(`${date}T00:00:00.000Z`) + days * MS_DAY).toISOString().slice(0, 10);
  assertDate(result);
  return result;
}
export function weekday(date: LocalDate): Weekday {
  assertDate(date);
  return (new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7) as Weekday;
}
function dateRange(start: LocalDate, end: LocalDate): LocalDate[] {
  assertDate(start); assertDate(end);
  const count = (Date.parse(end) - Date.parse(start)) / MS_DAY + 1;
  if (count < 1 || count > MAX_HORIZON) throw new RangeError('Planning horizon must be 1–366 days');
  return Array.from({length: count}, (_, i) => addDays(start, i));
}
function validateWeekdays(values: readonly Weekday[]): Set<Weekday> {
  if (values.some(v => !ALL_WEEKDAYS.includes(v))) throw new RangeError('Invalid shopping weekday');
  return new Set(values);
}
/** Each repeated entry represents its own cooking event, never an inferred leftover. */
export function expandRepeat(input: RepeatInput): RecipeForecastMeal[] {
  const weekdays = validateWeekdays(input.weekdays);
  return dateRange(input.start, input.end).filter(d => weekdays.has(weekday(d))).map(date => ({
    ...input.template, snapshot: {...input.template.snapshot, items: input.template.snapshot.items.map(i => ({...i}))},
    id: `${input.idPrefix}:${date}`, date, status: 'planned',
  }));
}
function validQty(q: unknown): q is Milli { return typeof q === 'number' && Number.isSafeInteger(q) && q >= 0; }
function addQty(a: Milli, b: Milli): Milli {
  const r = a + b;
  if (!validQty(r)) throw new RangeError('Quantity exceeds fixed-point safe range');
  return r;
}
function scaleQty(q: Milli, unit: BaseUnit, from: number, to: number): Milli | undefined {
  const result = scaleQuantity({milli:q,unit},from,to);
  return result.ok ? result.value.milli : undefined;
}
function uniqueSorted(values: Iterable<string>): string[] { return [...new Set(values)].sort(compare); }
function demandKey(date: string, product: string): string { return JSON.stringify([date, product]); }

export function buildDemand(input: PlanningInput): { demand: Demand[]; ingredientDemand: IngredientDemand[]; warnings: PlanningWarning[] } {
  const dates = dateRange(input.start, input.end);
  const inRange = new Set(dates);
  const products = productMap(input.products);
  const warnings: PlanningWarning[] = [];
  const byKey = new Map<string, Demand>();
  const byIngredient = new Map<string, IngredientDemand>();
  const ids = new Set<string>();
  for (const meal of [...input.meals].sort((a,b) => compare(a.date,b.date)||compare(a.id,b.id))) {
    assertDate(meal.date);
    if (ids.has(meal.id)) throw new RangeError(`Duplicate meal ID: ${meal.id}`);
    ids.add(meal.id);
    if (!inRange.has(meal.date) || meal.status !== 'planned') continue;
    if (meal.restaurant || meal.snapshot.restaurant || meal.directProduct || meal.cookServings === 0) continue; // Eat-only leftovers never consume raw stock.
    for (const item of meal.snapshot.items) {
      const context = {date: meal.date, mealId: meal.id, ingredientId: item.ingredientId};
      if (!item.productId) {
        const unit=item.normalizedUnit;
        if(unit!=='g'&&unit!=='ml'&&unit!=='pcs'){warnings.push({...context,code:'incompatible-unit'});continue;}
        const qty=item.normalizedQty===undefined?undefined:scaleQty(item.normalizedQty,unit,meal.snapshot.servings,meal.cookServings);
        if(qty===undefined||qty===0){warnings.push({...context,code:'invalid-quantity'});continue;}
        const key=JSON.stringify([meal.date,item.ingredientId,unit]),prior=byIngredient.get(key);
        byIngredient.set(key,{date:meal.date,ingredientId:item.ingredientId,unit,quantity:addQty(prior?.quantity??0,qty),
          recipeIds:uniqueSorted([...(prior?.recipeIds??[]),meal.recipeId]),mealIds:uniqueSorted([...(prior?.mealIds??[]),meal.id])});
        warnings.push({...context,code:'select-product'});
        continue;
      }
      const product = products.get(item.productId);
      if (!product) { warnings.push({...context, productId:item.productId, code:'unknown-product'}); continue; }
      if (product.ingredientId !== item.ingredientId) {warnings.push({...context, productId:product.id,code:'ingredient-mismatch'});continue;}
      if (item.normalizedUnit !== product.unit) {warnings.push({...context,productId:product.id,code:'incompatible-unit'});continue;}
      const qty = item.normalizedQty === undefined ? undefined : scaleQty(item.normalizedQty, product.unit, meal.snapshot.servings, meal.cookServings);
      if (qty === undefined) {warnings.push({...context,productId:product.id,code:'invalid-quantity'});continue;}
      if (qty === 0) { warnings.push({...context,productId:product.id,code:'invalid-quantity'}); continue; }
      const key = demandKey(meal.date, product.id), prior = byKey.get(key);
      byKey.set(key, {date:meal.date,productId:product.id,unit:product.unit,quantity:addQty(prior?.quantity??0, qty),
        recipeIds:uniqueSorted([...(prior?.recipeIds??[]),meal.recipeId]),mealIds:uniqueSorted([...(prior?.mealIds??[]),meal.id])});
    }
  }
  const demand = [...byKey.values()].sort((a,b)=>compare(a.date,b.date)||compare(a.productId,b.productId));
  const ingredientDemand=[...byIngredient.values()].sort((a,b)=>compare(a.date,b.date)||compare(a.ingredientId,b.ingredientId)||compare(a.unit,b.unit));
  return {demand,ingredientDemand,warnings};
}
function productMap(products: readonly ForecastProduct[]): Map<string, ForecastProduct> {
  const out = new Map<string, ForecastProduct>();
  for (const p of products) {
    if (out.has(p.id)) throw new RangeError(`Duplicate product ID: ${p.id}`);
    if (p.shelfLifeDays !== undefined && (!Number.isSafeInteger(p.shelfLifeDays) || p.shelfLifeDays < 0 || p.shelfLifeDays > 36_600)) throw new RangeError(`Invalid shelf life: ${p.id}`);
    out.set(p.id,p);
  }
  return out;
}
type Lot = ForecastStockLot & {virtual?: true};
function fefo(a: Lot,b: Lot): number {
  if (a.expiresOn && !b.expiresOn) return -1;
  if (!a.expiresOn && b.expiresOn) return 1;
  return compare(a.expiresOn??'', b.expiresOn??'') || compare(a.purchasedOn,b.purchasedOn) || compare(a.id,b.id);
}
function initialLots(input: PlanningInput, products: Map<string, ForecastProduct>): Lot[] {
  const ids = new Set<string>();
  const lots: Lot[] = [];
  for (const lot of input.stock) {
    if (ids.has(lot.id)) throw new RangeError(`Duplicate stock lot: ${lot.id}`);
    ids.add(lot.id);
    assertDate(lot.purchasedOn);
    if (lot.expiresOn !== undefined) assertDate(lot.expiresOn);
    if (!validQty(lot.remainingQty)) throw new RangeError(`Invalid stock quantity: ${lot.id}`);
    if (lot.state !== 'active') continue;
    if (lot.purchasedOn > input.start) throw new RangeError(`Actual stock begins after planning start: ${lot.id}`);
    if (lot.expiresOn !== undefined && lot.expiresOn < lot.purchasedOn) throw new RangeError(`Stock expires before purchase: ${lot.id}`);
    if (products.get(lot.productId)?.unit !== lot.unit) throw new RangeError(`Unknown stock product or unit mismatch: ${lot.id}`);
    lots.push({...lot});
  }
  return lots;
}
function purchaseStep(product: ForecastProduct): Milli | undefined {
  const step = product.purchaseMode === 'packaged' ? product.packageQty : product.purchaseStep ?? (product.unit === 'pcs' ? 1000 : 1);
  return validQty(step) && step > 0 && (product.purchaseMode === 'packaged' || product.unit !== 'pcs' || step % 1000 === 0) ? step : undefined;
}
function consume(lots: Lot[], needed: Milli, date: LocalDate): Milli {
  let remainder = needed;
  for (const lot of lots) {
    if (remainder === 0) break;
    if (lot.purchasedOn > date || (lot.expiresOn !== undefined && lot.expiresOn < date)) continue;
    const take = Math.min(remainder,lot.remainingQty);
    lot.remainingQty -= take; remainder -= take;
  }
  return remainder;
}
interface Simulation { days: Coverage[]; lots: Lot[]; short: Milli }
function simulate(initial: readonly Lot[], days: readonly LocalDate[], demandByDay: ReadonlyMap<string, Demand>, productId: string, extra?: Lot): Simulation {
  const lots = [...initial.map(l=>({...l})), ...(extra?[{...extra}]:[])].sort(fefo);
  const rows: Coverage[] = []; let short = 0;
  for (const date of days) {
    const demand = demandByDay.get(demandKey(date,productId));
    if (!demand) continue;
    const remaining = consume(lots,demand.quantity,date);
    short = addQty(short,remaining);
    rows.push({productId,date,needed:demand.quantity,covered:demand.quantity-remaining,short:remaining,recipeIds:demand.recipeIds});
  }
  return {days:rows,lots,short};
}
function totalDemandBefore(days: readonly LocalDate[], demandByDay: ReadonlyMap<string,Demand>, productId:string, expiresOn?: LocalDate): Milli {
  let sum = 0;
  for (const date of days) if (expiresOn===undefined || date<=expiresOn) sum=addQty(sum,demandByDay.get(demandKey(date,productId))?.quantity??0);
  return sum;
}
function ceilDiv(n: Milli,d: Milli): number { return Number((BigInt(n)+BigInt(d)-1n)/BigInt(d)); }
function safeMultiple(n: number,d: Milli): Milli | undefined { const p=BigInt(n)*BigInt(d);return p<=MAX_SAFE?Number(p):undefined; }
function windows(days: readonly LocalDate[], shopping: Set<Weekday>): {days: LocalDate[]; canShop:boolean}[] {
  const result: {days: LocalDate[]; canShop:boolean}[]=[];
  for(const date of days) {
    const canShop=shopping.has(weekday(date));
    if(canShop || result.length===0) result.push({days:[date],canShop});
    else result[result.length-1]!.days.push(date);
  }
  return result;
}
function makeRecord(): Record<string,Milli> { return Object.create(null) as Record<string,Milli>; }

/** Reservations are exact-lot, not transferable SKU demand. Keep feasible
 * promises outside the shopping horizon too; old outstanding plans remain
 * reserved until confirmed, moved or skipped. Stock corrections can leave
 * an otherwise valid plan short, reported rather than inventing purchases. */
export function directReservations(stock: readonly ForecastStockLot[], meals: readonly ForecastMeal[]) {
  const lots = new Map(stock.map(lot=>[lot.id,lot]));
  const held = new Map<string,Milli>();
  const claims: {meal: DirectForecastMeal; covered: Milli}[] = [];
  for (const meal of [...meals].sort((a,b)=>compare(a.date,b.date)||compare(a.id,b.id))) {
    if (meal.restaurant || meal.snapshot.restaurant || !meal.directProduct || meal.status !== 'planned') continue;
    const d=meal.directProduct, lot=lots.get(d.lotId);
    const compatible=lot?.state==='active' && lot.productId===d.productId && lot.unit===d.unit &&
      lot.purchasedOn<=meal.date && (!lot.expiresOn || lot.expiresOn>=meal.date);
    const covered=compatible && validQty(d.quantity) ? Math.min(d.quantity,Math.max(0,lot.remainingQty-(held.get(lot.id)??0))) : 0;
    if(covered>0)held.set(d.lotId,addQty(held.get(d.lotId)??0,covered));
    claims.push({meal,covered});
  }
  return {held,claims};
}

/** Concrete SKU simulation has already reserved all of its actual lots across
 * the horizon. Use truly residual physical lots for unassigned needs, then
 * separately account for already proposed usable pack surplus. Forecast packs
 * are deliberately never treated as current stock. */
function coverIngredientNeeds(gross:readonly IngredientDemand[],residual:readonly Lot[],products:ReadonlyMap<string,ForecastProduct>,days:ProjectedDay[],warnings:PlanningWarning[]):IngredientNetDemand[]{
  const lots=residual.filter(lot=>lot.remainingQty>0).map(lot=>({...lot})).sort((a,b)=>Number(Boolean(a.virtual))-Number(Boolean(b.virtual))||fefo(a,b));
  return gross.map(need=>{
    let short=need.quantity,coverageUnknownExpiry=0,coveredProjected=0,coveredRequiringProduct=0;
    for(const lot of lots){
      if(!short)break;
      if(lot.remainingQty<=0||lot.unit!==need.unit||products.get(lot.productId)?.ingredientId!==need.ingredientId
        ||lot.purchasedOn>need.date||(lot.expiresOn&&lot.expiresOn<need.date)||lot.virtual&&!lot.expiresOn&&lot.purchasedOn<need.date)continue;
      const use=Math.min(short,lot.remainingQty);
      lot.remainingQty-=use;short-=use;
      if(!products.get(lot.productId)?.canonicalNoBrand)coveredRequiringProduct=addQty(coveredRequiringProduct,use);
      if(lot.virtual)coveredProjected=addQty(coveredProjected,use);
      else if(!lot.expiresOn)coverageUnknownExpiry=addQty(coverageUnknownExpiry,use);
      // Match the projected lot balance too; never present the same residual
      // quantity as both available stock and generic coverage.
      for(const day of days){
        if(day.date<need.date)continue;
        const record=lot.expiresOn&&lot.expiresOn<day.date?day.expired:day.remaining;
        const remaining=record[lot.productId]??0;
        if(remaining<use)throw new RangeError('Inconsistent ingredient stock projection');
        record[lot.productId]=remaining-use;
      }
      if(lot.expiresOn){
        let left=use;
        for(const warning of warnings){
          if(!left)break;
          if(warning.code!=='expired-stock'||warning.productId!==lot.productId||warning.date!==addDays(lot.expiresOn,1)||warning.qty===undefined)continue;
          const reduce=Math.min(left,warning.qty);warning.qty-=reduce;left-=reduce;
        }
      }
    }
    return {...need,coveredActual:need.quantity-short-coveredProjected,coverageUnknownExpiry,short:short+coveredProjected,coveredProjected,coveredRequiringProduct,additionalShort:short};
  });
}
function groupIngredientPurchases(needs:readonly IngredientNetDemand[],input:PlanningInput,dates:readonly LocalDate[],shopping:Set<Weekday>):IngredientPurchaseSuggestion[]{
  const groups=new Map<string,IngredientNetDemand[]>();
  for(const row of needs){
    if(!row.additionalShort)continue;
    const key=JSON.stringify([row.ingredientId,row.unit]),group=groups.get(key)??[];
    group.push(row);groups.set(key,group);
  }
  const result:IngredientPurchaseSuggestion[]=[];
  for(const rows of groups.values()){
    const first=rows[0]!,entered=input.expectedIngredientExpiry&&Object.hasOwn(input.expectedIngredientExpiry,first.ingredientId)
      ?input.expectedIngredientExpiry[first.ingredientId]:undefined;
    if(entered!==undefined)assertDate(entered);
    const candidates=input.products.filter(p=>p.ingredientId===first.ingredientId&&p.unit===first.unit&&p.shelfLifeDays!==undefined);
    for(let i=0;i<rows.length;){
      const row=rows[i]!;
      let permitted=dates.filter(date=>date<=row.date&&shopping.has(weekday(date))).at(-1);
      let buyOn=permitted??row.date;
      const shelf=(date:LocalDate)=>candidates.map(product=>({id:product.id,expiresOn:addDays(date,Math.max(1,product.shelfLifeDays!)-1)}));
      let shelfDates=shelf(buyOn),longest=shelfDates.map(x=>x.expiresOn).sort(compare).at(-1);
      if(entered===undefined&&longest!==undefined&&longest<row.date){
        permitted=undefined;buyOn=row.date;shelfDates=shelf(buyOn);longest=shelfDates.map(x=>x.expiresOn).sort(compare).at(-1);
      }
      const evidence:IngredientPurchaseSuggestion['evidence']=entered!==undefined
        ?entered>=row.date?'entered-date':'insufficient-date'
        :longest===undefined?'conditional':'catalogue';
      const expiresOn=entered??longest;
      // Unknown expiry is an explicitly conditional option only. A known
      // too-short expiry never groups later dates into the same purchase.
      let end=i+1;
      if(evidence==='conditional')end=rows.length;
      else if(expiresOn!==undefined&&expiresOn>=row.date)while(end<rows.length&&rows[end]!.date<=expiresOn)end++;
      const assigned=rows.slice(i,end),neededBy=assigned.at(-1)!.date;
      result.push({ingredientId:row.ingredientId,unit:row.unit,quantity:assigned.reduce((sum,x)=>addQty(sum,x.additionalShort),0),
        buyOn,neededBy,dates:assigned.map(x=>x.date),mealIds:uniqueSorted(assigned.flatMap(x=>x.mealIds)),evidence,
        ...(expiresOn===undefined?{}:{expiresOn}),...(evidence!=='catalogue'?{}:{catalogueProductIds:shelfDates.filter(x=>x.expiresOn>=neededBy).map(x=>x.id).sort(compare)}),
        needsExtraShoppingDay:permitted===undefined});
      i=end;
    }
  }
  return result.sort((a,b)=>compare(a.buyOn,b.buyOn)||compare(a.ingredientId,b.ingredientId)||compare(a.unit,b.unit)||compare(a.neededBy,b.neededBy));
}

/** An optional suggestion only; never changes a cooking event or its demand.
 * Require the same frozen snapshot, known valid expiry, sufficient planned
 * cooking quantity, and no dependent planned batch uses. */
export function suggestCookedLeftovers(input:PlanningInput):LeftoverSuggestion[]{
  const canonical=(value:unknown)=>JSON.stringify(value,(_key,v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>compare(a,b))):v);
  const ticks=(servings:number)=>Number.isFinite(servings)&&servings>=0&&Number.isSafeInteger(Math.round(servings*1000))?Math.round(servings*1000):0;
  const available=new Map<string,number>();
  const batches=(input.cookedBatches??[]).filter(b=>b.expiresOn!==undefined&&isLocalDate(b.expiresOn)&&isLocalDate(b.cookedDate)&&b.expiresOn>=b.cookedDate&&b.cookedDate<=input.start)
    .slice().sort((a,b)=>compare(a.expiresOn!,b.expiresOn!)||compare(a.cookedDate,b.cookedDate)||compare(a.id,b.id));
  for(const batch of batches){
    const reserved=input.meals.filter(m=>m.status==='planned'&&m.cookServings===0&&m.batchId===batch.id)
      .reduce((sum,m)=>sum+ticks(m.eatServings),0);
    available.set(batch.id,Math.max(0,ticks(batch.remainingServings)-reserved));
  }
  const suggestions:LeftoverSuggestion[]=[];
  for(const meal of [...input.meals].sort((a,b)=>compare(a.date,b.date)||compare(a.id,b.id))){
    if(meal.status!=='planned'||meal.date<input.start||meal.date>input.end||!meal.recipeId
      ||meal.cookServings<=0
      ||input.meals.some(m=>m.id!==meal.id&&m.status==='planned'&&m.batchId===meal.batchId&&meal.batchId!==undefined))continue;
    const needed=ticks(meal.cookServings);if(!needed)continue;
    const match=batches.find(batch=>batch.recipeId===meal.recipeId&&batch.cookedDate<=meal.date&&batch.expiresOn!>=meal.date
      &&(available.get(batch.id)??0)>=needed&&canonical(batch.snapshot)===canonical(meal.snapshot));
    if(!match)continue;
    available.set(match.id,available.get(match.id)!-needed);
    suggestions.push({mealId:meal.id,batchId:match.id,recipeId:meal.recipeId,date:meal.date,servings:needed/1000,expiresOn:match.expiresOn!});
  }
  return suggestions;
}

/**
 * Simulate each permitted shopping window independently, revisiting its lots with candidate virtual buys.
 * Purchases are minimal step multiples attaining the maximum possible fulfilled demand in that window.
 * The useful bound is total demand prior to inclusive new-lot expiration, so we never add packs that
 * can't increase coverage. Earlier FEFO consumption may preserve longer-lived actual lots for later dates.
 */
export function planPurchases(input: PlanningInput): PlanningResult {
  const dates = dateRange(input.start,input.end);
  const shopping = validateWeekdays(input.shoppingWeekdays??ALL_WEEKDAYS);
  const products = productMap(input.products), ids=[...products.keys()].sort(compare);
  const reservations=directReservations(input.stock,input.meals);
  const openingLots=initialLots(input,products).map(lot=>({...lot,remainingQty:lot.remainingQty-(reservations.held.get(lot.id)??0)}));
  const lotsByProduct=new Map(ids.map(id=>[id,openingLots.filter(l=>l.productId===id).sort(fefo)]));
  const built=buildDemand(input), warnings=[...built.warnings];
  const demandByDay=new Map(built.demand.map(d=>[demandKey(d.date,d.productId),d]));
  const directDemand=new Map<string,Demand>();
  for(const {meal,covered} of reservations.claims){
    if(meal.date<input.start||meal.date>input.end)continue;
    const d=meal.directProduct, key=demandKey(meal.date,d.productId),prior=directDemand.get(key);
    directDemand.set(key,{date:meal.date,productId:d.productId,unit:d.unit,quantity:addQty(prior?.quantity??0,d.quantity),recipeIds:[],mealIds:[...(prior?.mealIds??[]),meal.id]});
    if(covered<d.quantity)warnings.push({code:'shortage',date:meal.date,productId:d.productId,ingredientId:d.ingredientId,mealId:meal.id,qty:d.quantity-covered});
  }
  const purchases: Purchase[]=[];
  const days: ProjectedDay[]=[];
  for(const window of windows(dates,shopping)) {
    const date=window.days[0]!;
    for(const productId of ids) {
      const product=products.get(productId)!, lots=lotsByProduct.get(productId)!;
      if(!window.canShop) continue;
      const baseline=simulate(lots,window.days,demandByDay,productId);
      if(baseline.short===0) continue;
      const step=purchaseStep(product);
      if(step===undefined) { warnings.push({code:'missing-package',date,productId,qty:baseline.short}); continue; }
      const expiresOn=product.shelfLifeDays===undefined?undefined:addDays(date,Math.max(1,product.shelfLifeDays)-1);
      const eligible=totalDemandBefore(window.days,demandByDay,productId,expiresOn);
      const max=Math.min(ceilDiv(eligible,step), Number(MAX_SAFE/BigInt(step)));
      const virtual=(count:number): Lot => ({id:`__forecast:${date}:${productId}`,productId,remainingQty:safeMultiple(count,step)!,unit:product.unit,purchasedOn:date, ...(expiresOn?{expiresOn}:{}),state:'active',virtual:true});
      const best=simulate(lots,window.days,demandByDay,productId,virtual(max));
      if(best.short<baseline.short) {
        let lo=1, hi=max;
        while(lo<hi) {const mid=lo+Math.floor((hi-lo)/2); if(simulate(lots,window.days,demandByDay,productId,virtual(mid)).short===best.short) hi=mid; else lo=mid+1;}
        const lot=virtual(lo), result=simulate(lots,window.days,demandByDay,productId,lot);
        const improved=baseline.days.filter((row,i)=>row.short>result.days[i]!.short);
        purchases.push({date,productId,unit:product.unit,...(product.purchaseMode==='packaged'?{packCount:lo}:{}),purchaseQty:lot.remainingQty,neededQty:baseline.short-result.short,neededBy:improved[0]!.date,recipeIds:uniqueSorted(improved.flatMap(x=>x.recipeIds)),...(expiresOn?{expiresOn}:{})});
        lots.push(lot); lots.sort(fefo);

      }
      if(expiresOn && best.short>0) {
        for(const row of best.days) if(row.short>0 && row.date>expiresOn) warnings.push({code:'expiry-shortage',date:row.date,productId,qty:row.short,suggestedShoppingDate:row.date});
      }
    }
    // Commit projected consumption one day at a time; the actual input stock remains unchanged.
    for(const date of window.days) {
      const remaining=makeRecord(), expired=makeRecord();
      const coverage: Coverage[]=[];
      for(const productId of ids) {
        const lots=lotsByProduct.get(productId)!;
        const need=demandByDay.get(demandKey(date,productId));
        if(need) {
          const unknownBefore=new Map(lots.filter(l=>l.virtual && !l.expiresOn && l.purchasedOn<date).map(l=>[l.id,l.remainingQty]));
          const short=consume(lots,need.quantity,date);
          for(const lot of lots) if(unknownBefore.has(lot.id) && unknownBefore.get(lot.id)!>lot.remainingQty && !warnings.some(w=>w.code==='unknown-shelf-life'&&w.productId===productId&&w.date===lot.purchasedOn)) warnings.push({code:'unknown-shelf-life',date:lot.purchasedOn,productId});
          coverage.push({productId,date,needed:need.quantity,covered:need.quantity-short,short,recipeIds:need.recipeIds});
          if(short>0) {
            if(!window.canShop) warnings.push({code:'buy-earlier',date,productId,qty:short,suggestedShoppingDate:date});
            else if(!warnings.some(w=>w.code==='expiry-shortage' && w.productId===productId && w.date===date)) warnings.push({code:'shortage',date,productId,qty:short,suggestedShoppingDate:date});
          }
        }
        // Direct consumption only uses its reserved actual lot; never a
        // virtual purchase or a different lot of the same product.
        const direct=directDemand.get(demandKey(date,productId));
        if(direct){
          const covered=reservations.claims.filter(c=>c.meal.date===date&&c.meal.directProduct.productId===productId).reduce((sum,c)=>addQty(sum,c.covered),0);
          const prior=coverage.find(c=>c.productId===productId);
          if(prior){prior.needed=addQty(prior.needed,direct.quantity);prior.covered=addQty(prior.covered,covered);prior.short=addQty(prior.short,direct.quantity-covered);}
          else coverage.push({productId,date,needed:direct.quantity,covered,short:direct.quantity-covered,recipeIds:[]});
        }
        let usable=0, expiredQty=0;
        for(const lot of lots) {
          if(lot.expiresOn!==undefined && lot.expiresOn<date) {
            expiredQty=addQty(expiredQty,lot.remainingQty);
            if(lot.remainingQty>0 && (date===input.start || addDays(lot.expiresOn,1)===date)) warnings.push({code:'expired-stock',date,productId,qty:lot.remainingQty});
          } else if(lot.purchasedOn<=date) usable=addQty(usable,lot.remainingQty);
        }
        for(const claim of reservations.claims){
          const d=claim.meal.directProduct;
          if(d.productId!==productId||claim.covered===0)continue;
          // Past outstanding events still hold physical stock; in-range events
          // leave the projection after their scheduled date.
          if(claim.meal.date>=input.start&&claim.meal.date<=date)continue;
          const lot=input.stock.find(l=>l.id===d.lotId)!;
          if(lot.expiresOn&&lot.expiresOn<date){
            expiredQty=addQty(expiredQty,claim.covered);
            if(date===input.start||addDays(lot.expiresOn,1)===date)warnings.push({code:'expired-stock',date,productId,qty:claim.covered});
          }
          else usable=addQty(usable,claim.covered);
        }
        remaining[productId]=usable; expired[productId]=expiredQty;
      }
      days.push({date,remaining,expired,coverage});
    }
  }
  const gross=new Map(demandByDay);
  for(const [key,direct] of directDemand){
    const prior=gross.get(key);
    gross.set(key,prior?{...prior,quantity:addQty(prior.quantity,direct.quantity),mealIds:uniqueSorted([...prior.mealIds,...direct.mealIds])}:direct);
  }
  const ingredientNetDemand=coverIngredientNeeds(built.ingredientDemand,[...lotsByProduct.values()].flat(),products,days,warnings);
  const ingredientPurchaseSuggestions=groupIngredientPurchases(ingredientNetDemand,input,dates,shopping);
  return {demand:[...gross.values()].sort((a,b)=>compare(a.date,b.date)||compare(a.productId,b.productId)),ingredientDemand:built.ingredientDemand,ingredientNetDemand,ingredientPurchaseSuggestions,leftoverSuggestions:suggestCookedLeftovers(input),purchases,days,warnings:warnings.filter(w=>w.code!=='expired-stock'||w.qty!==0).sort((a,b)=>compare(a.date,b.date)||compare(a.productId??'',b.productId??'')||compare(a.code,b.code)||compare(a.mealId??'',b.mealId??''))};
}

/** Actual stock use case can apply these changes inside a single IndexedDB transaction. */
export interface StockRequirement {productId:string; unit:BaseUnit; quantity:Milli}
export interface StockChange {lotId:string; productId:string; unit:BaseUnit; beforeQty:Milli; afterQty:Milli; consumedQty:Milli}
export interface StockShortage {productId:string; unit:BaseUnit; required:Milli; available:Milli; short:Milli}
export type StockAllocation =
  | {ok:true; lines:readonly StockChange[]; stock:readonly ForecastStockLot[]}
  | {ok:false; shortages:readonly StockShortage[]};

/**
 * Pure, all-or-nothing actual stock allocation. Does not create purchases or write operations.
 * The caller must reload actual lots and apply successful lines + a unique operation idempotency key
 * in the same transaction, rather than persisting the returned projection from stale UI state.
 */
export function allocateActualStock(input:{date:LocalDate;products:readonly ForecastProduct[];stock:readonly ForecastStockLot[];requirements:readonly StockRequirement[]}): StockAllocation {
  assertDate(input.date);
  const products=productMap(input.products);
  const lots=initialLots({start:input.date,end:input.date,products:input.products,stock:input.stock,meals:[]},products).sort(fefo);
  const grouped=new Map<string,Milli>();
  for(const entry of input.requirements) {
    if(products.get(entry.productId)?.unit!==entry.unit || !validQty(entry.quantity)) throw new RangeError(`Invalid stock requirement: ${entry.productId}`);
    grouped.set(entry.productId,addQty(grouped.get(entry.productId)??0,entry.quantity));
  }
  const shortages: StockShortage[]=[];
  const lines: StockChange[]=[];
  for(const id of [...grouped.keys()].sort(compare)) {
    const required=grouped.get(id)!;
    const productLots=lots.filter(l=>l.productId===id);
    const before=new Map(productLots.map(l=>[l.id,l.remainingQty]));
    const short=consume(productLots,required,input.date);
    if(short>0) shortages.push({productId:id,unit:products.get(id)!.unit,required,available:required-short,short});
    for(const lot of productLots) {
      const beforeQty=before.get(lot.id)!;
      if(beforeQty!==lot.remainingQty) lines.push({lotId:lot.id,productId:id,unit:lot.unit,beforeQty,afterQty:lot.remainingQty,consumedQty:beforeQty-lot.remainingQty});
    }
  }
  if(shortages.length>0) return {ok:false,shortages};
  const updated=new Map(lines.map(l=>[l.lotId,l.afterQty]));
  return {ok:true,lines,stock:input.stock.map(l=>({...l,remainingQty:updated.get(l.id)??l.remainingQty}))};
}
