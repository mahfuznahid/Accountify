import test from 'node:test'
import assert from 'node:assert/strict'
import { getRestorableBackupSettings, validateBackup } from './backupValidation.js'

const userId = 'c7a25023-fb8c-4956-97f6-59f9d8382a01'
const recordId = 'fdd9e5e8-863a-49e9-9b67-a498cd81dd30'
const entryId = 'ed3dbf27-24d2-48a5-a67d-042cc150881a'
const countryId = '82bcfb59-8e38-42cc-82c7-e9f5601b4c29'

function validBackup() {
  return {
    application: 'Accountify',
    schemaVersion: 1,
    exportedAt: '2026-12-19T10:00:00.000Z',
    users: [{
      id: userId, name: 'Owner profile', notes: '', revision: 1,
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
      deletedAt: null,
    }],
    countries: [{
      id: countryId, countryName: 'Ecuador', callingCode: '+593', isDefault: true,
      revision: 1, createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z', deletedAt: null,
    }],
    dailyRecords: [{
      id: recordId, userId, recordDate: '2026-12-19', revision: 1,
      whatsappCreated: 0, whatsappSold: 1, whatsappPriceCents: 100,
      whatsappRevenueCents: 100,
      telegramCreated: 0, telegramSold: 0, telegramPriceCents: 0,
      telegramRevenueCents: 0,
      totalOtpCount: 2, totalOtpCostCents: 30,
      totalRevenueCents: 100, totalCostCents: 30, totalProfitCents: 70,
      otpEntries: [{
        id: entryId, countryId, countryName: 'Ecuador', callingCode: '+593',
        otpCount: 2, botFee: '0.10', botFeeCents: 10,
        adminFee: '0.05', adminFeeCents: 5, totalCostCents: 30,
      }],
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
      deletedAt: null,
    }],
    settings: [],
  }
}

test('accepts a structurally valid financial backup', () => {
  assert.equal(validateBackup(validBackup()).dailyRecords.length, 1)
})

test('rejects inconsistent derived financial totals', () => {
  const backup = validBackup()
  backup.dailyRecords[0].totalProfitCents = 99
  assert.throws(() => validateBackup(backup), /inconsistent profit/)
})

test('rejects malformed OTP entry snapshots', () => {
  const backup = validBackup()
  backup.dailyRecords[0].otpEntries = {}
  assert.throws(() => validateBackup(backup), /otpEntries must be an array/)
})

test('rejects duplicate active user/date records but permits an archived tombstone', () => {
  const backup = validBackup()
  const tombstone = structuredClone(backup.dailyRecords[0])
  tombstone.id = '0b2c038a-73e4-4a14-99ee-55d8f16e08d1'
  tombstone.deletedAt = '2026-12-19T11:00:00.000Z'
  backup.dailyRecords.push(tombstone)
  assert.equal(validateBackup(backup).dailyRecords.length, 2)

  const duplicate = structuredClone(backup.dailyRecords[0])
  duplicate.id = 'c5d54d4d-bcc4-4741-9e8d-43bd5746c85b'
  backup.dailyRecords.push(duplicate)
  assert.throws(() => validateBackup(backup), /multiple active records/)
})

test('rejects records referencing a missing user', () => {
  const backup = validBackup()
  backup.dailyRecords[0].userId = 'a0e25dde-6f7a-4b9b-998c-83fb9dd591f0'
  assert.throws(() => validateBackup(backup), /references a missing user/)
})

test('only allows supported user preferences and ignores legacy sync metadata during restore', () => {
  const backup = validBackup()
  backup.settings = [
    { key: 'applicationName', value: 'My Accountify' },
    { key: 'dateFormat', value: 'DD/MM/YYYY' },
    { key: 'backupRetry', value: { retryAt: '2099-01-01T00:00:00.000Z' } },
    { key: 'backupError', value: 'old error' },
  ]

  const validated = validateBackup(backup)
  assert.deepEqual(getRestorableBackupSettings(validated.settings), backup.settings.slice(0, 2))
})

test('rejects unsupported settings and invalid preference values', () => {
  const unsupported = validBackup()
  unsupported.settings = [{ key: 'syncEnabled', value: true }]
  assert.throws(() => validateBackup(unsupported), /unsupported setting syncEnabled/)

  const invalidDateFormat = validBackup()
  invalidDateFormat.settings = [{ key: 'dateFormat', value: 'YYYY/MM/DD' }]
  assert.throws(() => validateBackup(invalidDateFormat), /dateFormat has an invalid value/)
})
