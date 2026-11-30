import { useCallback, useEffect, useState } from 'react'
import { api, currentRealm, readSession, writeSession } from './api'
import type { Session } from './api'
import type { User } from './types'

/** The signed-in user for the current portal (client or dispatch). Re-renders on login/logout. */
export function useSession() {
  const realm = currentRealm()
  const [session, setSession] = useState<Session | null>(() => readSession(realm))

  useEffect(() => {
    const sync = () => setSession(readSession(realm))
    window.addEventListener('meridian:session', sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('meridian:session', sync)
      window.removeEventListener('storage', sync)
    }
  }, [realm])

  const signIn = useCallback((s: Session) => writeSession(s, realm), [realm])
  const signOut = useCallback(async () => {
    try {
      await api('/api/auth/logout/', { method: 'POST' })
    } catch {
      /* already signed out server-side */
    }
    writeSession(null, realm)
  }, [realm])
  const updateUser = useCallback(
    (user: User) => {
      const current = readSession(realm)
      if (current) writeSession({ ...current, user }, realm)
    },
    [realm],
  )

  return { session, user: session?.user ?? null, signIn, signOut, updateUser }
}
