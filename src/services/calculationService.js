export const toCents = (value) => {
  if (value === '' || value === null || value === undefined) return null
  const normalized = String(value).trim()
  if (!/^\d*(\.\d{0,2})?$/.test(normalized)) return null
  const [whole = '0', fraction = ''] = normalized.split('.')
  return Number(whole || '0') * 100 + Number((fraction + '00').slice(0, 2))
}

export const formatMoney = (cents = 0) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((cents || 0) / 100)

export const calculateOtpEntry = (entry) => {
  const otpCount = Number(entry.otpCount)
  const botFeeCents = toCents(entry.botFee)
  const adminFeeCents = toCents(entry.adminFee)
  if (!Number.isInteger(otpCount) || otpCount < 0 || botFeeCents === null || adminFeeCents === null) {
    return { ...entry, totalCostCents: null, valid: false }
  }
  return {
    ...entry,
    otpCount,
    totalCostCents: otpCount * (botFeeCents + adminFeeCents),
    valid: true,
  }
}

export const calculateRecord = (record) => {
  const otpEntries = (record.otpEntries || []).map(calculateOtpEntry)
  const totalOtpCostCents = otpEntries.reduce((sum, entry) => sum + (entry.totalCostCents || 0), 0)
  const totalOtpCount = otpEntries.reduce((sum, entry) => sum + (entry.otpCount || 0), 0)
  const whatsappSold = Number(record.whatsappSold || 0)
  const telegramSold = Number(record.telegramSold || 0)
  const whatsappPriceCents = toCents(record.whatsappPrice) ?? 0
  const telegramPriceCents = toCents(record.telegramPrice) ?? 0
  const whatsappRevenueCents = whatsappSold * whatsappPriceCents
  const telegramRevenueCents = telegramSold * telegramPriceCents
  const totalRevenueCents = whatsappRevenueCents + telegramRevenueCents
  const totalCostCents = totalOtpCostCents
  return {
    ...record,
    otpEntries,
    totalOtpCount,
    totalOtpCostCents,
    whatsappRevenueCents,
    telegramRevenueCents,
    totalRevenueCents,
    totalCostCents,
    totalProfitCents: totalRevenueCents - totalCostCents,
  }
}

