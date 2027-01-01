import {parseLocalePreference,type LocalePreference} from '../../i18n/locale'
/** Versioned, dependency-free JSON boundary. Add explicit migrations when a schema evolves. */
export const BACKUP_FORMAT = 'more-food.backup'
export const MAX_BACKUP_BYTES = 100 * 1024 * 1024

export type BackupFailureDetails =
 | {kind:"object"|"string"|"nonemptyString"|"finite"|"array"|"iso"|"invalidBase64OrLarge"|"invalidBase64"|"invalidPhoto"|"calendarDate"|"quantityMilli"|"servings"|"unit"|"groupInvalid"|"groupMissing"|"undoInvalid"|"unknownSource"|"offOriginMissing"|"nutritionBasis"|"negativeValue"|"nameNormalization"|"ingredientMissing"|"purchaseMode"|"gtinNormalization"|"dataNormalization"|"photoType"|"preferredProductRef"|"photoMissing"|"photoSizeType"|"quantity"|"positiveNumber"|"wholePackage"|"cookedWeight"|"recipeCategory"|"titleSpaces"|"recipeOrigin"|"recipeMissing"|"productIngredient"|"inputUnit"|"baseUnit"|"savedPackagingRef"|"savedAmount"|"itemOrder"|"recipeItemOrder"|"bool"|"invalidNumber"|"integer"|"shareMovement"|"batchJournalMismatch"|"batchLinkOrServings"|"catalogLink"|"confirmedDebitMissing"|"consumptionBatchDateInvalid"|"consumptionBatchLink"|"consumptionTimeInvalid"|"cookDebitInvalid"|"cookDebitMarkedConsumption"|"cookedBatchInvalid"|"cookedBatchLinkInvalid"|"cookedDiscardInvalid"|"cookingLinkBroken"|"correctionNotConsumption"|"debitCalculationInvalid"|"debitRecipeMismatch"|"directConsumptionInvalid"|"directSnapshotMismatch"|"emptySnapshot"|"expiryConfirmationInvalid"|"fieldSourcesInvalid"|"homeStockInvalid"|"horizonTooLong"|"ingredientBatchUnavailable"|"ingredientEvidenceInvalid"|"itemCatalogLink"|"mealStatusDateMismatch"|"mealStatusUnknown"|"movementInitialBalance"|"movementOrderInvalid"|"nutritionCorrectionInvalid"|"nutritionGoalsInvalid"|"nutritionInvalid"|"operationEmpty"|"operationUnknown"|"outsideStockDebit"|"productNotCookedBatch"|"purchaseReversalConflict"|"quickConsumptionInvalid"|"receiptAliasMismatch"|"receiptFiscalInvalid"|"receiptImportInvalid"|"receiptSourceUnknown"|"receiptTextLength"|"receivedBatchLinkBroken"|"receivedBatchNotCooking"|"recipeEvidenceValidation"|"recurrenceIdInvalid"|"recurrenceInvalid"|"retentionReasonUnknown"|"reversalInvalid"|"scanEntryInvalid"|"scanSnapshotInvalid"|"seriesCookingOnly"|"seriesDependencyProofMissing"|"seriesEventMissing"|"seriesRetainedEventMissing"|"seriesSnapshotBroken"|"settingsTypeUnknown"|"snapshotRecipeOrigin"|"stockBalanceOrDate"|"stockDebitMismatch"|"stockJournalMismatch"|"stockMovementLink"|"stockReceiptAdjustmentInvalid"|"weekdayInvalid";path:string}
 | {kind:"unknownField"|"duplicateKey";path:string;value:string}
 | {kind:"localePreference"|"tooLarge"|"invalidJson"|"notBackup"|"unsupportedVersion"|"unknown"|"schemaChanged"|"notificationSettingsId"|"notificationTypeData"|"notificationCalories"|"notificationQuantity"|"notificationItem"|"notificationEmpty"|"notificationTypeDate"|"notificationKey"|"notificationReadDate"|"notificationStatus"|"notificationText"|"shareQuantity"|"shareKind"|"shareUnit"|"shareProductQuantity"|"sharePortions"|"shareReference"|"shareReferenceIncomplete"|"shareSnapshot"|"shareId"|"shareStatusUnknown"|"shareCompatibility"|"notificationBackupScheduleInvalid"|"notificationTimeFormat"|"notificationSettingsInvalid"|"notificationTimeOrder"|"shareStatusInvalid"|"shareDirection"|"shareResult"|"shareRecipeRepeated"|"shareJournal"|"shareLocalLink"|"shareLotRef"|"shareStockIn"|"shareStockOut"|"shareBatches"|"shareBatchMissing"|"shareOriginalSnapshot"|"shareOriginalRefs"|"shareTooManyPortions"|"shareReceivedBatch"|"shareHistoricalSnapshot"|"shareRecordMissing"|"catalogueDataInvalid"|"compositionInvalid"|"consumptionReversalMissing"|"databaseSchemaChanged"|"discardHistoryConflict"|"dishOriginInvalid"|"expiredBatchDateInvalid"|"fullBackupRequired"|"groupConsumptionInvalid"|"importIngredientMissing"|"importInvalid"|"importProductMismatch"|"mapDataInvalid"|"menuRowInvalid"|"photoOriginInvalid"|"qrEvidenceRequiresV16"|"receiptFiscalConflict"|"receiptJournalMissing"|"receiptPurchaseInvalid"|"receivedBatchNotRestaurant"|"recipeEvidenceRequiresV16"|"reservedSeriesId"|"restaurantEventInvalid"|"restaurantNotHomeShare"|"restaurantSeriesIncomplete"|"restaurantSeriesInvalid"|"restaurantSnapshotMismatch"|"restaurantSnapshotPurchases"|"snapshotIngredientMissing"|"snapshotLinkInvalid"|"snapshotNutritionMismatch"|"venueInvalid"|"venueMissing"|"voidInvalid"}
