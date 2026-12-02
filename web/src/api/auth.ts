import { api } from './client'
import type { AuthState } from '@/types/auth'

// Signing in is a full-page redirect through /api/auth/google/login (see
// LoginPage), not a fetch.
export const authApi = {
  me: () => api.get<AuthState>('/auth/me'),
  logout: () => api.post<void>('/auth/logout'),
}
