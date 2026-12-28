import type { Ingredient, Product } from '../catalogue/types'
import { normalizeGTIN } from '../catalogue/validation'
import { decimalInteger } from './numbers'
import { receiptFingerprint } from './parser'
import type { ReceiptAlias, ReceiptItem } from './types'

interface Merchant { merchant: string | null; inn: string | null }
interface Match {
  productId: string | null
  candidates: string[]
  method: 'gtin' | 'alias' | 'name' | 'suggestions' | null
}

export function normalizeReceiptName(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function receiptMerchantKey({ merchant, inn }: Merchant): string | null {
  if (inn && /^(?:\d{10}|\d{12})$/u.test(inn)) return 'inn:' + inn
  const name = merchant && normalizeReceiptName(merchant)
  return name ? 'merchant:' + name : null
}

function productPackage(product: Product): string {
  return product.packageQty === undefined ? 'loose:' + product.packageUnit : 'package:' + product.packageUnit + ':' + product.packageQty
}

function nameAndPackage(text: string): { name: string; packageKey: string | null } {
  // A single clearly marked weight or volume within the printed name can identify
  // a package. Fiscal quantity and price columns cannot supply the facade.
  const pattern = /(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s*(кг|мл|г|л|kg|ml|g|l)(?![\p{L}\p{N}])/giu
  const matches = [...text.matchAll(pattern)]
  if (matches.length !== 1 || /\d\s*[xх×*]\s*\d/iu.test(text)) return {name:normalizeReceiptName(text), packageKey:null}
  const [whole, rawAmount, rawUnit] = matches[0]!
  const units = {
    г: ['g', 3], g: ['g', 3], кг: ['g', 6], kg: ['g', 6],
    мл: ['ml', 3], ml: ['ml', 3], л: ['ml', 6], l: ['ml', 6],
  } as const
  const [unit, digits] = units[rawUnit!.toLowerCase() as keyof typeof units]
  const amount = decimalInteger(rawAmount!, digits)
  if (!amount) return {name:normalizeReceiptName(text), packageKey:null}
  return {name:normalizeReceiptName(text.replace(whole!, ' ')), packageKey:'package:' + unit + ':' + amount}
}

type LineSignature = Pick<ReceiptItem, 'rawName' | 'gtin14'> &
  Partial<Pick<ReceiptItem, 'quantity' | 'unit' | 'priceMinor' | 'lineTotalMinor'>>

export function receiptLineSignature(item: LineSignature): string {
  const gtin = validGTIN(item.gtin14)
  const {name, packageKey} = nameAndPackage(item.rawName)
  const identity = gtin ? 'gtin:' + gtin : 'name:' + (name.length > 640 ? receiptFingerprint(name) : name) + (packageKey ? ':' + packageKey : '')
  return JSON.stringify([identity, item.quantity ?? null, item.unit ?? null, item.priceMinor ?? null, item.lineTotalMinor ?? null])
}

export function createReceiptAlias(item: ReceiptItem, merchant: Merchant, product: Product): ReceiptAlias | null {
  const merchantKey = receiptMerchantKey(merchant)
  const {name: nameKey, packageKey} = nameAndPackage(item.rawName)
  return merchantKey && nameKey
    ? {merchantKey, nameKey, packageKey:packageKey ?? productPackage(product), productId:product.id}
    : null
}

function validGTIN(raw: string | null): string | null {
  if (!raw) return null
  try { return normalizeGTIN(raw) } catch { return null }
}

function tokens(value: string): string[] {
  return [...new Set(value.split(' ').filter(word => word.length >= 3))]
}

export function matchReceiptItem(
  item: ReceiptItem, merchant: Merchant, products: readonly Product[], aliases: readonly ReceiptAlias[],
  ingredients: readonly Pick<Ingredient, 'id' | 'name' | 'category'>[] = [],
): Match {
  const gtin = validGTIN(item.gtin14)
  const identified = gtin ? products.filter(product => product.gtin14 === gtin).map(product => product.id) : []
  if (identified.length) return {productId:identified.length === 1 ? identified[0]! : null, candidates:identified, method:'gtin'}
  const {name, packageKey} = nameAndPackage(item.rawName)
  const merchantKey = receiptMerchantKey(merchant)
  const currentProducts = new Map(products.map(product => [product.id,product]))
  const matchedAliases = [...new Set(aliases.filter(alias => alias.merchantKey === merchantKey && alias.nameKey === name &&
    (!packageKey || packageKey === alias.packageKey) && currentProducts.has(alias.productId)&&productPackage(currentProducts.get(alias.productId)!)===alias.packageKey).map(alias => alias.productId))]
  if (matchedAliases.length) return {productId:!gtin && matchedAliases.length === 1 ? matchedAliases[0]! : null, candidates:matchedAliases, method:'alias'}

  const productNames = products.map(product => ({
    product,
    keys: [product.name, product.brand ? product.brand + ' ' + product.name : product.name].map(value => nameAndPackage(value).name),
    packageKey: productPackage(product),
  }))
  const exact = name ? productNames.filter(entry => entry.keys.includes(name) && (!packageKey || packageKey === entry.packageKey)).map(entry => entry.product.id) : []
  if (exact.length) return {productId:!gtin && exact.length === 1 ? exact[0]! : null, candidates:exact, method:'name'}

  const context = new Map(ingredients.map(ingredient => [ingredient.id, ingredient]))
  const nameTokens = tokens(name)
  const ranked = productNames.flatMap(entry => {
    const {product} = entry
    const brand = normalizeReceiptName(product.brand ?? '')
    const ingredient = context.get(product.ingredientId)
    const searchable = new Set(tokens(normalizeReceiptName([entry.keys[0], brand, ingredient?.name, ingredient?.category].filter(Boolean).join(' '))))
    const overlap = nameTokens.filter(word => searchable.has(word)).length
    if (!overlap) return []
    const score = overlap * 2 + Number(Boolean(brand && (' ' + name + ' ').includes(' ' + brand + ' '))) +
      Number(Boolean(packageKey && entry.packageKey === packageKey))
    return [{id:product.id, score}]
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 6)
  return {productId:null, candidates:ranked.map(entry => entry.id), method:ranked.length ? 'suggestions' : null}
}
