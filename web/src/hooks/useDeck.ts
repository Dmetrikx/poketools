import { useState, useEffect, useCallback } from 'react'
import { decksApi } from '@/api/decks'
import { cardsApi } from '@/api/cards'
import { misfiled } from '@/deck/section'
import type { Deck, CardEntry } from '@/types/deck'

export function useDeck(id: string) {
  const [deck, setDeck] = useState<Deck | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // The editor used to file every card it added as a Pokémon; move those
  // entries to their card's section, in the background.
  const repair = useCallback(async (data: Deck) => {
    const fixes = await misfiled(data.entries ?? [], cardId => cardsApi.get(cardId).then(c => c.category))
    for (const { entry, section } of fixes) {
      try {
        await decksApi.updateEntrySection(id, entry.id, section)
      } catch {
        continue // left for the next load
      }
      setDeck(prev => prev && {
        ...prev,
        entries: prev.entries.map(e => e.id === entry.id ? { ...e, section } : e),
      })
    }
  }, [id])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await decksApi.get(id)
      setDeck(data)
      repair(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setLoading(false)
    }
  }, [id, repair])

  useEffect(() => { load() }, [load])

  const addEntry = useCallback(async (entry: Omit<CardEntry, 'id' | 'deckId'>) => {
    const created = await decksApi.addEntry(id, entry)
    setDeck(prev => prev ? { ...prev, entries: [...(prev.entries ?? []), created] } : prev)
    return created
  }, [id])

  const updateEntry = useCallback(async (entryId: string, count: number) => {
    await decksApi.updateEntry(id, entryId, count)
    setDeck(prev => {
      if (!prev) return prev
      return {
        ...prev,
        entries: prev.entries.map(e => e.id === entryId ? { ...e, count } : e),
      }
    })
  }, [id])

  const deleteEntry = useCallback(async (entryId: string) => {
    await decksApi.deleteEntry(id, entryId)
    setDeck(prev => {
      if (!prev) return prev
      return { ...prev, entries: prev.entries.filter(e => e.id !== entryId) }
    })
  }, [id])

  const updateEntryArt = useCallback(async (entryId: string, imageUrl: string) => {
    await decksApi.updateEntryArt(id, entryId, imageUrl)
    setDeck(prev => {
      if (!prev) return prev
      return {
        ...prev,
        entries: prev.entries.map(e => e.id === entryId ? { ...e, imageUrl } : e),
      }
    })
  }, [id])

  return { deck, loading, error, reload: load, addEntry, updateEntry, updateEntryArt, deleteEntry }
}
