import { db } from '../database/dexie.js'
import { validateBackup, validateDailyRecord } from './backupValidation.js'
import { createLocalResetService } from './localResetService.js'
import { isCloudConfigured, supabase } from './supabase.js'

const entityTables = {
  users: 'account_users',
  countries: 'countries',
  dailyRecords: 'daily_records',
}
const entities = Object.keys(entityTables)
const localResetService = createLocalResetService(db)

function toCloud(entity, ownerId) {
  const base = {
    id: entity.id,
    owner_id: ownerId,
    created_at: entity.createdAt,
    updated_at: entity.updatedAt,
    deleted_at: entity.deletedAt,
    revision: entity.revision || 1,
  }
  if (entity.name !== undefined) return { ...base, name: entity.name, notes: entity.notes || null }
  if (entity.countryName !== undefined) return {
    ...base,
    country_name: entity.countryName,
    calling_code: entity.callingCode,
    is_default: Boolean(entity.isDefault),
  }
  validateDailyRecord(entity)
  return {
    ...base,
    user_id: entity.userId,
    record_date: entity.recordDate,
    whatsapp_created: entity.whatsappCreated,
    whatsapp_sold: entity.whatsappSold,
    whatsapp_unit_price_cents: entity.whatsappPriceCents,
    telegram_created: entity.telegramCreated,
    telegram_sold: entity.telegramSold,
    telegram_unit_price_cents: entity.telegramPriceCents,
    total_otp_count: entity.totalOtpCount,
    total_otp_cost_cents: entity.totalOtpCostCents,
    whatsapp_revenue_cents: entity.whatsappRevenueCents,
    telegram_revenue_cents: entity.telegramRevenueCents,
    total_revenue_cents: entity.totalRevenueCents,
    total_cost_cents: entity.totalCostCents,
    total_profit_cents: entity.totalProfitCents,
    otp_entries: entity.otpEntries,
  }
}

function fromCloud(entity, row) {
  const base = {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    revision: row.revision,
    syncStatus: 'backed-up',
  }
  if (entity === 'users') return { ...base, name: row.name, notes: row.notes || '' }
  if (entity === 'countries') return {
    ...base,
    countryName: row.country_name,
    callingCode: row.calling_code,
    isDefault: row.is_default,
  }
  return {
    ...base,
    userId: row.user_id,
    recordDate: row.record_date,
    whatsappCreated: row.whatsapp_created,
    whatsappSold: row.whatsapp_sold,
    whatsappPriceCents: row.whatsapp_unit_price_cents,
    telegramCreated: row.telegram_created,
    telegramSold: row.telegram_sold,
    telegramPriceCents: row.telegram_unit_price_cents,
    totalOtpCount: row.total_otp_count,
    totalOtpCostCents: row.total_otp_cost_cents,
    whatsappRevenueCents: row.whatsapp_revenue_cents,
    telegramRevenueCents: row.telegram_revenue_cents,
    totalRevenueCents: row.total_revenue_cents,
    totalCostCents: row.total_cost_cents,
    totalProfitCents: row.total_profit_cents,
    otpEntries: row.otp_entries,
  }
}

