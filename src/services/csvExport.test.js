import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordsCsv } from './csvExport.js'

const record = {
  recordDate: '2026-12-19',
  userId: 'owner-profile',
  totalOtpCount: 0,
  totalOtpCostCents: 0,
  whatsappCreated: 0,
  whatsappSold: 0,
  whatsappRevenueCents: 0,
  telegramCreated: 0,
  telegramSold: 0,
  telegramRevenueCents: 0,
  totalRevenueCents: 0,
  totalCostCents: 0,
  totalProfitCents: 0,
}

test('neutralizes formula-like user text before writing it to CSV', () => {
  const csv = createRecordsCsv([record], [{ id: record.userId, name: ' \t=HYPERLINK("https://example.invalid")' }])

  assert.match(csv, /"' \t=HYPERLINK\(""https:\/\/example\.invalid""\)"/)
})

test('neutralizes all spreadsheet formula prefixes in user names', () => {
  const prefixes = ['=1+1', '+1+1', '-1+1', '@SUM(A1:A2)']
  const users = prefixes.map((name, index) => ({ id: `user-${index}`, name }))
  const records = users.map((user) => ({ ...record, userId: user.id }))
  const csv = createRecordsCsv(records, users)

  for (const prefix of prefixes) assert.ok(csv.includes(`"'${prefix}"`))
})
