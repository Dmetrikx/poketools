export interface User {
  id: string
  email: string
  createdAt: string
}

export interface AuthState {
  user: User | null
  // Google sign-in is configured (always, outside development).
  google: boolean
  allowSignup: boolean
}
