import assert from 'node:assert/strict'
import test from 'node:test'
import { createSyncService } from './syncService.js'

const ownerId = 'c7a25023-fb8c-4956-97f6-59f9d8382a01'
const userId = 'c7a25023-fb8c-4956-97f6-59f9d8382a02'
const countryId = '82bcfb59-8e38-42cc-82c7-e9f5601b4c29'
const recordId = 'fdd9e5e8-863a-49e9-9b67-a498cd81dd30'
const createdAt = '2026-12-19T10:00:00.000Z'

function fixture() {
  const user = {
    id: userId, name: 'Owner profile', notes: '', createdAt, updatedAt: createdAt,
    deletedAt: null, revision: 1, syncStatus: 'pending',
  }
  const country = {
    id: countryId, countryName: 'Ecuador', callingCode: '+593', isDefault: true,
    createdAt, updatedAt: createdAt, deletedAt: null, revision: 1, syncStatus: 'pending',
  }
  const dailyRecord = {
    id: recordId, userId, recordDate: '2026-12-19', revision: 1,
    whatsappCreated: 0, whatsappSold: 1, whatsappPriceCents: 100,
    whatsappRevenueCents: 100,
    telegramCreated: 0, telegramSold: 0, telegramPriceCents: 0,
    telegramRevenueCents: 0, totalOtpCount: 2, totalOtpCostCents: 30,
    totalRevenueCents: 100, totalCostCents: 30, totalProfitCents: 70,
    otpEntries: [{
      id: 'ed3dbf27-24d2-48a5-a67d-042cc150881a', countryId,
      countryName: 'Ecuador', callingCode: '+593', otpCount: 2,
      botFee: '0.10', botFeeCents: 10, adminFee: '0.05',
      adminFeeCents: 5, totalCostCents: 30,
    }],
    createdAt, updatedAt: createdAt, deletedAt: null, syncStatus: 'pending',
  }
  return { user, country, dailyRecord }
}

class MemoryQuery {
  constructor(table, index) {
    this.table = table
    this.index = index
    this.expected = undefined
    this.predicate = () => true
  }

  equals(expected) {
    this.expected = expected
    return this
  }

  filter(predicate) {
    const previous = this.predicate
    this.predicate = (row) => previous(row) && predicate(row)
    return this
  }

  async toArray() {
    return (await this.table.toArray())
      .filter((row) => row[this.index] === this.expected && this.predicate(row))
  }

  async first() {
    return (await this.toArray())[0]
  }
}

class MemoryTable {
  constructor(key, rows = []) {
    this.key = key
    this.rows = new Map()
    this.nextSequence = 0
    for (const row of rows) {
      const copy = structuredClone(row)
      this.rows.set(copy[key], copy)
      if (key === 'seq') this.nextSequence = Math.max(this.nextSequence, copy.seq)
    }
  }

  async get(key) {
    const row = this.rows.get(key)
    return row && structuredClone(row)
  }

  async add(value) {
    const row = structuredClone(value)
    if (this.key === 'seq' && row.seq === undefined) row.seq = ++this.nextSequence
    if (this.rows.has(row[this.key])) throw new Error(`Duplicate ${this.key}`)
    this.rows.set(row[this.key], row)
    return row[this.key]
  }

  async put(value) {
    const row = structuredClone(value)
    if (this.key === 'seq' && row.seq === undefined) row.seq = ++this.nextSequence
    this.rows.set(row[this.key], row)
    return row[this.key]
  }

  async update(key, changes) {
    const row = this.rows.get(key)
    if (!row) return 0
    this.rows.set(key, { ...row, ...structuredClone(changes) })
    return 1
  }

  async delete(key) {
    this.rows.delete(key)
  }

  async toArray() {
    return [...this.rows.values()].map((row) => structuredClone(row))
  }

  async count() {
    return this.rows.size
  }

  async bulkPut(rows) {
    for (const row of rows) await this.put(row)
  }

  where(index) {
    return new MemoryQuery(this, index)
  }

  orderBy(index) {
    return {
      toArray: async () => (await this.toArray()).sort((a, b) => a[index] - b[index]),
    }
  }
}