export class BackupError extends Error {
  constructor(message: string,public readonly details?:BackupFailureDetails) {
    super(message)
    this.name = 'BackupError'
  }
}

export interface BackupCodec<T> {
  readonly version: number
  encode(data: T): Promise<unknown>
  decode(tables: unknown): T
}

export function asObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BackupError(path + ': ожидается объект.',{kind:'object',path})
  }
  return value as Record<string, unknown>
}

export function exactKeys(row: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(row)) {
    if (!allowed.includes(key)) throw new BackupError(path + ': неизвестное поле ' + key + '.',{kind:'unknownField',path,value:key})
  }
}

export function stringField(value: unknown, path: string, nonempty = false): string {
  if (typeof value !== 'string' || (nonempty && !value.trim())) {
    throw new BackupError(path + ': ожидается ' + (nonempty ? 'непустая строка.' : 'строка.'),{kind:nonempty?'nonemptyString':'string',path})
  }
  return value
}

export function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new BackupError(path + ': ожидается конечное число.',{kind:'finite',path})
  return value
}

export function rowsField(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new BackupError(path + ': ожидается массив.',{kind:'array',path})
  return value
}

export function optionalString(row: Record<string, unknown>, name: string, path: string): Record<string, string> {
  return row[name] === undefined ? {} : { [name]: stringField(row[name], path + '.' + name) }
}

export function optionalNumber(row: Record<string, unknown>, name: string, path: string): Record<string, number> {
  return row[name] === undefined ? {} : { [name]: finiteNumber(row[name], path + '.' + name) }
}

export function requireUnique<T>(rows: readonly T[], keyOf: (row: T) => string | undefined, path: string): void {
  const seen = new Set<string>()
  for (const row of rows) {
    const key = keyOf(row)
    if (key === undefined) continue
    if (seen.has(key)) throw new BackupError(path + ': повторяющийся ключ ' + key + '.',{kind:'duplicateKey',path,value:key})
    seen.add(key)
  }
}

export function isoTimestamp(value: unknown, path: string): string {
  const timestamp = stringField(value, path, true)
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== timestamp) {
    throw new BackupError(path + ': требуется каноническая дата ISO 8601.',{kind:'iso',path})
  }
  return timestamp
}

