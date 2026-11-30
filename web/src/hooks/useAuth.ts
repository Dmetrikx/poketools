import { useCallback, useEffect, useState } from 'react'
import { authApi } from '@/api/auth'
import { UNAUTHORIZED_EVENT } from '@/api/client'
import type { User } from '@/types/auth'

const DEV_RETRY_MS = 1000

// Loads the session once on mount, and drops back to logged-out whenever any
// API call comes back 401 (e.g. the session expired mid-use). In development
// it keeps trying until the API answers: Vite is up before the Go server has
// finished building, and giving up would show the login page.
export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [allowSignup, setAllowSignup] = useState(false)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined

    const load = async () => {
      try {
        const s = await authApi.me()
        if (cancelled) return
        setUser(s.user)
        setAllowSignup(s.allowSignup)
      } catch {
        if (cancelled) return
        if (import.meta.env.DEV) {
          retry = setTimeout(load, DEV_RETRY_MS)
          return
        }
        setUser(null)
      }
      setChecking(false)
    }
    load()

    const onUnauthorized = () => setUser(null)
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => {
      cancelled = true
      clearTimeout(retry)
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    }
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const { user } = await authApi.login({ email, password })
    setUser(user)
  }, [])

  const signup = useCallback(async (email: string, password: string) => {
    const { user } = await authApi.signup({ email, password })
    setUser(user)
  }, [])

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => undefined)
    setUser(null)
  }, [])

  return { user, allowSignup, checking, login, signup, logout }
}
