import { db } from '../database/dexie'
import { getRestorableBackupSettings, validateBackup } from './backupValidation'
import { createRecordsCsv } from './csvExport'

export const exportJsonBackup = async () => {
  const backup = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    application: 'Accountify',
    users: await db.users.toArray(),
    countries: (await db.countries.toArray()).filter((country) => country.syncStatus !== 'shadowed'),
    dailyRecords: await db.dailyRecords.toArray(),
    settings: getRestorableBackupSettings(await db.settings.toArray()),
  }
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `accountify-backup-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  URL.revokeObjectURL(url)
  return backup
}

export const parseBackup = (text) => {
  return validateBackup(JSON.parse(text))
}

export const importBackup = async (backup, mode = 'merge') => {
  validateBackup(backup)
  await db.transaction('rw', db.users, db.countries, db.dailyRecords, db.settings, db.syncQueue, async () => {
    for (const tableName of ['users', 'countries', 'dailyRecords']) {
      for (const record of backup[tableName] || []) {
        const existing = await db[tableName].get(record.id)
        if (existing && mode !== 'full') continue
        if (tableName === 'dailyRecords') {
          const dateExists = await db.dailyRecords.where('userId').equals(record.userId)
            .filter((item) => !item.deletedAt && item.recordDate === record.recordDate && item.id !== record.id).first()
          if (dateExists) continue
        }
        const imported = { ...record, syncStatus: 'pending' }
        await db[tableName].put(imported)
        await db.syncQueue.add({
          entity: tableName,
          entityId: imported.id,
          operation: 'upsert',
          createdAt: new Date().toISOString(),
          payload: imported,
        })
      }
    }
    for (const setting of getRestorableBackupSettings(backup.settings || [])) {
      const existing = await db.settings.get(setting.key)
      if (!existing || mode === 'full') await db.settings.put(setting)
    }
  })
}

export const recordsToCsv = (records, users) => {
  const csv = createRecordsCsv(records, users)
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'accountify-daily-records.csv'
  anchor.click()
  URL.revokeObjectURL(url)
}
