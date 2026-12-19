import { db, createId, nowIso } from './dexie'

const touch = (entity) => ({ ...entity, updatedAt: nowIso() })

export const repository = {
  async initialize() {
    const defaults = [
      ['Ecuador', '+593'], ['Panama', '+507'], ['Nicaragua', '+505'],
    ]
    const retiredDefaults = [
      ['United States', '+1'], ['India', '+91'], ['Bangladesh', '+880'],
      ['United Kingdom', '+44'], ['Canada', '+1'], ['Australia', '+61'],
      ['Pakistan', '+92'], ['Nigeria', '+234'], ['Philippines', '+63'],
    ]
    const existing = await db.countries.toArray()
    const existingNames = new Set(existing.map((country) => country.countryName.trim().toLowerCase()))
    const additions = defaults.filter(([countryName]) => !existingNames.has(countryName.toLowerCase()))
    const retirements = existing.filter((country) => (
      !country.deletedAt
      && country.isDefault
      && country.revision === 1
      && retiredDefaults.some(([countryName, callingCode]) => country.countryName === countryName && country.callingCode === callingCode)
    ))
    if (!additions.length && !retirements.length) return

    const timestamp = nowIso()
    const countries = additions.map(([countryName, callingCode]) => ({
      id: createId(), countryName, callingCode, isDefault: true,
      createdAt: timestamp, updatedAt: timestamp, deletedAt: null,
      revision: 1, syncStatus: 'pending',
    }))
    await db.transaction('rw', db.countries, db.syncQueue, async () => {
      if (countries.length) await db.countries.bulkAdd(countries)
      const queueItems = countries.map((country) => ({
        entity: 'countries', entityId: country.id, operation: 'upsert',
        createdAt: timestamp, payload: country,
      }))
      for (const country of retirements) {
        const retired = {
          ...country,
          updatedAt: timestamp,
          deletedAt: timestamp,
          revision: country.revision + 1,
          syncStatus: 'pending',
        }
        await db.countries.put(retired)
        queueItems.push({
          entity: 'countries', entityId: country.id, operation: 'soft-delete',
          createdAt: timestamp, payload: retired,
        })
      }
      if (queueItems.length) await db.syncQueue.bulkAdd(queueItems)
    })
  },

  users: {
    list: () => db.users.filter((user) => !user.deletedAt).toArray(),
    get: (id) => db.users.get(id),
    async save(user) {
      const record = touch({ ...user, id: user.id || createId(), createdAt: user.createdAt || nowIso(), deletedAt: null, revision: (user.revision || 0) + 1, syncStatus: 'pending' })
      await db.transaction('rw', db.users, db.syncQueue, async () => {
        await db.users.put(record)
        await db.syncQueue.add({ entity: 'users', entityId: record.id, operation: 'upsert', createdAt: nowIso(), payload: record })
      })
      return record
    },
    async remove(id) {
      const user = await db.users.get(id)
      if (!user) return
      const deleted = touch({ ...user, deletedAt: nowIso(), revision: (user.revision || 0) + 1 })
      deleted.syncStatus = 'pending'
      await db.transaction('rw', db.users, db.syncQueue, async () => {
        await db.users.put(deleted)
        await db.syncQueue.add({ entity: 'users', entityId: id, operation: 'soft-delete', createdAt: nowIso(), payload: deleted })
      })
    },
  },

  countries: {
    list: () => db.countries.filter((country) => !country.deletedAt && country.syncStatus !== 'shadowed').sortBy('countryName'),
    async save(country) {
      const record = touch({ ...country, id: country.id || createId(), createdAt: country.createdAt || nowIso(), deletedAt: null, revision: (country.revision || 0) + 1, syncStatus: 'pending' })
      await db.transaction('rw', db.countries, db.syncQueue, async () => {
        await db.countries.put(record)
        await db.syncQueue.add({ entity: 'countries', entityId: record.id, operation: 'upsert', createdAt: nowIso(), payload: record })
      })
      return record
    },
    async remove(id) {
      const country = await db.countries.get(id)
      if (!country) return
      const deleted = touch({ ...country, deletedAt: nowIso(), revision: (country.revision || 0) + 1 })
      deleted.syncStatus = 'pending'
      await db.transaction('rw', db.countries, db.syncQueue, async () => {
        await db.countries.put(deleted)
        await db.syncQueue.add({ entity: 'countries', entityId: id, operation: 'soft-delete', createdAt: nowIso(), payload: deleted })
      })
    },
  },

  records: {
    list: () => db.dailyRecords.filter((record) => !record.deletedAt).reverse().sortBy('recordDate'),
    forUser: async (userId) => (await db.dailyRecords.where('userId').equals(userId).filter((record) => !record.deletedAt).toArray()).sort((a, b) => b.recordDate.localeCompare(a.recordDate)),
    get: (id) => db.dailyRecords.get(id),
    async findByUserAndDate(userId, recordDate) {
      return db.dailyRecords.where('userId').equals(userId).filter((record) => !record.deletedAt && record.recordDate === recordDate).first()
    },
    async save(record) {
      const saved = await db.transaction('rw', db.dailyRecords, db.syncQueue, async () => {
        const existing = await db.dailyRecords.where('userId').equals(record.userId)
          .filter((item) => !item.deletedAt && item.recordDate === record.recordDate).first()
        if (existing && existing.id !== record.id) throw new Error('A record already exists for this user and date.')
        const nextRecord = touch({
          ...record,
          id: record.id || createId(),
          createdAt: record.createdAt || nowIso(),
          deletedAt: null,
          revision: (record.revision || 0) + 1,
          syncStatus: 'pending',
        })
        await db.dailyRecords.put(nextRecord)
        await db.syncQueue.add({ entity: 'dailyRecords', entityId: nextRecord.id, operation: 'upsert', createdAt: nowIso(), payload: nextRecord })
        return nextRecord
      })
      return saved
    },
    async remove(id) {
      const record = await db.dailyRecords.get(id)
      if (!record) return
      const deleted = touch({ ...record, deletedAt: nowIso(), revision: (record.revision || 0) + 1, syncStatus: 'pending' })
      await db.transaction('rw', db.dailyRecords, db.syncQueue, async () => {
        await db.dailyRecords.put(deleted)
        await db.syncQueue.add({ entity: 'dailyRecords', entityId: id, operation: 'soft-delete', createdAt: nowIso(), payload: deleted })
      })
    },
  },
}
