// Fetching (with an on-disk cache) and HTML-to-text helpers shared by the
// scripts that read other sites. Never runs in CI or at build time.

import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Gitignored. */
export const CACHE = join(dirname(fileURLToPath(import.meta.url)), '.cache')
const USER_AGENT = 'Mozilla/5.0 (compatible; deck-tool/1.0)'

// ── fetching ────────────────────────────────────────────────────────────────

export interface Page { status: number; body: string }

export interface FetchOptions {
  /** Wait before every request. */
  delayMs: number
  /** Extra attempts after a 5xx or a network error. */
  retries?: number
  /** Extra wait before retry n (the last one repeats). */
  backoffMs?: number[]
  timeoutMs?: number
  /** Looks at a response before it counts; throw NoRetry to give up at once. */
  check?: (res: Response) => void
}

/** An error that another attempt must not follow. */
export class NoRetry extends Error {}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export const cacheKey = (url: string) => createHash('sha1').update(url).digest('hex')

/** Fetches a page, without the cache. */
export async function fetchPage(url: string, o: FetchOptions): Promise<Page> {
  const retries = o.retries ?? 3
  const backoff = o.backoffMs ?? []
  for (let attempt = 0; ; attempt++) {
    if (attempt && backoff.length) await sleep(backoff[Math.min(attempt, backoff.length) - 1])
    await sleep(o.delayMs)
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        ...(o.timeoutMs ? { signal: AbortSignal.timeout(o.timeoutMs) } : {}),
      })
      o.check?.(res)
      const out = { status: res.status, body: await res.text() }
      if (res.status >= 500 && attempt < retries) continue
      return out
    } catch (err) {
      if (err instanceof NoRetry || attempt >= retries) throw err
    }
  }
}

/** Fetches a page through the cache, which keeps 200s and 404s. */
export async function get(url: string, o: FetchOptions & { refresh?: boolean }): Promise<Page> {
  mkdirSync(CACHE, { recursive: true })
  const file = join(CACHE, cacheKey(url))
  if (!o.refresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  const out = await fetchPage(url, o)
  if (out.status === 200 || out.status === 404) writeFileSync(file, JSON.stringify(out))
  return out
}

// ── html helpers ────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»' }

export function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
}

/** Text content of an HTML fragment: symbols as {G}, paragraphs as "\n", spaces collapsed. */
export function text(html: string): string {
  return tidy(decode(html.replace(/\s+/g, ' ').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\[\s*([GRWLPFDMCNY])\s*\]/g, '{$1}'))
}

export function tidy(s: string): string {
  return s
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .replace(/ +([.,)])/g, '$1')
    .replace(/\( +/g, '(')
    .trim()
}
