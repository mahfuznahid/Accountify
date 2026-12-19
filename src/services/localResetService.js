const backupStatusKeys = ['lastSuccessfulSync', 'backupRetry', 'backupError']

export function createLocalResetService(database) {
  return {
    async reset() {
      return database.transaction(
        'rw',
        database.users,
        database.dailyRecords,
        database.countries,
        database.syncQueue,
        database.settings,
        async () => {
          const customCountries = await database.countries
            .filter((country) => country.isDefault === false)
            .toArray()
          const customCountryIds = new Set(customCountries.map((country) => country.id))
          const queue = await database.syncQueue.toArray()
          const queueEntriesToDelete = queue.filter((item) => (
            item.entity === 'users'
            || item.entity === 'dailyRecords'
            || (
              item.entity === 'countries'
              && (
                customCountryIds.has(item.entityId)
                || item.payload?.isDefault === false
              )
            )
          ))
          const defaultCountriesPreserved = await database.countries
            .filter((country) => country.isDefault === true)
            .count()
          const usersDeleted = await database.users.count()
          const dailyRecordsDeleted = await database.dailyRecords.count()

          await database.users.clear()
          await database.dailyRecords.clear()
          if (customCountryIds.size) {
            await database.countries.bulkDelete([...customCountryIds])
          }
          if (queueEntriesToDelete.length) {
            await database.syncQueue.bulkDelete(queueEntriesToDelete.map((item) => item.seq))
          }
          await database.settings.bulkDelete(backupStatusKeys)

          return {
            usersDeleted,
            dailyRecordsDeleted,
            customCountriesDeleted: customCountryIds.size,
            queueEntriesDeleted: queueEntriesToDelete.length,
            defaultCountriesPreserved,
          }
        },
      )
    },
  }
}
