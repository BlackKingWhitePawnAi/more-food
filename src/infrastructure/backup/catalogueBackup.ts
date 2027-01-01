import type { Ingredient, IngredientDraft, Nutrition, Photo, Product, ProductDraft, Provenance, BaseUnit } from '../../domain/catalogue/types'
import { normalizeGTIN, normalizeSearch, validateIngredient, validateProduct, validateFieldSources, validatePhotoProvenance } from '../../domain/catalogue/validation'
import type Dexie from 'dexie'
import type { Table } from 'dexie'
import {
  BackupError, MAX_BACKUP_BYTES, type BackupCodec, asObject, exactKeys, stringField, finiteNumber,
  rowsField, optionalString, optionalNumber, requireUnique, isoTimestamp,
  blobToBase64, base64ToBlob, serializeBackup, deserializeBackup,
} from './format'

interface CatalogueMeta { key: string; value: string }
/** Explicit v1 shape, not the current expanding application database class. */
export interface CatalogueBackupDatabase extends Dexie {
  ingredients: Table<Ingredient, string>
  products: Table<Product, string>
  photos: Table<Photo, string>
  catalogueMeta: Table<CatalogueMeta, string>
}
export interface CatalogueBackupData {
  ingredients: Ingredient[]
  products: Product[]
  photos: Photo[]
  catalogueMeta: CatalogueMeta[]
}

const TABLES = ['ingredients', 'products', 'photos', 'catalogueMeta'] as const
const provenanceFields = ['source', 'sourceId', 'sourceUrl', 'retrievedAt', 'license']
const PHOTO_LIMIT = 10 * 1024 * 1024
const ALLOWED_PHOTOS = ['image/jpeg', 'image/png', 'image/webp']

function baseUnit(value: unknown, path: string): BaseUnit {
  if (value !== 'g' && value !== 'ml' && value !== 'pcs') throw new BackupError(path + ': неизвестная единица.',{kind:'unit',path})
  return value
}

function provenance(row: Record<string, unknown>, path: string): Provenance {
  const source = row.source
  if (source !== 'seed' && source !== 'manual' && source !== 'label' && source !== 'off') {
    throw new BackupError(path + '.source: неизвестный источник.',{kind:'unknownSource',path:path+'.source'})
  }
  const out: Provenance = {
    source,
    ...optionalString(row, 'sourceId', path),
    ...optionalString(row, 'sourceUrl', path),
    ...optionalString(row, 'retrievedAt', path),
    ...optionalString(row, 'license', path),
  }
  if (source === 'off' && !(out.sourceId && out.sourceUrl && out.retrievedAt && out.license)) {
    throw new BackupError(path + ': отсутствует происхождение записи Open Food Facts.',{kind:'offOriginMissing',path})
  }
  return out
}

export function decodeNutrition(value: unknown, path: string): Nutrition {
  const row = asObject(value, path)
  exactKeys(row, ['basis', 'kcal', 'proteinG', 'fatG', 'carbsG'], path)
  const basis = row.basis
  if (basis !== 'per100g' && basis !== 'per100ml') throw new BackupError(path + ': неизвестная база КБЖУ.',{kind:'nutritionBasis',path})
  const read = (key: string) => {
    if (row[key] === null) return null
    const n = finiteNumber(row[key], path + '.' + key)
    if (n < 0) throw new BackupError(path + '.' + key + ': отрицательное значение.',{kind:'negativeValue',path:path+'.'+key})
    return n
  }
  return { basis, kcal: read('kcal'), proteinG: read('proteinG'), fatG: read('fatG'), carbsG: read('carbsG') }
}

function sameAliases(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

function ingredientRow(input: unknown, index: number): Ingredient {
  const path = 'ingredients[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'name', 'nameNormalized', 'aliases', 'category', 'baseUnit', 'densityGPerMl',
    'pieceWeightG', 'defaultNutrition', 'preferredProductId', ...provenanceFields], path)
  const aliases = rowsField(row.aliases, path + '.aliases').map((x, i) => stringField(x, path + '.aliases[' + i + ']'))
  const name = stringField(row.name, path + '.name', true)
  const normalized = stringField(row.nameNormalized, path + '.nameNormalized', true)
  const draft: IngredientDraft = {
    id: stringField(row.id, path + '.id', true), name, aliases,
    baseUnit: baseUnit(row.baseUnit, path + '.baseUnit'),
    ...optionalString(row, 'category', path),
    ...optionalNumber(row, 'densityGPerMl', path), ...optionalNumber(row, 'pieceWeightG', path),
    ...(row.defaultNutrition === undefined ? {} : { defaultNutrition: decodeNutrition(row.defaultNutrition, path + '.defaultNutrition') }),
    ...provenance(row, path),
  }
  const validated = validateIngredient(draft)
  if (validated.name !== name || normalized !== normalizeSearch(name) || !sameAliases(aliases, validated.aliases)) {
    throw new BackupError(path + ': некорректная нормализация имени или алиасов.',{kind:'nameNormalization',path})
  }
  return { ...validated, ...(row.preferredProductId === undefined ? {} : {
    preferredProductId: stringField(row.preferredProductId, path + '.preferredProductId', true),
  }) }
}

