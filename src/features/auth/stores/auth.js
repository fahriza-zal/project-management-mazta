import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import { apolloClient } from '@/shared/graphql/apolloClient'
import { LOGIN, LOGOUT, CHANGE_PASSWORD, REGISTER_DEVICE } from '@/features/auth/graphql'
import { getFcmToken } from '@/shared/firebase/messaging'

const APP_NAME = 'Project Management'

const TOKEN_KEY = 'pm_token'
const PROFILE_KEY = 'pm_profile'

/**
 * Auth store — backed by the real GraphQL gateway (API_GATEWAY).
 * Only active staff employees are allowed to sign in.
 */
export const useAuthStore = defineStore('auth', () => {
  const token = ref(localStorage.getItem(TOKEN_KEY) || '')
  const user = ref(null) // raw `user` from the API
  const employee = ref(null) // raw `employee` from the API

  const isAuthenticated = computed(() => !!token.value)

  /**
   * Set of operation names the signed-in user is allowed to call, from
   * `user.userPermissions` (each entry is a GraphQL operation, e.g. `listProject`).
   * Used for O(1) lookups in `can()`.
   */
  const permissionSet = computed(() => new Set(user.value?.userPermissions || []))

  /**
   * Whether the user may perform an operation. Frontend gating is UX only —
   * the API still enforces access — so this just hides what the user can't use.
   * @param {string|string[]} perm Operation name, or a list (true if ANY match).
   */
  function can(perm) {
    if (user.value?.isSuperuser) return true
    if (Array.isArray(perm)) return perm.some((p) => permissionSet.value.has(p))
    return permissionSet.value.has(perm)
  }

  /**
   * Permission groups of the signed-in user, from `employee.user.groups`
   * ([{ id, name }]). Requested at login, so sessions from before this field was
   * added have none until the user signs in again.
   */
  const groups = computed(() => employee.value?.user?.groups ?? [])

  /** Whether the user belongs to the permission group with this name (case-insensitive). */
  function inGroup(groupName) {
    const target = String(groupName).trim().toLowerCase()
    return groups.value.some(
      (g) =>
        String(g.name ?? '')
          .trim()
          .toLowerCase() === target,
    )
  }

  /** Normalized view of the signed-in account for the UI. */
  const profile = computed(() => {
    if (!user.value) return null
    return {
      id: user.value.id,
      username: user.value.username,
      name: employee.value?.fullName || user.value.username,
      image: employee.value?.image || '',
      role:
        employee.value?.level?.name ||
        (user.value.isSuperuser ? 'Super Admin' : user.value.isStaff ? 'Staff' : 'Member'),
      units: employee.value?.units || [],
      isSuperuser: user.value.isSuperuser,
    }
  })

  function persist() {
    localStorage.setItem(TOKEN_KEY, token.value)
    localStorage.setItem(
      PROFILE_KEY,
      JSON.stringify({ user: user.value, employee: employee.value }),
    )
  }

  /**
   * Sign in with username/password.
   * @throws Error with a user-friendly message on failure.
   */
  async function login(payload) {
    let result
    try {
      result = await apolloClient.mutate({
        mutation: LOGIN,
        variables: payload,
        fetchPolicy: 'no-cache',
      })
    } catch (err) {
      const gqlMessage = err?.graphQLErrors?.[0]?.message
      throw new Error(gqlMessage || 'Tidak dapat terhubung ke server. Coba lagi.')
    }

    const data = result?.data?.login?.data
    if (!data?.token || !data?.user) {
      throw new Error('Username atau password salah.')
    }

    // Only active accounts may sign in.
    if (!data.user.isActive) {
      throw new Error('Akun Anda tidak aktif. Hubungi administrator.')
    }
    // Staff may access the app; a superadmin gets in too even without a linked
    // employee record (`employee` is null for superusers).
    if (!data.user.isStaff && !data.user.isSuperuser) {
      throw new Error('Anda tidak memiliki akses ke aplikasi ini.')
    }

    token.value = data.token
    user.value = data.user
    employee.value = data.employee
    persist()
    return profile.value
  }

  /**
   * Register this browser for push notifications. Best-effort and fire-and-forget:
   * push is optional, so a missing token (unsupported browser or declined
   * permission) or any error is swallowed and never blocks sign-in. When the user
   * denies permission `getFcmToken()` resolves null and we skip the mutation
   * entirely. Must run after `login()` has persisted the token (the Apollo auth
   * link reads it from storage).
   */
  async function registerDevice() {
    try {
      const fcmToken = await getFcmToken()
      if (!fcmToken) return null // unsupported / permission denied → skip
      const result = await apolloClient.mutate({
        mutation: REGISTER_DEVICE,
        variables: {
          input: {
            appName: APP_NAME,
            fcmToken,
            notificationEnabled: true,
            platform: 'WEB',
          },
        },
        fetchPolicy: 'no-cache',
      })
      return result?.data?.registerDevice?.data || null
    } catch {
      return null
    }
  }

  /** Restore session from localStorage (called by the router guard). */
  function hydrate() {
    if (!token.value || user.value) return
    try {
      const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null')
      if (saved) {
        user.value = saved.user
        employee.value = saved.employee
      }
    } catch {
      // Corrupted storage — force a fresh login.
      logout()
    }
  }

  /** Wipe the persisted session from storage. */
  function clearStorage() {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(PROFILE_KEY)
  }

  /**
   * Sign out. Clears the in-memory session synchronously (so the router guard
   * sees us as signed out immediately and doesn't bounce back), then tells the
   * server to invalidate the token — carrying the token explicitly in the header
   * since `authLink` reads it from storage, which we keep until logout succeeds.
   * Persisted storage is only wiped once the server confirms the logout.
   */
  function logout() {
    const bearer = token.value
    token.value = ''
    user.value = null
    employee.value = null

    if (bearer) {
      apolloClient
        .mutate({
          mutation: LOGOUT,
          fetchPolicy: 'no-cache',
          context: { headers: { Authorization: `Bearer ${bearer}` } },
        })
        .then(() => clearStorage())
        .catch(() => {
          // Server logout failed — keep storage so the session can be retried/restored.
        })
    } else {
      clearStorage()
    }
    // Drop any cached data so it can't leak to the next account signing in.
    apolloClient.clearStore().catch(() => {})
  }

  /**
   * Wipe the session immediately, without calling the server. Used when the
   * gateway rejects our token (expired/invalid): the token is already useless so
   * there's nothing to invalidate server-side, and unlike `logout()` we must NOT
   * keep storage on a failed server call — we always clear it here so the app
   * can't bounce back as "authenticated". Called by the Apollo error link.
   */
  function clearSession() {
    token.value = ''
    user.value = null
    employee.value = null
    clearStorage()
    apolloClient.clearStore().catch(() => {})
  }

  /**
   * Change the signed-in user's password. The mutation runs authenticated with
   * the current token; on success the API returns a fresh session (token + user +
   * employee) — the old token is invalidated. We re-seat the store with that new
   * session, exactly like a fresh login, so the user stays signed in seamlessly.
   * @param {{ oldPassword: string, newPassword: string }} input
   * @throws Error with a user-friendly message on failure.
   */
  async function changePassword(input) {
    let result
    try {
      result = await apolloClient.mutate({
        mutation: CHANGE_PASSWORD,
        variables: { input },
        fetchPolicy: 'no-cache',
      })
    } catch (err) {
      const gqlMessage = err?.graphQLErrors?.[0]?.message
      throw new Error(gqlMessage || 'Gagal mengubah password. Coba lagi.')
    }

    const data = result?.data?.changePassword?.data
    if (!data?.token) {
      throw new Error('Gagal mengubah password. Coba lagi.')
    }

    // Re-seat the session with the fresh token (and refreshed user/employee if
    // returned), same as login — keeps the user signed in with the new token.
    token.value = data.token
    if (data.user) user.value = data.user
    if (data.employee) employee.value = data.employee
    persist()
    return profile.value
  }

  return {
    token,
    user,
    employee,
    profile,
    isAuthenticated,
    can,
    groups,
    inGroup,
    login,
    registerDevice,
    hydrate,
    logout,
    clearSession,
    changePassword,
  }
})