export async function serializeBackup<T>(codec: BackupCodec<T>, data: T, exportedAt = new Date().toISOString(),localePreference?:LocalePreference): Promise<string> {
  isoTimestamp(exportedAt, 'exportedAt')
  const preference=localePreference===undefined?undefined:parseLocalePreference(localePreference)
  if((codec.version===17||codec.version===18)!==Boolean(preference)||localePreference!==undefined&&!preference)throw new BackupError('Некорректная настройка языка в резервной копии.',{kind:'localePreference'})
  const tables = await codec.encode(data)
  const text = JSON.stringify(
    { format: BACKUP_FORMAT, schemaVersion: codec.version, exportedAt, tables,...(preference?{localePreference:preference}:{}) },
    (_key: string, value: unknown) => {
      // Deterministic objects make exports reproducible independent of IDB insertion/property order.
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    },
  )
  if (new Blob([text]).size > MAX_BACKUP_BYTES) throw new BackupError('Резервная копия превышает 100 МБ.',{kind:'tooLarge'})
  // Validate original values (including non-finite numbers) before offering the JSON.
  codec.decode(tables)
  return text
}

export interface BackupEnvelope {
  schemaVersion: number
  exportedAt: string
  tables: unknown
  localePreference?:LocalePreference
}

export function readBackupEnvelope(text: string): BackupEnvelope {
  if (text.length > MAX_BACKUP_BYTES || new Blob([text]).size > MAX_BACKUP_BYTES) {
    throw new BackupError('Резервная копия превышает 100 МБ.',{kind:'tooLarge'})
  }
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new BackupError('Файл не является корректным JSON.',{kind:'invalidJson'}) }
  const envelope = asObject(raw, 'backup')
  exactKeys(envelope, ['format', 'schemaVersion', 'exportedAt', 'tables',...((envelope.schemaVersion===17||envelope.schemaVersion===18)?['localePreference']:[])], 'backup')
  if (envelope.format !== BACKUP_FORMAT) throw new BackupError('Это не резервная копия More Food.',{kind:'notBackup'})
  const schemaVersion = envelope.schemaVersion
  if (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    throw new BackupError('Версия резервной копии не поддерживается.',{kind:'unsupportedVersion'})
  }
  const localePreference=(schemaVersion===17||schemaVersion===18)?parseLocalePreference(envelope.localePreference):undefined
  if((schemaVersion===17||schemaVersion===18)&&!localePreference)throw new BackupError('Некорректная настройка языка в резервной копии.',{kind:'localePreference'})
  return { schemaVersion, exportedAt: isoTimestamp(envelope.exportedAt, 'exportedAt'), tables: envelope.tables,...(localePreference?{localePreference}:{}) }
}

export function deserializeBackup<T>(codec: BackupCodec<T>, text: string): T {
  const envelope = readBackupEnvelope(text)
  if (envelope.schemaVersion !== codec.version) throw new BackupError('Версия резервной копии не поддерживается.',{kind:'unsupportedVersion'})
  return codec.decode(envelope.tables)
}

/** The file limits are checked before reading, even for an invalid binary file. */
export async function readBackupFile<T>(codec: BackupCodec<T>, file: Blob): Promise<T> {
  if (file.size > MAX_BACKUP_BYTES) throw new BackupError('Резервная копия превышает 100 МБ.',{kind:'tooLarge'})
  return deserializeBackup(codec, await file.text())
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  // Limit spread size rather than relying on a platform-specific argument limit.
  for (let offset = 0; offset < bytes.length; offset += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x4000))
  }
  return btoa(binary)
}

export function base64ToBlob(value: unknown, type: string, maxBytes: number, path: string): Blob {
  const base64 = stringField(value, path, true)
  if (base64.length > 4 * Math.ceil(maxBytes / 3) || base64.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw new BackupError(path + ': некорректные данные base64 или слишком большое фото.',{kind:'invalidBase64OrLarge',path})
  }
  let binary: string
  try { binary = atob(base64) } catch { throw new BackupError(path + ': некорректные данные base64.',{kind:'invalidBase64',path}) }
  if (!binary.length || binary.length > maxBytes || btoa(binary) !== base64) {
    throw new BackupError(path + ': недопустимый размер или некорректная кодировка фото.',{kind:'invalidPhoto',path})
  }
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
  return new Blob([bytes], { type })
}