function makeDatabase({ users = [], countries = [], dailyRecords = [], queue = [], settings = [] } = {}) {
  const database = {
    users: new MemoryTable('id', users),
    countries: new MemoryTable('id', countries),
    dailyRecords: new MemoryTable('id', dailyRecords),
    syncQueue: new MemoryTable('seq', queue),
    settings: new MemoryTable('key', settings),
    async transaction(_mode, ...args) {
      return args[args.length - 1]()
    },
  }
  return database
}

function queueItem(entity, payload, seq) {
  return {
    seq, entity, entityId: payload.id, operation: 'upsert',
    createdAt, payload: structuredClone(payload),
  }
}

function makeClient({ failUpsert } = {}) {
  const cloud = {
    account_users: new Map(),
    countries: new Map(),
    daily_records: new Map(),
  }
  let sessionOwner = ownerId
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: sessionOwner } } },
        error: null,
      }),
    },
    from(tableName) {
      const filters = {}
      let columns = '*'
      return {
        select(value) {
          columns = value
          return this
        },
        eq(field, value) {
          filters[field] = value
          return this
        },
        order() {
          return this
        },
        async range(start, end) {
          const rows = [...cloud[tableName].values()]
            .filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value))
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(start, end + 1)
          return { data: rows.map((row) => structuredClone(row)), error: null }
        },
        async maybeSingle() {
          const row = [...cloud[tableName].values()]
            .find((candidate) => Object.entries(filters).every(([key, value]) => candidate[key] === value))
          if (!row) return { data: null, error: null }
          const projection = columns.split(',').map((field) => field.trim())
          return {
            data: Object.fromEntries(projection.map((field) => [field, row[field]])),
            error: null,
          }
        },
        async upsert(row) {
          const error = failUpsert?.(tableName, row)
          if (error) return { error }
          const existing = cloud[tableName].get(row.id)
          if (!existing || row.revision >= existing.revision) {
            cloud[tableName].set(row.id, structuredClone(row))
          }
          return { error: null }
        },
      }
    },
  }
  return { client, cloud, setSessionOwner: (id) => { sessionOwner = id } }
}

function makeService(database, client, options = {}) {
  return createSyncService({
    database,
    client,
    cloudConfigured: true,
    isOnline: options.isOnline || (() => true),
    now: options.now || (() => new Date(createdAt)),
    logger: { error() {} },
  })
}

test('backs up users, countries, and financial records with SQL column mappings', async () => {
  const { user, country, dailyRecord } = fixture()
  const database = makeDatabase({
    users: [user], countries: [country], dailyRecords: [dailyRecord],
    queue: [queueItem('users', user, 1), queueItem('countries', country, 2), queueItem('dailyRecords', dailyRecord, 3)],
  })
  const { client, cloud } = makeClient()
  const service = makeService(database, client)

  const result = await service.processSyncQueue(ownerId)

  assert.deepEqual(result, { processed: 3, success: true })
  assert.equal(cloud.account_users.get(userId).owner_id, ownerId)
  assert.equal(cloud.countries.get(countryId).calling_code, '+593')
  assert.equal(cloud.daily_records.get(recordId).whatsapp_unit_price_cents, 100)
  assert.equal(cloud.daily_records.get(recordId).otp_entries[0].countryId, countryId)
  assert.equal(await database.syncQueue.count(), 0)
  assert.equal((await database.dailyRecords.get(recordId)).syncStatus, 'backed-up')
  assert.equal((await database.settings.get('lastSuccessfulSync')).value, createdAt)
})

test('keeps unsynced local data in the outbox while offline and uploads it after reconnecting', async () => {
  const { user } = fixture()
  const database = makeDatabase({ users: [user] })
  const { client, cloud } = makeClient()
  let online = false
  const service = makeService(database, client, { isOnline: () => online })

  const offlineResult = await service.processSyncQueue(ownerId)
  assert.equal(offlineResult.localOnly, true)
  assert.equal(await database.syncQueue.count(), 1)
  assert.equal(cloud.account_users.size, 0)

  online = true
  const retryResult = await service.processSyncQueue(ownerId)
  assert.equal(retryResult.success, true)
  assert.equal(cloud.account_users.size, 1)
  assert.equal(await database.syncQueue.count(), 0)
})

