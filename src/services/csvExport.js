export const createRecordsCsv = (records, users) => {
  const userNames = Object.fromEntries(users.map((user) => [user.id, user.name]))
  const headings = ['Date', 'User', 'OTP Count', 'OTP Cost', 'WhatsApp Created', 'WhatsApp Sold', 'WhatsApp Revenue', 'Telegram Created', 'Telegram Sold', 'Telegram Revenue', 'Total Revenue', 'Total Cost', 'Profit']
  const rows = records.map((record) => [
    record.recordDate, userNames[record.userId] || 'Unknown', record.totalOtpCount,
    (record.totalOtpCostCents / 100).toFixed(2), record.whatsappCreated, record.whatsappSold,
    (record.whatsappRevenueCents / 100).toFixed(2), record.telegramCreated, record.telegramSold,
    (record.telegramRevenueCents / 100).toFixed(2), (record.totalRevenueCents / 100).toFixed(2),
    (record.totalCostCents / 100).toFixed(2), (record.totalProfitCents / 100).toFixed(2),
  ])
  const quoteCell = (value, isUntrustedText = false) => {
    const text = String(value ?? '')
    const safeText = isUntrustedText && /^[\s\uFEFF]*[=+\-@]/u.test(text) ? `'${text}` : text
    return `"${safeText.replaceAll('"', '""')}"`
  }
  return [headings, ...rows]
    .map((row) => row.map((value, index) => quoteCell(value, index === 1)).join(','))
    .join('\n')
}