export function createSyncService({
  database,
  client,
  cloudConfigured,
  isOnline = () => globalThis.navigator?.onLine !== false,
  now = () => new Date(),
  logger = console,
}) {
  async function requireOwnerSession(ownerId, action) {
    if (!cloudConfigured || !client || !ownerId) {
      throw new Error(`Sign in as the configured Accountify owner to ${action}.`)
    }
    const { data: { session }, error } = await client.auth.getSession()
    if (error) throw error
    if (!session || session.user.id !== ownerId) {
      throw new Error(`The active Supabase session is not authorized to ${action}.`)
    }
  }

  async function fetchAllOwnerRows(tableName, ownerId) {
    const rows = []
    const pageSize = 1000
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client.from(tableName)
        .select('*')
        .eq('owner_id', ownerId)
        .order('id')
        .range(offset, offset + pageSize - 1)
      if (error) throw error
      if (!Array.isArray(data)) throw new Error(`Cloud backup query for ${tableName} returned invalid data.`)
      if (data.some((row) => row.owner_id !== ownerId)) {
        throw new Error(`Cloud backup query for ${tableName} returned a row for a different owner.`)
      }
      rows.push(...data)
      if (data.length < pageSize) return rows
    }
  }

  async function readValidatedCloudBackup(ownerId) {
    const backup = {
      application: 'Accountify',
      schemaVersion: 1,
      exportedAt: now().toISOString(),
      users: [],
      countries: [],
      dailyRecords: [],
      settings: [],
    }
    for (const entity of entities) {
      const rows = await fetchAllOwnerRows(entityTables[entity], ownerId)
      backup[entity] = rows.map((row) => fromCloud(entity, row))
    }
    validateBackup(backup)
    return backup
  }

  async function queueUnbackedLocalRows() {
    await database.transaction('rw', database.users, database.countries, database.dailyRecords, database.syncQueue, async () => {
      for (const entity of entities) {
        const queuedItems = await database.syncQueue.where('entity').equals(entity).toArray()
        const queuedIds = new Set(queuedItems.map((item) => item.entityId))
        const rows = await database[entity].toArray()
        for (const row of rows) {
          if (row.syncStatus === 'backed-up' || row.syncStatus === 'shadowed' || queuedIds.has(row.id)) continue
          await database.syncQueue.add({
            entity,
            entityId: row.id,
            operation: 'upsert',
            createdAt: now().toISOString(),
            payload: row,
          })
        }
      }
    })
  }

  async function verifyCloudRevision(tableName, row, expectedRevision) {
    const { data, error } = await client.from(tableName)
      .select('id,revision')
      .eq('id', row.id)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new Error(`Cloud backup verification failed for record ${row.id}; it is not visible after upload.`)
    if (data.revision > expectedRevision) {
      throw new Error(`Cloud revision conflict for ${row.id}: cloud revision ${data.revision} is newer than local revision ${expectedRevision}. Local data and its backup queue were preserved.`)
    }
    if (data.revision !== expectedRevision) {
      throw new Error(`Cloud backup verification failed for ${row.id}: expected revision ${expectedRevision}, found ${data.revision}.`)
    }
  }

  async function runSync(ownerId, { force = false } = {}) {
    if (!isOnline()) {
      try {
        await queueUnbackedLocalRows()
        return { processed: 0, success: false, localOnly: true }
      } catch (error) {
        return { processed: 0, success: false, localOnly: true, error }
      }
    }
    let processed = 0
    let retrySetting
    try {
      await requireOwnerSession(ownerId, 'back up data')
      retrySetting = await database.settings.get('backupRetry')
      if (!force && retrySetting?.value?.retryAt && Date.parse(retrySetting.value.retryAt) > now().getTime()) {
        return { processed: 0, success: false, deferred: true }
      }

      await queueUnbackedLocalRows()
      const queue = await database.syncQueue.orderBy('seq').toArray()
      for (const item of queue) {
        const tableName = entityTables[item.entity]
        if (!tableName) throw new Error(`Unknown backup entity: ${item.entity}`)
        const remote = toCloud(item.payload, ownerId)
        const { error } = await client.from(tableName).upsert(remote, { onConflict: 'id' })
        if (error) throw error
        await verifyCloudRevision(tableName, remote, remote.revision)

        await database.syncQueue.delete(item.seq)
        const current = await database[item.entity].get(item.entityId)
        if (current && current.revision === item.payload.revision) {
          await database[item.entity].update(item.entityId, { syncStatus: 'backed-up' })
        }
        processed += 1
      }

      await database.settings.bulkPut([
        { key: 'lastSuccessfulSync', value: now().toISOString() },
        { key: 'backupRetry', value: null },
        { key: 'backupError', value: null },
      ])
      return { processed, success: true }
    } catch (error) {
      const failures = (retrySetting?.value?.failures || 0) + 1
      const delayMs = Math.min(5 * 60_000, 5_000 * (2 ** Math.min(failures - 1, 6)))
      try {
        await database.settings.bulkPut([
          { key: 'backupRetry', value: { failures, retryAt: new Date(now().getTime() + delayMs).toISOString() } },
          { key: 'backupError', value: error.message || 'Cloud backup failed.' },
        ])
      } catch (statusError) {
        logger.error('Unable to persist cloud backup failure status:', statusError)
      }
      logger.error('Cloud backup failed:', error)
      return { processed, success: false, error }
    }
  }

  async function getCloudBackupCounts(ownerId) {
    await requireOwnerSession(ownerId, 'inspect cloud backup')
    const backup = await readValidatedCloudBackup(ownerId)
    return {
      users: backup.users.length,
      countries: backup.countries.length,
      dailyRecords: backup.dailyRecords.length,
    }
  }

  async function restoreCloudBackup(ownerId) {
    await requireOwnerSession(ownerId, 'restore cloud backup')
    const backup = await readValidatedCloudBackup(ownerId)
    const restored = { users: 0, countries: 0, dailyRecords: 0 }
    const skipped = { users: 0, countries: 0, dailyRecords: 0 }
    const coalesced = { users: 0, countries: 0, dailyRecords: 0 }

    await database.transaction('rw', database.users, database.countries, database.dailyRecords, database.syncQueue, async () => {
      for (const entity of entities) {
        const localTable = database[entity]
        for (const remote of backup[entity]) {
          if (await localTable.get(remote.id)) {
            skipped[entity] += 1
            continue
          }
          if (entity === 'countries') {
            const equivalentSeeds = await database.countries.where('countryName').equals(remote.countryName).toArray()
            const matchingSeeds = equivalentSeeds.filter((country) => (
              !country.deletedAt
              && country.id !== remote.id
              && country.callingCode === remote.callingCode
              && country.revision === 1
              && country.syncStatus === 'pending'
            ))
            for (const seed of matchingSeeds) {
              await database.countries.update(seed.id, {
                syncStatus: 'shadowed',
                shadowedBy: remote.id,
              })
              const seedQueue = await database.syncQueue.where('entity').equals('countries').toArray()
              for (const item of seedQueue) {
                if (item.entityId === seed.id) await database.syncQueue.delete(item.seq)
              }
              coalesced.countries += 1
            }
          }
          if (entity === 'dailyRecords' && !remote.deletedAt) {
            const duplicateDate = await database.dailyRecords.where('userId').equals(remote.userId)
              .filter((record) => !record.deletedAt && record.recordDate === remote.recordDate)
              .first()
            if (duplicateDate) {
              skipped.dailyRecords += 1
              continue
            }
          }
          await localTable.add(remote)
          restored[entity] += 1
        }
      }
    })
    return { restored, skipped, coalesced }
  }

  return {
    processSyncQueue: runSync,
    getCloudBackupCounts,
    restoreCloudBackup,
  }
}