function fieldSources(value: unknown, path: string) {
  try { return validateFieldSources(value) }
  catch (error) {
    throw new BackupError(path + ': ' + (error instanceof Error ? error.message : 'некорректные источники полей.'),{kind:'fieldSourcesInvalid',path:path})
  }
}

function productRow(input: unknown, index: number, ingredients: Map<string, Ingredient>): Product {
  const path = 'products[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'ingredientId', 'name', 'brand', 'gtin14', 'packageQty', 'packageUnit', 'purchaseMode',
    'purchaseStep', 'nutrition', 'composition', 'photoId', 'shelfLifeDays', 'updatedAt', 'fieldSources', ...provenanceFields], path)
  const id = stringField(row.ingredientId, path + '.ingredientId', true)
  const ingredient = ingredients.get(id)
  if (!ingredient) throw new BackupError(path + ': ингредиент не найден.',{kind:'ingredientMissing',path})
  const purchaseMode = row.purchaseMode
  if (purchaseMode !== 'packaged' && purchaseMode !== 'loose') throw new BackupError(path + ': неизвестный режим покупки.',{kind:'purchaseMode',path})
  const gtin = row.gtin14 === undefined ? undefined : stringField(row.gtin14, path + '.gtin14', true)
  if (gtin !== undefined && normalizeGTIN(gtin) !== gtin) throw new BackupError(path + ': GTIN должен быть нормализован до 14 цифр.',{kind:'gtinNormalization',path})
  const name = stringField(row.name, path + '.name', true)
  const updatedAt = isoTimestamp(row.updatedAt, path + '.updatedAt')
  const origins = fieldSources(row.fieldSources, path + '.fieldSources')
  const draft: ProductDraft = {
    id: stringField(row.id, path + '.id', true), ingredientId: id, name, purchaseMode,
    packageUnit: baseUnit(row.packageUnit, path + '.packageUnit'),
    ...(gtin === undefined ? {} : { gtin }),
    ...(origins === undefined ? {} : { fieldSources: origins }),
    ...optionalString(row, 'brand', path), ...optionalString(row, 'composition', path),
    ...(row.photoId === undefined ? {} : { photoId: stringField(row.photoId, path + '.photoId', true) }),
    ...optionalNumber(row, 'packageQty', path), ...optionalNumber(row, 'purchaseStep', path),
    ...optionalNumber(row, 'shelfLifeDays', path),
    ...(row.nutrition === undefined ? {} : { nutrition: decodeNutrition(row.nutrition, path + '.nutrition') }),
    ...provenance(row, path),
  }
  const product = validateProduct(draft, ingredient, updatedAt)
  if (product.name !== name || product.gtin14 !== gtin) throw new BackupError(path + ': неверная нормализация данных.',{kind:'dataNormalization',path})
  return product
}

function photoRow(input: unknown, index: number): Photo {
  const path = 'photos[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'mimeType', 'dataBase64', 'attribution', 'productSourceUrl', ...provenanceFields], path)
  const mimeType = stringField(row.mimeType, path + '.mimeType', true)
  if (!ALLOWED_PHOTOS.includes(mimeType)) throw new BackupError(path + ': неподдерживаемый тип фото.',{kind:'photoType',path})
  const photo: Photo = {
    id: stringField(row.id, path + '.id', true), mimeType,
    blob: base64ToBlob(row.dataBase64, mimeType, PHOTO_LIMIT, path + '.dataBase64'),
    ...optionalString(row, 'attribution', path), ...optionalString(row, 'productSourceUrl', path),
    ...provenance(row, path),
  }
  validatePhotoProvenance(photo)
  return photo
}

function metaRow(input: unknown, index: number): CatalogueMeta {
  const path = 'catalogueMeta[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['key', 'value'], path)
  return { key: stringField(row.key, path + '.key', true), value: stringField(row.value, path + '.value') }
}

