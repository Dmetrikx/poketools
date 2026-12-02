import { useEffect } from 'react'

const APP = 'Poketools'

/** Sets the tab title to "{title} · Poketools" while the component is mounted. */
export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return
    document.title = `${title} · ${APP}`
    return () => { document.title = APP }
  }, [title])
}