test('retries failed uploads without removing queued data', async () => {
  const { user } = fixture()
  const database = makeDatabase({ users: [user], queue: [queueItem('users', user, 1)] })
  let shouldFail = true
  const { client, cloud } = makeClient({
    failUpsert: (table) => table === 'account_users' && shouldFail ? new Error('Temporary outage') : null,
  })
  const service = makeService(database, client)

  const failed = await service.processSyncQueue(ownerId, { force: true })
  assert.equal(failed.success, false)
  assert.equal(await database.syncQueue.count(), 1)
  assert.equal((await database.settings.get('backupError')).value, 'Temporary outage')
  assert.equal(cloud.account_users.size, 0)

  shouldFail = false
  const retried = await service.processSyncQueue(ownerId, { force: true })
  assert.equal(retried.success, true)
  assert.equal(await database.syncQueue.count(), 0)
  assert.equal((await database.settings.get('backupError')).value, null)
})

test('preserves partial progress and leaves failed and later items queued', async () => {
  const { user, country, dailyRecord } = fixture()
  const database = makeDatabase({
    users: [user], countries: [country], dailyRecords: [dailyRecord],
    queue: [queueItem('users', user, 1), queueItem('countries', country, 2), queueItem('dailyRecords', dailyRecord, 3)],
  })
  let shouldFail = true
  const { client, cloud } = makeClient({
    failUpsert: (table) => table === 'countries' && shouldFail ? new Error('Country upload failed') : null,
  })
  const service = makeService(database, client)

  const result = await service.processSyncQueue(ownerId, { force: true })
  assert.equal(result.processed, 1)
  assert.equal(result.success, false)
  assert.equal(cloud.account_users.size, 1)
  assert.equal(cloud.countries.size, 0)
  assert.equal(await database.syncQueue.count(), 2)
  assert.equal((await database.users.get(userId)).syncStatus, 'backed-up')
  assert.equal((await database.dailyRecords.get(recordId)).syncStatus, 'pending')

  shouldFail = false
  const retry = await service.processSyncQueue(ownerId, { force: true })
  assert.equal(retry.success, true)
  assert.equal(cloud.daily_records.size, 1)
  assert.equal(await database.syncQueue.count(), 0)
})

test('uses idempotent upserts for duplicate queue deliveries', async () => {
  const { user } = fixture()
  const database = makeDatabase({
    users: [user],
    queue: [queueItem('users', user, 1), queueItem('users', user, 2)],
  })
  const { client, cloud } = makeClient()
  const result = await makeService(database, client).processSyncQueue(ownerId, { force: true })

  assert.equal(result.success, true)
  assert.equal(result.processed, 2)
  assert.equal(cloud.account_users.size, 1)
})

test('does not replace a newer cloud revision or discard its local queue entry', async () => {
  const { user } = fixture()
  const database = makeDatabase({ users: [user], queue: [queueItem('users', user, 1)] })
  const { client, cloud } = makeClient()
  cloud.account_users.set(userId, {
    id: userId, owner_id: ownerId, name: 'Newer cloud value', notes: '',
    created_at: createdAt, updated_at: createdAt, deleted_at: null, revision: 2,
  })

  const result = await makeService(database, client).processSyncQueue(ownerId, { force: true })

  assert.equal(result.success, false)
  assert.match(result.error.message, /Cloud revision conflict/)
  assert.equal(cloud.account_users.get(userId).name, 'Newer cloud value')
  assert.equal(await database.syncQueue.count(), 1)
  assert.equal((await database.users.get(userId)).name, 'Owner profile')
})

test('requires the active Supabase session to match the requested owner', async () => {
  const { user } = fixture()
  const database = makeDatabase({ users: [user], queue: [queueItem('users', user, 1)] })
  const { client, setSessionOwner } = makeClient()
  setSessionOwner('c7a25023-fb8c-4956-97f6-59f9d8382a99')

  const result = await makeService(database, client).processSyncQueue(ownerId, { force: true })

  assert.equal(result.success, false)
  assert.match(result.error.message, /not authorized/)
  assert.equal(await database.syncQueue.count(), 1)
})