function decodeTables(input: unknown): CatalogueBackupData {
  const row = asObject(input, 'tables')
  exactKeys(row, TABLES, 'tables')
  const ingredients = rowsField(row.ingredients, 'ingredients').map(ingredientRow)
  requireUnique(ingredients, x => x.id, 'ingredients')
  const ingredientIndex = new Map(ingredients.map(x => [x.id, x]))
  const products = rowsField(row.products, 'products').map((x, i) => productRow(x, i, ingredientIndex))
  requireUnique(products, x => x.id, 'products')
  requireUnique(products, x => x.gtin14, 'products.gtin14')
  const photos = rowsField(row.photos, 'photos').map(photoRow)
  requireUnique(photos, x => x.id, 'photos')
  const catalogueMeta = rowsField(row.catalogueMeta, 'catalogueMeta').map(metaRow)
  requireUnique(catalogueMeta, x => x.key, 'catalogueMeta')
  const productIndex = new Map(products.map(x => [x.id, x]))
  const photoIds = new Set(photos.map(x => x.id))
  for (const ingredient of ingredients) {
    if (ingredient.preferredProductId && productIndex.get(ingredient.preferredProductId)?.ingredientId !== ingredient.id) {
      throw new BackupError('Ингредиент ' + ingredient.id + ': неверная ссылка на предпочитаемый товар.',{kind:'preferredProductRef',path:ingredient.id})
    }
  }
  for (const product of products) {
    if (product.photoId && !photoIds.has(product.photoId)) {
      throw new BackupError('Товар ' + product.id + ': фото не найдено.',{kind:'photoMissing',path:product.id})
    }
  }
  return { ingredients, products, photos, catalogueMeta }
}

/** Current database version only. Future releases add an explicit full-database codec and migration. */
export const catalogueBackupCodec: BackupCodec<CatalogueBackupData> = {
  version: 1,
  async encode(data) {
    // Validate nested origins before JSON.stringify can invoke a malformed
    // accessor or discard a symbol key. Do not manufacture origins for legacy rows.
    for (const [index, product] of data.products.entries()) fieldSources(product.fieldSources, 'products[' + index + '].fieldSources')
    const photos = []
    let encodedBytes = 0
    for (const photo of data.photos) {
      try { validatePhotoProvenance(photo) }
      catch (error) { if(error instanceof BackupError)throw error;throw new BackupError(error instanceof Error ? error.message : 'Некорректный источник фото.',{kind:'photoOriginInvalid'}) }
      const { blob, ...fields } = photo
      if (!(blob instanceof Blob) || blob.type !== fields.mimeType || blob.size <= 0 || blob.size > PHOTO_LIMIT) {
        throw new BackupError('Недопустимый размер или тип фото ' + fields.id + '.',{kind:'photoSizeType',path:fields.id})
      }
      encodedBytes += 4 * Math.ceil(blob.size / 3)
      if (encodedBytes > MAX_BACKUP_BYTES) throw new BackupError('Резервная копия превышает 100 МБ.',{kind:'tooLarge'})
      photos.push({ ...fields, dataBase64: await blobToBase64(blob) })
    }
    // The format layer validates original optional fields without relying on JSON coercion.
    return { ...data, photos }
  },
  decode(tables) {
    try { return decodeTables(tables) }
    catch (error) {
      if (error instanceof BackupError) throw error
      if(error instanceof BackupError)throw error;throw new BackupError(error instanceof Error ? error.message : 'Некорректные данные резервной копии.',{kind:'catalogueDataInvalid'})
    }
  },
}

function assertDatabaseSchema(db: CatalogueBackupDatabase): void {
  const names = db.tables.map(table => table.name).sort()
  if (names.join('|') !== [...TABLES].sort().join('|')) {
    throw new BackupError('Структура базы изменилась: нужна обновлённая версия резервного копирования.',{kind:'schemaChanged'})
  }
}

/** Snapshot all v1 tables in one readonly transaction, then encode photos outside IDB transaction. */
export async function exportCatalogueBackup(db: CatalogueBackupDatabase, exportedAt?: string): Promise<string> {
  assertDatabaseSchema(db)
  const data = await db.transaction('r', [db.ingredients, db.products, db.photos, db.catalogueMeta], async () => {
    const [ingredients, products, photos, catalogueMeta] = await Promise.all([
      db.ingredients.toArray(), db.products.toArray(), db.photos.toArray(), db.catalogueMeta.toArray(),
    ])
    return { ingredients, products, photos, catalogueMeta }
  })
  return serializeBackup(catalogueBackupCodec, data, exportedAt)
}

/** Caller must obtain explicit confirmation of replace-all before this operation. No merge mode. */
export async function restoreCatalogueBackup(db: CatalogueBackupDatabase, text: string): Promise<void> {
  assertDatabaseSchema(db)
  const data = deserializeBackup(catalogueBackupCodec, text)
  // Do not catch inside this transaction: any failed clear/add must abort and roll back all four tables.
  await db.transaction('rw', [db.ingredients, db.products, db.photos, db.catalogueMeta], async () => {
    await db.products.clear()
    await db.ingredients.clear()
    await db.photos.clear()
    await db.catalogueMeta.clear()
    await db.ingredients.bulkAdd(data.ingredients)
    await db.photos.bulkAdd(data.photos)
    await db.products.bulkAdd(data.products)
    await db.catalogueMeta.bulkAdd(data.catalogueMeta)
  })
}
