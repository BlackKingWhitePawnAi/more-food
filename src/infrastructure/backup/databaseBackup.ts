import type {LocalePreference} from '../../i18n/locale'
import type Dexie from 'dexie'
import { BackupError, type BackupCodec, serializeBackup, deserializeBackup } from './format'

type TableRows<T> = { [K in keyof T]: unknown[] }
type TableName<T> = Extract<keyof T, string>

/** Fail closed if a newer schema contains tables not covered by its backup codec. */
export function assertDatabaseTables<T extends TableRows<T>>(db: Dexie, tableNames: readonly TableName<T>[]): void {
  const actual = db.tables.map(table => table.name).sort()
  const expected = [...tableNames].sort()
  if (actual.length !== expected.length || actual.some((name, i) => name !== expected[i])) {
    throw new BackupError('Структура базы изменилась: нужна обновлённая версия резервного копирования.',{kind:'databaseSchemaChanged'})
  }
}

export async function exportDatabaseBackup<T extends TableRows<T>>(
  db: Dexie, tableNames: readonly TableName<T>[], codec: BackupCodec<T>, exportedAt?: string,localePreference?:LocalePreference,
): Promise<string> {
  assertDatabaseTables(db, tableNames)
  const tables = tableNames.map(name => db.table(name))
  const snapshot = await db.transaction('r', tables, async () => {
    const data = await Promise.all(tables.map(table => table.toArray()))
    // All tables were checked against this codec's complete table list.
    return Object.fromEntries(tableNames.map((name, i) => [name, data[i]])) as T
  })
  // File/Blob serialization is outside the IDB transaction; the snapshot is stable.
  return serializeBackup(codec, snapshot, exportedAt,localePreference)
}

export async function restoreDatabaseBackup<T extends TableRows<T>>(
  db: Dexie, tableNames: readonly TableName<T>[], codec: BackupCodec<T>, text: string,
  parse: (text: string) => T = value => deserializeBackup(codec, value),
): Promise<void> {
  assertDatabaseTables(db, tableNames)
  const data = parse(text)
  const tables = tableNames.map(name => db.table(name))
  // Caller must request confirmation before this destructive replace-all.
  // Never catch errors inside a transaction, including BulkError.
  await db.transaction('rw', tables, async () => {
    for (const table of tables) await table.clear()
    for (const name of tableNames) await db.table(name).bulkAdd(data[name])
  })
}
