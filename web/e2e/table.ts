import type { Locator, Page } from '@playwright/test'
import { deckId, expect } from './fixtures'

/** Opens a matchup between two sample decks, dealt from `seed`. */
export async function openGame(page: Page, a: string, b: string, seed: number): Promise<Table> {
  const [idA, idB] = [await deckId(page, a), await deckId(page, b)]
  await page.goto(`/play?a=${idA}&b=${idB}&seed=${seed}`)
  const table = new Table(page, `matchup-${idA}-${idB}`)
  await expect(table.board).toBeVisible()
  return table
}

export class Table {
  readonly board: Locator
  /** The bottom hand belongs to whoever has to act. */
  readonly hand: Locator
  /** Every input the rules refuse shows up here. */
  readonly error: Locator
  readonly endTurn: Locator
  readonly menu: Locator

  constructor(readonly page: Page, private key: string) {
    this.board = page.locator('[data-board]')
    this.hand = this.board.locator('[data-zone$="-hand"]').last()
    this.error = page.getByRole('alert')
    this.endTurn = page.getByRole('button', { name: 'End turn' })
    this.menu = page.getByRole('menu')
  }

  card(name: string): Locator {
    return this.hand.getByRole('button', { name, exact: true }).first()
  }

  pokemon(name: string): Locator {
    return this.board.locator('[data-slot]').and(this.page.getByLabel(new RegExp(`^${name},`)))
  }

  /**
   * Everything the board shows, as text. Card art loads after the board, and
   * until then a card shows its print instead, so this waits for all of it.
   */
  async snapshot(): Promise<string> {
    await expect(this.board.locator('[data-uid]:not(:has(img))')).toHaveCount(0)
    return this.board.ariaSnapshot()
  }

  /** The saved game. It changes with every input the rules accept. */
  record(): Promise<string | null> {
    return this.page.evaluate(k => localStorage.getItem(k), this.key)
  }

  /** Drags like a person: past the drag threshold, then onto the target. */
  async drag(from: Locator, to: Locator) {
    const a = (await from.boundingBox())!
    const b = (await to.boundingBox())!
    const { mouse } = this.page
    await mouse.move(a.x + 12, a.y + a.height / 2)
    await mouse.down()
    await mouse.move(a.x + 30, a.y + a.height / 2 - 30, { steps: 3 })
    await mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 })
    await mouse.up()
  }
}