const syncService = createSyncService({
  database: db,
  client: supabase,
  cloudConfigured: isCloudConfigured,
})

export function createSyncCoordinator({ runSync, resetLocalData }) {
  let syncInFlight = null
  let localResetInProgress = false
  let skipNextAutomaticSync = false

  return {
    processSyncQueue(ownerId, options = {}) {
      if (localResetInProgress) {
        return Promise.resolve({ processed: 0, success: false, deferred: true })
      }
      if (options.automatic && skipNextAutomaticSync) {
        skipNextAutomaticSync = false
        return Promise.resolve({ processed: 0, success: false, deferred: true })
      }
      if (syncInFlight) return syncInFlight
      syncInFlight = runSync(ownerId, options).finally(() => {
        syncInFlight = null
      })
      return syncInFlight
    },
    async resetLocalApplicationData() {
      if (localResetInProgress) throw new Error('A local data reset is already in progress.')
      if (syncInFlight) throw new Error('A cloud backup is in progress. Wait for it to finish before resetting local data.')
      localResetInProgress = true
      try {
        const result = await resetLocalData()
        skipNextAutomaticSync = true
        return result
      } finally {
        localResetInProgress = false
      }
    },
  }
}

const syncCoordinator = createSyncCoordinator({
  runSync: (ownerId, options) => syncService.processSyncQueue(ownerId, options),
  resetLocalData: () => localResetService.reset(),
})

export const processSyncQueue = (ownerId, options = {}) => syncCoordinator.processSyncQueue(ownerId, options)
export const resetLocalApplicationData = () => syncCoordinator.resetLocalApplicationData()
export const getCloudBackupCounts = (ownerId) => syncService.getCloudBackupCounts(ownerId)
export const restoreCloudBackup = (ownerId) => syncService.restoreCloudBackup(ownerId)
