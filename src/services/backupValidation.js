const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const callingCodePattern = /^\+?[0-9]{1,5}$/
const moneyTextPattern = /^(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/
const backupSettingValidators = {
  applicationName: (value) => typeof value === 'string',
  dateFormat: (value) => ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'].includes(value),
}
const runtimeSettingKeys = new Set(['lastSuccessfulSync', 'backupRetry', 'backupError'])

const isTimestamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const isUuid = (value) => typeof value === 'string' && uuidPattern.test(value)
const isNonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

export function getRestorableBackupSettings(settings) {
  return settings.filter((setting) => Object.prototype.hasOwnProperty.call(backupSettingValidators, setting.key))
}

function centsFromText(value) {
  if (typeof value !== 'string' || !moneyTextPattern.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

function validateIdentity(item, label) {
  assert(isUuid(item.id), `${label} must have a valid UUID.`)
  assert(isTimestamp(item.createdAt), `${label} ${item.id} has an invalid createdAt.`)
  assert(isTimestamp(item.updatedAt), `${label} ${item.id} has an invalid updatedAt.`)
  assert(item.deletedAt === null || isTimestamp(item.deletedAt), `${label} ${item.id} has an invalid deletedAt.`)
  assert(isPositiveInteger(item.revision), `${label} ${item.id} has an invalid revision.`)
}

function validateOtpEntry(entry, recordId) {
  assert(entry && typeof entry === 'object' && !Array.isArray(entry), `Record ${recordId} has an invalid OTP entry.`)
  assert(isUuid(entry.id), `Record ${recordId} has an invalid OTP entry ID.`)
  assert(entry.countryId === null || isUuid(entry.countryId), `Record ${recordId} has an invalid OTP country ID.`)
  assert(typeof entry.countryName === 'string' && entry.countryName.trim(), `Record ${recordId} has no OTP country snapshot.`)
  assert(typeof entry.callingCode === 'string' && callingCodePattern.test(entry.callingCode), `Record ${recordId} has an invalid OTP calling code.`)
  assert(Number.isSafeInteger(entry.otpCount) && entry.otpCount >= 0 && entry.otpCount <= 2147483647, `Record ${recordId} has an invalid OTP count.`)
  assert(Number.isSafeInteger(entry.botFeeCents) && entry.botFeeCents >= 0, `Record ${recordId} has an invalid bot fee.`)
  assert(Number.isSafeInteger(entry.adminFeeCents) && entry.adminFeeCents >= 0, `Record ${recordId} has an invalid admin fee.`)
  assert(isNonnegativeInteger(entry.totalCostCents), `Record ${recordId} has an invalid OTP cost.`)
  assert(centsFromText(entry.botFee) === entry.botFeeCents, `Record ${recordId} has inconsistent bot fee values.`)
  assert(centsFromText(entry.adminFee) === entry.adminFeeCents, `Record ${recordId} has inconsistent admin fee values.`)
  assert(entry.totalCostCents === entry.otpCount * (entry.botFeeCents + entry.adminFeeCents), `Record ${recordId} has an inconsistent OTP total.`)
}

function validateRecord(record, userIds) {
  validateIdentity(record, 'Daily record')
  assert(isUuid(record.userId), `Daily record ${record.id} has an invalid user ID.`)
  if (userIds) assert(userIds.has(record.userId), `Daily record ${record.id} references a missing user.`)
  assert(typeof record.recordDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.recordDate)
    && new Date(`${record.recordDate}T00:00:00.000Z`).toISOString().slice(0, 10) === record.recordDate,
  `Daily record ${record.id} has an invalid date.`)

  for (const field of ['whatsappCreated', 'whatsappSold', 'telegramCreated', 'telegramSold']) {
    assert(isNonnegativeInteger(record[field]) && record[field] <= 2147483647, `Daily record ${record.id} has an invalid ${field}.`)
  }
  for (const field of [
    'whatsappPriceCents', 'telegramPriceCents', 'totalOtpCostCents',
    'whatsappRevenueCents', 'telegramRevenueCents', 'totalRevenueCents', 'totalCostCents',
  ]) {
    assert(isNonnegativeInteger(record[field]), `Daily record ${record.id} has an invalid ${field}.`)
  }
  assert(Number.isSafeInteger(record.totalProfitCents), `Daily record ${record.id} has an invalid totalProfitCents.`)
  assert(Array.isArray(record.otpEntries), `Daily record ${record.id} otpEntries must be an array.`)
  record.otpEntries.forEach((entry) => validateOtpEntry(entry, record.id))

  const otpCount = record.otpEntries.reduce((sum, entry) => sum + entry.otpCount, 0)
  const otpCost = record.otpEntries.reduce((sum, entry) => sum + entry.totalCostCents, 0)
  const whatsappRevenue = record.whatsappSold * record.whatsappPriceCents
  const telegramRevenue = record.telegramSold * record.telegramPriceCents
  assert(Number.isSafeInteger(otpCount) && otpCount === record.totalOtpCount, `Daily record ${record.id} has an inconsistent OTP count total.`)
  assert(Number.isSafeInteger(otpCost) && otpCost === record.totalOtpCostCents, `Daily record ${record.id} has an inconsistent OTP cost total.`)
  assert(Number.isSafeInteger(whatsappRevenue) && whatsappRevenue === record.whatsappRevenueCents, `Daily record ${record.id} has inconsistent WhatsApp revenue.`)
  assert(Number.isSafeInteger(telegramRevenue) && telegramRevenue === record.telegramRevenueCents, `Daily record ${record.id} has inconsistent Telegram revenue.`)
  assert(record.totalRevenueCents === whatsappRevenue + telegramRevenue, `Daily record ${record.id} has inconsistent total revenue.`)
  assert(record.totalCostCents === otpCost, `Daily record ${record.id} has inconsistent total cost.`)
  assert(record.totalProfitCents === record.totalRevenueCents - record.totalCostCents, `Daily record ${record.id} has inconsistent profit.`)
}

export function validateDailyRecord(record) {
  validateRecord(record, null)
  return record
}

export function validateBackup(backup) {
  assert(backup && typeof backup === 'object' && !Array.isArray(backup), 'Backup must be a JSON object.')
  assert(backup.application === 'Accountify', 'This is not an Accountify backup.')
  assert(backup.schemaVersion === 1, `Unsupported backup schema: ${backup.schemaVersion}`)
  assert(isTimestamp(backup.exportedAt), 'Backup has an invalid export timestamp.')
  for (const table of ['users', 'countries', 'dailyRecords', 'settings']) {
    assert(Array.isArray(backup[table]), `Backup field "${table}" must be an array.`)
  }

  const userIds = new Set()
  for (const user of backup.users) {
    assert(user && typeof user === 'object' && !Array.isArray(user), 'Backup contains an invalid user.')
    validateIdentity(user, 'User')
    assert(typeof user.name === 'string' && user.name.trim(), `User ${user.id} has an invalid name.`)
    assert(user.notes === undefined || user.notes === null || typeof user.notes === 'string', `User ${user.id} has invalid notes.`)
    assert(!userIds.has(user.id), `Backup contains duplicate user ID ${user.id}.`)
    userIds.add(user.id)
  }

  const countryIds = new Set()
  const countryNames = new Set()
  for (const country of backup.countries) {
    assert(country && typeof country === 'object' && !Array.isArray(country), 'Backup contains an invalid country.')
    validateIdentity(country, 'Country')
    assert(typeof country.countryName === 'string' && country.countryName.trim(), `Country ${country.id} has an invalid name.`)
    assert(typeof country.callingCode === 'string' && callingCodePattern.test(country.callingCode), `Country ${country.id} has an invalid calling code.`)
    assert(typeof country.isDefault === 'boolean', `Country ${country.id} has an invalid default flag.`)
    assert(!countryIds.has(country.id), `Backup contains duplicate country ID ${country.id}.`)
    assert(!countryNames.has(country.countryName), `Backup contains duplicate country name ${country.countryName}.`)
    countryIds.add(country.id)
    countryNames.add(country.countryName)
  }

  const recordIds = new Set()
  const activeDates = new Set()
  for (const record of backup.dailyRecords) {
    assert(record && typeof record === 'object' && !Array.isArray(record), 'Backup contains an invalid daily record.')
    validateRecord(record, userIds)
    assert(!recordIds.has(record.id), `Backup contains duplicate daily record ID ${record.id}.`)
    recordIds.add(record.id)
    if (!record.deletedAt) {
      const key = `${record.userId}:${record.recordDate}`
      assert(!activeDates.has(key), `Backup contains multiple active records for ${record.userId} on ${record.recordDate}.`)
      activeDates.add(key)
    }
  }

  const settingKeys = new Set()
  for (const setting of backup.settings) {
    assert(setting && typeof setting === 'object' && !Array.isArray(setting) && typeof setting.key === 'string', 'Backup contains an invalid setting.')
    assert(Object.prototype.hasOwnProperty.call(setting, 'value'), `Backup setting ${setting.key} has no value.`)
    const hasValidator = Object.prototype.hasOwnProperty.call(backupSettingValidators, setting.key)
    assert(hasValidator || runtimeSettingKeys.has(setting.key), `Backup contains unsupported setting ${setting.key}.`)
    if (hasValidator) assert(backupSettingValidators[setting.key](setting.value), `Backup setting ${setting.key} has an invalid value.`)
    assert(!settingKeys.has(setting.key), `Backup contains duplicate setting key ${setting.key}.`)
    settingKeys.add(setting.key)
  }
  return backup
}
