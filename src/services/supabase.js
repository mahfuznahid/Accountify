import { createClient } from '@supabase/supabase-js'

function isServiceRoleKey(key) {
  if (key.startsWith('sb_secret_')) return true

  const payload = key.split('.')[1]
  if (!payload) return false

  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const paddedBase64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
    return JSON.parse(globalThis.atob(paddedBase64)).role === 'service_role'
  } catch {
    return false
  }
}

export function createSupabaseClient(url, anonKey) {
  const normalizedUrl = typeof url === 'string' ? url.trim() : ''
  const normalizedKey = typeof anonKey === 'string' ? anonKey.trim() : ''
  const missingVariables = [
    !normalizedUrl && 'VITE_SUPABASE_URL',
    !normalizedKey && 'VITE_SUPABASE_ANON_KEY',
  ].filter(Boolean)
  if (missingVariables.length) {
    return { client: null, error: `Missing ${missingVariables.join(' and ')} in .env.local.` }
  }
  if (/\s/.test(normalizedKey)) {
    return { client: null, error: 'VITE_SUPABASE_ANON_KEY must not contain whitespace.' }
  }
  if (isServiceRoleKey(normalizedKey)) {
    return {
      client: null,
      error: 'A Supabase service-role/secret key cannot be used in frontend code. Use the public anon/publishable key.',
    }
  }

  let parsedUrl
  try {
    parsedUrl = new URL(normalizedUrl)
  } catch {
    return { client: null, error: 'VITE_SUPABASE_URL must be a valid HTTP(S) URL.' }
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol) || !parsedUrl.hostname) {
    return { client: null, error: 'VITE_SUPABASE_URL must be a valid HTTP(S) URL.' }
  }

  try {
    const client = createClient(normalizedUrl, normalizedKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
    return { client, error: null }
  } catch (error) {
    return { client: null, error: `Supabase configuration is invalid: ${error.message}` }
  }
}

const configuredClient = createSupabaseClient(
  import.meta.env?.VITE_SUPABASE_URL,
  import.meta.env?.VITE_SUPABASE_ANON_KEY,
)
const verifiedOwnerStorageKey = 'accountify.verified-owner-id'
export const OFFLINE_OWNER_GRACE_MS = 7 * 24 * 60 * 60 * 1000

export const isCloudConfigured = Boolean(configuredClient.client)
export const supabase = configuredClient.client
export const supabaseConfigurationError = configuredClient.error

export async function sendOwnerMagicLink(email) {
  if (!supabase) throw new Error('Configure Supabase URL and anon key first.')
  return requestOwnerMagicLinkWithClient(supabase, email, window.location.origin)
}

export async function requestOwnerMagicLinkWithClient(client, email, redirectUrl) {
  const { error } = await client.auth.signInWithOtp({
    email: email.trim(),
    options: {
      emailRedirectTo: redirectUrl,
      shouldCreateUser: true,
    },
  })
  if (error) throw error
}

export async function verifyOwnerSession() {
  if (!supabase) return { session: null, isOwner: false, error: null }
  const { data: { session }, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  if (!session) return { session: null, isOwner: false, error: null }
  const result = await claimOwnerSession(session)
  return { session, ...result }
}

function isNetworkFailure(error) {
  if (!error) return false
  if (error instanceof TypeError || error.name === 'AbortError') return true
  return /network|offline|fetch|connection|load failed/i.test(error.message || '')
}

export async function claimOwnerSession(session, options = {}) {
  const client = options.client || supabase
  const isOnline = options.isOnline || (() => globalThis.navigator?.onLine !== false)
  const now = options.now || Date.now
  if (!client || !session?.user?.id) return { isOwner: false, error: null }
  const result = await claimOwnerWithClient(client)
  if (result.isOwner) {
    try {
      const storage = Object.prototype.hasOwnProperty.call(options, 'storage')
        ? options.storage
        : globalThis.localStorage
      storage?.setItem(verifiedOwnerStorageKey, JSON.stringify({
        userId: session.user.id,
        verifiedAt: now(),
      }))
    } catch {
      // The live Supabase session remains usable if browser storage is unavailable.
    }
    return result
  }

  if (!isOnline() && isNetworkFailure(result.error)) {
    try {
      const storage = Object.prototype.hasOwnProperty.call(options, 'storage')
        ? options.storage
        : globalThis.localStorage
      let assertion
      try {
        assertion = JSON.parse(storage?.getItem(verifiedOwnerStorageKey) || 'null')
      } catch {
        assertion = null
      }
      const currentTime = now()
      if (assertion?.userId === session.user.id
        && Number.isSafeInteger(assertion.verifiedAt)
        && currentTime >= assertion.verifiedAt
        && currentTime - assertion.verifiedAt <= OFFLINE_OWNER_GRACE_MS) {
        return { isOwner: true, error: null, offline: true }
      }
      storage?.removeItem(verifiedOwnerStorageKey)
    } catch {
      // Without a cached owner assertion, offline access is denied.
    }
  }
  try {
    const storage = Object.prototype.hasOwnProperty.call(options, 'storage')
      ? options.storage
      : globalThis.localStorage
    storage?.removeItem(verifiedOwnerStorageKey)
  } catch {
    // The live owner check still fails closed when stale storage cannot be cleared.
  }
  return result
}

export async function claimOwnerWithClient(client) {
  try {
    const { data, error } = await client.rpc('claim_accountify_owner')
    return { isOwner: !error && data === true, error }
  } catch (error) {
    return { isOwner: false, error }
  }
}

export async function signOutOwner() {
  if (!supabase) throw new Error('Supabase is not configured.')
  const { error } = await supabase.auth.signOut()
  if (error) throw error
  try {
    globalThis.localStorage?.removeItem(verifiedOwnerStorageKey)
  } catch {
    // Supabase sign-out has succeeded even if local cache cleanup is unavailable.
  }
}