test('validates cloud data during preview before offering restore', async () => {
  const { user, country, dailyRecord } = fixture()
  const { client, cloud } = makeClient()
  cloud.account_users.set(userId, { ...user, owner_id: ownerId, created_at: createdAt, updated_at: createdAt, deleted_at: null })
  cloud.countries.set(countryId, {
    id: countryId, owner_id: ownerId, country_name: country.countryName,
    calling_code: country.callingCode, is_default: true, created_at: createdAt,
    updated_at: createdAt, deleted_at: null, revision: 1,
  })
  cloud.daily_records.set(recordId, {
    id: recordId, owner_id: ownerId, user_id: userId, record_date: dailyRecord.recordDate,
    whatsapp_created: 0, whatsapp_sold: 1, whatsapp_unit_price_cents: 100,
    telegram_created: 0, telegram_sold: 0, telegram_unit_price_cents: 0,
    total_otp_count: 2, total_otp_cost_cents: 30, whatsapp_revenue_cents: 100,
    telegram_revenue_cents: 0, total_revenue_cents: 100, total_cost_cents: 30,
    total_profit_cents: 70, otp_entries: dailyRecord.otpEntries, revision: 1,
    created_at: createdAt, updated_at: createdAt, deleted_at: null,
  })
  const database = makeDatabase()
  const service = makeService(database, client)

  assert.deepEqual(await service.getCloudBackupCounts(ownerId), {
    users: 1, countries: 1, dailyRecords: 1,
  })
  const restored = await service.restoreCloudBackup(ownerId)
  assert.deepEqual(restored.restored, { users: 1, countries: 1, dailyRecords: 1 })
  assert.equal((await database.dailyRecords.get(recordId)).userId, userId)
  assert.equal((await database.dailyRecords.get(recordId)).createdAt, createdAt)
  assert.equal((await database.dailyRecords.get(recordId)).syncStatus, 'backed-up')
})

test('rejects invalid cloud snapshots before writing any local rows', async () => {
  const { user, country, dailyRecord } = fixture()
  const { client, cloud } = makeClient()
  cloud.account_users.set(userId, { ...user, owner_id: ownerId, created_at: createdAt, updated_at: createdAt, deleted_at: null })
  cloud.countries.set(countryId, {
    id: countryId, owner_id: ownerId, country_name: country.countryName,
    calling_code: country.callingCode, is_default: true, created_at: createdAt,
    updated_at: createdAt, deleted_at: null, revision: 1,
  })
  cloud.daily_records.set(recordId, {
    id: recordId, owner_id: ownerId, user_id: userId, record_date: dailyRecord.recordDate,
    whatsapp_created: 0, whatsapp_sold: 1, whatsapp_unit_price_cents: 100,
    telegram_created: 0, telegram_sold: 0, telegram_unit_price_cents: 0,
    total_otp_count: 2, total_otp_cost_cents: 30, whatsapp_revenue_cents: 100,
    telegram_revenue_cents: 0, total_revenue_cents: 100, total_cost_cents: 30,
    total_profit_cents: 99, otp_entries: dailyRecord.otpEntries, revision: 1,
    created_at: createdAt, updated_at: createdAt, deleted_at: null,
  })
  const database = makeDatabase()
  const service = makeService(database, client)

  await assert.rejects(() => service.getCloudBackupCounts(ownerId), /inconsistent profit/)
  await assert.rejects(() => service.restoreCloudBackup(ownerId), /inconsistent profit/)
  assert.equal(await database.users.count(), 0)
  assert.equal(await database.countries.count(), 0)
  assert.equal(await database.dailyRecords.count(), 0)
})

