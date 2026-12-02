import { useEffect, useState } from 'react'
import { useTitle } from '@/hooks/useTitle'
import styles from './LoginPage.module.css'

interface Props {
  // Google sign-in is configured on the server (always, outside development).
  google: boolean
  allowSignup: boolean
}

// Why the last sign-in didn't work: the server's callback redirects to
// /?login={reason} on failure.
const FAILURES: Record<string, string> = {
  cancelled: 'Sign-in was cancelled.',
  expired: 'That sign-in expired. Try again.',
  closed: 'New accounts are closed. Only existing accounts can sign in.',
  unverified: "Google hasn't verified that account's email address.",
  taken: 'That email belongs to an account linked to another Google account.',
  failed: "Couldn't sign in with Google. Try again.",
}

// The current URL without ?login=.
function currentPath(): string {
  const url = new URL(window.location.href)
  url.searchParams.delete('login')
  return url.pathname + url.search + url.hash
}

function readFailure(): string | null {
  const reason = new URLSearchParams(window.location.search).get('login')
  return reason === null ? null : (FAILURES[reason] ?? FAILURES.failed)
}

export default function LoginPage({ google, allowSignup }: Props) {
  useTitle('Sign in')
  const [failure] = useState(readFailure)

  // Drop ?login= so a reload doesn't repeat the message.
  useEffect(() => {
    if (failure !== null) window.history.replaceState(window.history.state, '', currentPath())
  }, [failure])

  // Back to this URL afterwards: the login page renders in place of any route.
  const href = `/api/auth/google/login?next=${encodeURIComponent(currentPath())}`

  return (
    <div className={styles.wrap}>
      <div className={styles.card}>
        <h1 className={styles.title}>Poketools</h1>
        <p className={styles.subtitle}>Sign in to import decks and play them against each other.</p>
        {google ? (
          <a className={styles.google} href={href}>
            <GoogleLogo />
            Continue with Google
          </a>
        ) : (
          <p className={styles.error}>
            Google sign-in isn't configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
          </p>
        )}
        {failure && <p className={styles.error} role="alert">{failure}</p>}
        {!allowSignup && <p className={styles.note}>New accounts are closed. Existing accounts can still sign in.</p>}
      </div>
    </div>
  )
}

function GoogleLogo() {
  return (
    <svg className={styles.logo} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
