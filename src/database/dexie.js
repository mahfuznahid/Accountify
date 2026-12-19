import Dexie from 'dexie'

export const db = new Dexie('accountify')

db.version(1).stores({
  users: 'id, name, createdAt, updatedAt, deletedAt',
  countries: 'id, countryName, callingCode, isDefault, createdAt, updatedAt, deletedAt',
  dailyRecords: 'id, userId, recordDate, updatedAt, revision, syncStatus, deletedAt',
  settings: 'key',
  syncQueue: '++seq, entity, entityId, operation, createdAt',
})

export const nowIso = () => new Date().toISOString()
export const createId = () => crypto.randomUUID()