test('skips matching IDs and active user/date duplicates without overwriting local data', async () => {
  const { user, country, dailyRecord } = fixture()
  const existingUser = { ...user, name: 'Keep local name', revision: 7, syncStatus: 'pending' }
  const dateConflict = {
    ...dailyRecord, id: '08e44959-9ef7-4624-b247-54d8e628a72c',
    totalProfitCents: 70, syncStatus: 'pending',
  }
  const database = makeDatabase({ users: [existingUser], dailyRecords: [dateConflict] })
  const { client, cloud } = makeClient()
  cloud.account_users.set(userId, {
    id: userId, owner_id: ownerId, name: user.name, notes: '', created_at: createdAt,
    updated_at: createdAt, deleted_at: null, revision: 1,
  })
  cloud.countries.set(countryId, {
    id: countryId, owner_id: ownerId, country_name: country.countryName,
    calling_code: country.callingCode, is_default: true, created_at: createdAt,
    updated_at: createdAt, deleted_at: null, revision: 1,
  })
  cloud.daily_records.set(recordId, {
    id: recordId, owner_id: ownerId, user_id: userId, record_date: dailyRecord.recordDate,
    whatsapp_created: 0, whatsapp_sold: 1, whatsapp_unit_price_cents: 100,
    telegram_created: 0, telegram_sold: 0, telegram_unit_price_cents: 0,
    total_otp_count: 2, total_otp_cost_cents: 30, whatsapp_revenue_cents: 100,
    telegram_revenue_cents: 0, total_revenue_cents: 100, total_cost_cents: 30,
    total_profit_cents: 70, otp_entries: dailyRecord.otpEntries, revision: 1,
    created_at: createdAt, updated_at: createdAt, deleted_at: null,
  })

  const result = await makeService(database, client).restoreCloudBackup(ownerId)

  assert.deepEqual(result.restored, { users: 0, countries: 1, dailyRecords: 0 })
  assert.deepEqual(result.skipped, { users: 1, countries: 0, dailyRecords: 1 })
  assert.equal((await database.users.get(userId)).name, 'Keep local name')
  assert.equal(await database.dailyRecords.count(), 1)
})

test('preserves local seeded country rows as aliases when restoring their cloud counterparts', async () => {
  const { user, country, dailyRecord } = fixture()
  const localSeed = {
    ...country,
    id: 'b6f981c2-a50b-4969-8a4c-a7bd6e5f65e4',
    revision: 1,
    syncStatus: 'pending',
  }
  const database = makeDatabase({
    countries: [localSeed],
    queue: [queueItem('countries', localSeed, 1)],
  })
  const { client, cloud } = makeClient()
  cloud.account_users.set(userId, {
    id: userId, owner_id: ownerId, name: user.name, notes: '', created_at: createdAt,
    updated_at: createdAt, deleted_at: null, revision: 1,
  })
  cloud.countries.set(countryId, {
    id: countryId, owner_id: ownerId, country_name: country.countryName,
    calling_code: country.callingCode, is_default: false, created_at: createdAt,
    updated_at: createdAt, deleted_at: null, revision: 2,
  })
  cloud.daily_records.set(recordId, {
    id: recordId, owner_id: ownerId, user_id: userId, record_date: dailyRecord.recordDate,
    whatsapp_created: 0, whatsapp_sold: 1, whatsapp_unit_price_cents: 100,
    telegram_created: 0, telegram_sold: 0, telegram_unit_price_cents: 0,
    total_otp_count: 2, total_otp_cost_cents: 30, whatsapp_revenue_cents: 100,
    telegram_revenue_cents: 0, total_revenue_cents: 100, total_cost_cents: 30,
    total_profit_cents: 70, otp_entries: dailyRecord.otpEntries, revision: 1,
    created_at: createdAt, updated_at: createdAt, deleted_at: null,
  })

  const service = makeService(database, client)
  const result = await service.restoreCloudBackup(ownerId)
  const preservedSeed = await database.countries.get(localSeed.id)

  assert.equal(result.restored.countries, 1)
  assert.equal(result.coalesced.countries, 1)
  assert.equal(preservedSeed.countryName, localSeed.countryName)
  assert.equal(preservedSeed.id, localSeed.id)
  assert.equal(preservedSeed.syncStatus, 'shadowed')
  assert.equal((await database.countries.get(countryId)).syncStatus, 'backed-up')
  assert.equal(await database.syncQueue.count(), 0)

  const syncResult = await service.processSyncQueue(ownerId, { force: true })
  assert.equal(syncResult.success, true)
  assert.equal(cloud.countries.size, 1)
})
