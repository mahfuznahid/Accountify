import assert from 'node:assert/strict'
import test from 'node:test'
import { createLocalResetService } from './localResetService.js'
import { createSyncCoordinator } from './syncService.js'

class MemoryTable {
  constructor(key, rows = []) {
    this.key = key
    this.rows = new Map(rows.map((row) => [row[key], structuredClone(row)]))
  }

  async toArray() {
    return [...this.rows.values()].map((row) => structuredClone(row))
  }

  async count() {
    return this.rows.size
  }

  async clear() {
    this.rows.clear()
  }

  async bulkDelete(keys) {
    for (const key of keys) this.rows.delete(key)
  }

  filter(predicate) {
    return {
      toArray: async () => (await this.toArray()).filter(predicate),
      count: async () => (await this.toArray()).filter(predicate).length,
    }
  }
}

function makeDatabase() {
  const database = {
    users: new MemoryTable('id', [
      { id: 'user-active', deletedAt: null },
      { id: 'user-archived', deletedAt: '2026-01-01T00:00:00.000Z' },
    ]),
    dailyRecords: new MemoryTable('id', [
      { id: 'record-active', deletedAt: null },
      { id: 'record-archived', deletedAt: '2026-01-01T00:00:00.000Z' },
    ]),
    countries: new MemoryTable('id', [
      { id: 'default-active', isDefault: true, deletedAt: null },
      { id: 'default-archived', isDefault: true, deletedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'custom-active', isDefault: false, deletedAt: null },
      { id: 'custom-archived', isDefault: false, deletedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'unclassified', deletedAt: null },
    ]),
    syncQueue: new MemoryTable('seq', [
      { seq: 1, entity: 'users', entityId: 'user-active' },
      { seq: 2, entity: 'dailyRecords', entityId: 'record-archived' },
      { seq: 3, entity: 'countries', entityId: 'custom-active', payload: { isDefault: false } },
      { seq: 4, entity: 'countries', entityId: 'orphan-custom', payload: { isDefault: false } },
      { seq: 5, entity: 'countries', entityId: 'default-active', payload: { isDefault: true } },
      { seq: 6, entity: 'other', entityId: 'unrelated' },
    ]),
    settings: new MemoryTable('key', [
      { key: 'applicationName', value: 'Accountify' },
      { key: 'lastSuccessfulSync', value: '2026-01-01T00:00:00.000Z' },
      { key: 'backupRetry', value: { failures: 2 } },
      { key: 'backupError', value: 'previous error' },
    ]),
    async transaction(_mode, ...args) {
      return args.at(-1)()
    },
  }
  return database
}

test('resets local test data while preserving default countries, unrelated queue entries, and preferences', async () => {
  const database = makeDatabase()
  const result = await createLocalResetService(database).reset()

  assert.deepEqual(result, {
    usersDeleted: 2,
    dailyRecordsDeleted: 2,
    customCountriesDeleted: 2,
    queueEntriesDeleted: 4,
    defaultCountriesPreserved: 2,
  })
  assert.equal(await database.users.count(), 0)
  assert.equal(await database.dailyRecords.count(), 0)
  assert.deepEqual((await database.countries.toArray()).map((country) => country.id).sort(), [
    'default-active', 'default-archived', 'unclassified',
  ])
  assert.deepEqual((await database.syncQueue.toArray()).map((item) => item.seq).sort(), [5, 6])
  assert.deepEqual((await database.settings.toArray()).map((setting) => setting.key), ['applicationName'])
})

test('blocks sync during reset, skips its first post-reset auto-sync, then resumes with only preserved queue items', async () => {
  const database = makeDatabase()
  const writes = []
  let finishReset
  let resetStarted
  const started = new Promise((resolve) => { resetStarted = resolve })
  const resetGate = new Promise((resolve) => { finishReset = resolve })
  const localReset = createLocalResetService(database)
  const coordinator = createSyncCoordinator({
    runSync: async () => {
      const queued = await database.syncQueue.toArray()
      writes.push(...queued.map((item) => item.seq))
      await database.syncQueue.clear()
      return { processed: queued.length, success: true }
    },
    resetLocalData: async () => {
      const result = await localReset.reset()
      resetStarted()
      await resetGate
      return result
    },
  })

  const resetPromise = coordinator.resetLocalApplicationData()
  await started
  const duringReset = await coordinator.processSyncQueue('owner', { automatic: true })
  assert.equal(duringReset.deferred, true)
  assert.deepEqual(writes, [])
  finishReset()
  await resetPromise

  const resetTriggeredSync = await coordinator.processSyncQueue('owner', { automatic: true })
  assert.equal(resetTriggeredSync.deferred, true)
  assert.deepEqual(writes, [])

  const resumedSync = await coordinator.processSyncQueue('owner', { automatic: true })
  assert.equal(resumedSync.success, true)
  assert.deepEqual(writes, [5, 6])
})
