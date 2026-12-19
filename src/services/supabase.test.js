import assert from 'node:assert/strict'
import test from 'node:test'
import {
  claimOwnerSession,
  claimOwnerWithClient,
  createSupabaseClient,
  OFFLINE_OWNER_GRACE_MS,
  requestOwnerMagicLinkWithClient,
} from './supabase.js'

function createMemoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

test('creates a client with a valid URL and public key', () => {
  const result = createSupabaseClient('https://example.supabase.co', 'sb_publishable_test-key')
  assert.ok(result.client)
  assert.equal(result.error, null)
})

test('reports missing environment values without creating a client', () => {
  const result = createSupabaseClient('', '')
  assert.equal(result.client, null)
  assert.match(result.error, /VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY/)
})

test('rejects invalid URLs and service-role keys', () => {
  const invalidUrl = createSupabaseClient('not a URL', 'public-key')
  assert.equal(invalidUrl.client, null)
  assert.match(invalidUrl.error, /HTTP\(S\) URL/)

  const secretKey = createSupabaseClient('https://example.supabase.co', 'sb_secret_do-not-use')
  assert.equal(secretKey.client, null)
  assert.match(secretKey.error, /service-role\/secret key/)
})

test('rejects legacy JWT keys with the service_role claim', () => {
  const payload = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')
  const result = createSupabaseClient('https://example.supabase.co', `header.${payload}.signature`)
  assert.equal(result.client, null)
  assert.match(result.error, /service-role\/secret key/)
})

test('claims the owner only when the RPC explicitly returns true', async () => {
  const allowed = await claimOwnerWithClient({
    rpc: async (name) => {
      assert.equal(name, 'claim_accountify_owner')
      return { data: true, error: null }
    },
  })
  assert.deepEqual(allowed, { isOwner: true, error: null })

  const denied = await claimOwnerWithClient({
    rpc: async () => ({ data: null, error: new Error('This email is not configured as the Accountify owner') }),
  })
  assert.equal(denied.isOwner, false)
  assert.match(denied.error.message, /not configured/)
})

test('surfaces owner-claim RPC failures', async () => {
  const failure = new Error('Network unavailable')
  const result = await claimOwnerWithClient({
    rpc: async () => { throw failure },
  })
  assert.equal(result.isOwner, false)
  assert.equal(result.error, failure)
})

test('stores a timestamped assertion after a live owner check and permits bounded offline access', async () => {
  const now = 1_800_000_000_000
  const storage = createMemoryStorage()
  const session = { user: { id: 'owner-id' } }
  const liveClient = { rpc: async () => ({ data: true, error: null }) }
  const offlineClient = { rpc: async () => ({ data: null, error: new Error('Offline') }) }

  const liveResult = await claimOwnerSession(session, {
    client: liveClient, storage, isOnline: () => true, now: () => now,
  })
  assert.equal(liveResult.isOwner, true)
  assert.deepEqual(JSON.parse(storage.getItem('accountify.verified-owner-id')), {
    userId: 'owner-id',
    verifiedAt: now,
  })

  const offlineResult = await claimOwnerSession(session, {
    client: offlineClient, storage, isOnline: () => false, now: () => now + OFFLINE_OWNER_GRACE_MS,
  })
  assert.deepEqual(offlineResult, { isOwner: true, error: null, offline: true })
})

test('rejects expired or legacy offline owner assertions', async () => {
  const now = 1_800_000_000_000
  const session = { user: { id: 'owner-id' } }
  const offlineClient = { rpc: async () => ({ data: null, error: new Error('Offline') }) }
  const expiredStorage = createMemoryStorage({
    'accountify.verified-owner-id': JSON.stringify({ userId: 'owner-id', verifiedAt: now - OFFLINE_OWNER_GRACE_MS - 1 }),
  })

  const expired = await claimOwnerSession(session, {
    client: offlineClient, storage: expiredStorage, isOnline: () => false, now: () => now,
  })
  assert.equal(expired.isOwner, false)
  assert.equal(expiredStorage.getItem('accountify.verified-owner-id'), null)

  const legacyStorage = createMemoryStorage({ 'accountify.verified-owner-id': 'owner-id' })
  const legacy = await claimOwnerSession(session, {
    client: offlineClient, storage: legacyStorage, isOnline: () => false, now: () => now,
  })
  assert.equal(legacy.isOwner, false)
  assert.equal(legacyStorage.getItem('accountify.verified-owner-id'), null)
})

test('clears cached owner authorization after a live owner check is denied', async () => {
  const storage = createMemoryStorage({
    'accountify.verified-owner-id': JSON.stringify({ userId: 'owner-id', verifiedAt: 1_800_000_000_000 }),
  })
  const result = await claimOwnerSession({ user: { id: 'owner-id' } }, {
    client: { rpc: async () => ({ data: false, error: null }) },
    storage,
    isOnline: () => true,
  })

  assert.equal(result.isOwner, false)
  assert.equal(storage.getItem('accountify.verified-owner-id'), null)
})

test('does not use offline authorization to override an explicit owner denial', async () => {
  const storage = createMemoryStorage({
    'accountify.verified-owner-id': JSON.stringify({ userId: 'owner-id', verifiedAt: 1_800_000_000_000 }),
  })
  const result = await claimOwnerSession({ user: { id: 'owner-id' } }, {
    client: { rpc: async () => ({ data: false, error: null }) },
    storage,
    isOnline: () => false,
  })

  assert.equal(result.isOwner, false)
  assert.equal(storage.getItem('accountify.verified-owner-id'), null)
})

test('requests an email magic link with the app redirect URL', async () => {
  let request
  await requestOwnerMagicLinkWithClient({
    auth: {
      signInWithOtp: async (options) => {
        request = options
        return { error: null }
      },
    },
  }, ' owner@example.com ', 'http://localhost:5173')

  assert.deepEqual(request, {
    email: 'owner@example.com',
    options: {
      emailRedirectTo: 'http://localhost:5173',
      shouldCreateUser: true,
    },
  })
})

test('surfaces magic-link request failures', async () => {
  const failure = new Error('Email provider unavailable')
  await assert.rejects(() => requestOwnerMagicLinkWithClient({
    auth: { signInWithOtp: async () => ({ error: failure }) },
  }, 'owner@example.com', 'http://localhost:5173'), failure)
})
