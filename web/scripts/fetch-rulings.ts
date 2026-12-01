// Collects the Rulings Compendium (compendium.pokegym.net) rulings that may
// apply to the catalog, for auditing the simulator. From web/:
//
//   npx vite-node scripts/fetch-rulings.ts -- --dry-run   # what it would fetch
//   npx vite-node scripts/fetch-rulings.ts                # fetch, write the digest
//
// Categories are keyed by attack / ability / card *name*, and names get
// reused: a ruling in the digest applies only if its wording matches our
// card. Newer rulings replace older ones.
//
// The site is slow and its text isn't ours. Requests go one at a time with
// long pauses, a refusal (403, 429, a challenge page) stops the run, and
// everything stays in the gitignored scripts/.cache: don't commit ruling
// text, cite rulings by id and link. Only the extracted entries are kept, so
// a stopped run resumes where it was. --refresh refetches everything.

import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CatalogCard } from '../src/game/catalog/types'
import cardsJson from '../src/game/catalog/cards.json'
import { abilityKey, attackKey, textKey } from '../src/game/cards/effectKeys'
import { pending } from '../src/game/cards/pending'
import { CACHE, NoRetry, cacheKey, fetchPage, text } from './http'

const SITE = 'https://compendium.pokegym.net'
const SITEMAPS = ['category-sitemap.xml', 'category-sitemap2.xml']
const PAGES = join(CACHE, 'rulings')
const DIGEST = join(CACHE, 'rulings.md')
/** Stop after this many pages in a row fail: the site is down or struggling. */
const MAX_FAILURES = 3

/** Rules that aren't about one name. A parent category lists its children's rulings too. */
const GENERAL = [
  '2-meta-rulings', '7-gameplay', '3-attacks/attacks-in-general', '4-abilities/abilities-in-general',
  '5-trainers/trainers-in-general', '5-trainers/fossils-in-general', '6-energy/energy-cards-in-general',
  '1-errata/trainers-in-general-1-errata',
]

/** Endings WordPress or the editors add to a name's slug. */
const SUFFIX = /-(ability|attack|trainer|(\d-)?(errata|attacks|abilities|trainers|energy)|\d+)$/

const args = new Set(process.argv.slice(2))
const DRY_RUN = args.has('--dry-run')
const REFRESH = args.has('--refresh')

// ── fetching ────────────────────────────────────────────────────────────────

/** The site refused us: stop, and don't try to get round it. */
class Refused extends NoRetry {}

async function fetchSite(url: string): Promise<string> {
  const { status, body } = await fetchPage(url, {
    delayMs: 5_000, retries: 2, backoffMs: [30_000, 60_000], timeoutMs: 120_000,
    check: res => {
      if (res.status === 403 || res.status === 429 || res.headers.get('cf-mitigated')) {
        throw new Refused(`${url}: refused (HTTP ${res.status})`)
      }
      // A redirect could land on another category's rulings.
      if (res.url !== url) throw new NoRetry(`${url}: redirected to ${res.url}`)
    },
  })
  if (status !== 200) throw new Error(`${url}: HTTP ${status}`)
  return body
}

/** A value kept as JSON under its URL: only ever written after `make` succeeds. */
async function cached<T>(url: string, make: (body: string) => T): Promise<T> {
  mkdirSync(PAGES, { recursive: true })
  const file = join(PAGES, `${cacheKey(url)}.json`)
  if (!REFRESH && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as T
  const value = make(await fetchSite(url))
  writeFileSync(file, JSON.stringify(value))
  return value
}

function parseSitemap(xml: string): string[] {
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
  if (!urls.length) throw new Error('empty sitemap')
  return urls
}

// ── pages ───────────────────────────────────────────────────────────────────

interface Ruling { id: number; categories: string; question: string; answer: string; source: string }
interface RulingPage { rulings: Ruling[]; pages: number }

/** One page of a category. Two layouts: question and answer, or a single statement. */
export function parsePage(html: string): RulingPage {
  const start = html.indexOf('<main id="content"')
  const end = html.indexOf('</main>', start)
  if (start < 0 || end < 0) throw new Error('no <main>')
  const main = html.slice(start, end)
  const rulings = main.split(/<article id="post-/).slice(1).map((a): Ruling => {
    const id = Number(/^\d+/.exec(a)?.[0])
    const part = (re: RegExp) => text(re.exec(a)?.[1] ?? '')
    const answer = [...a.matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map(m => text(m[1])).join('\n')
    if (!id || !answer) throw new Error(`ruling ${id || '?'}: unknown layout`)
    return {
      id, answer,
      categories: part(/<div class="ruling-categories">([\s\S]*?)<\/div>/),
      question: part(/<dt>([\s\S]*?)<\/dt>/),
      source: part(/<div id="source">([\s\S]*?)<\/div>/).replace(/^Source:\s*/, ''),
    }
  })
  // Sitemaps only list categories that have rulings, so none means the layout changed.
  if (!rulings.length) throw new Error('no rulings on the page')
  const pages = Math.max(1, ...[...main.matchAll(/\/page\/(\d+)\//g)].map(m => Number(m[1])))
  return { rulings, pages }
}

// ── names ───────────────────────────────────────────────────────────────────

/** A name as WordPress makes slugs. */
export function slug(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '').trim().replace(/[\s-]+/g, '-')
}

interface Wanted { name: string; section: string; uses: string[] }

/** Every name to look up, with the card text it stands for. Pending effects are left out. */
function wantedNames(cards: CatalogCard[]): Wanted[] {
  const out = new Map<string, Wanted>()
  const want = (section: string, name: string, use: string) => {
    const key = `${section}/${name}`
    const w = out.get(key) ?? { name, section, uses: [] }
    if (!w.uses.includes(use)) w.uses.push(use)
    out.set(key, w)
  }
  for (const c of cards) {
    if (c.kind === 'pokemon') {
      const card = `${c.id} ${c.name}`
      want('1-errata', c.name, card)
      for (const a of c.attacks ?? []) {
        if (attackKey(c.id, a.name) in pending) continue
        const use = `${card}: [${a.cost.join(' ')}] ${a.name} ${a.damage} ${a.text}`
        want('1-errata', a.name, use)
        // Without text there is no effect to rule on.
        if (a.text) want('3-attacks', a.name, use)
      }
      for (const a of c.abilities ?? []) {
        if (abilityKey(c.id, a.name) in pending) continue
        want('1-errata', a.name, `${card}: ${a.name}. ${a.text}`)
        want('4-abilities', a.name, `${card}: ${a.name}. ${a.text}`)
      }
    } else if (c.text && !(textKey(c.id) in pending)) {
      const use = `${c.id} ${c.name} (${c.subtype}): ${c.text}`
      want('1-errata', c.name, use)
      want(c.kind === 'trainer' ? '5-trainers' : '6-energy', c.name, use)
    }
  }
  return [...out.values()]
}

interface Category { section: string; slug: string; url: string }

function matches(w: Wanted, c: Category): boolean {
  if (c.section !== w.section) return false
  const names = [slug(w.name), slug(w.name.replace(/\s*\(.*\)$/, ''))]
  return names.includes(c.slug) || names.includes(c.slug.replace(SUFFIX, ''))
}

// ── main ────────────────────────────────────────────────────────────────────

async function main() {
  const urls: string[] = []
  for (const name of SITEMAPS) urls.push(...await cached(`${SITE}/${name}`, parseSitemap))
  const categories = urls.flatMap((url): Category[] => {
    const m = /\/category\/([^/]+)\/([^/]+)\/$/.exec(url)
    return m ? [{ section: m[1], slug: m[2], url }] : []
  })
  console.log(`${urls.length} categories on the site`)

  const targets = new Map<string, { title: string; uses: Set<string> }>()
  for (const path of GENERAL) {
    const url = `${SITE}/category/${path}/`
    if (!urls.includes(url)) throw new Error(`general category is gone: ${url}`)
    targets.set(url, { title: `General: ${path}`, uses: new Set() })
  }
  const wanted = wantedNames(cardsJson as CatalogCard[])
  const unmatched: Wanted[] = []
  for (const w of wanted) {
    const found = categories.filter(c => matches(w, c))
    if (!found.length && w.section !== '1-errata') unmatched.push(w)
    for (const c of found) {
      const t = targets.get(c.url) ?? { title: `${c.section}: ${w.name}`, uses: new Set<string>() }
      for (const u of w.uses) t.uses.add(u)
      targets.set(c.url, t)
      if (DRY_RUN) console.log(`  ${w.section}: ${w.name} → ${c.slug}`)
    }
  }
  const lookedUp = wanted.filter(w => w.section !== '1-errata').length
  console.log(`${lookedUp} names looked up, ${unmatched.length} without a category`)
  console.log(`${targets.size} categories to read: at least that many pages`)
  if (DRY_RUN) {
    console.log(`No category: ${unmatched.map(w => w.name).join(', ')}`)
    return
  }

  const seen = new Map<number, string>()
  const failed: string[] = []
  const out: string[] = []
  let inARow = 0
  let done = 0
  for (const [url, { title, uses }] of targets) {
    const rulings: Ruling[] = []
    for (let page = 1, pages = 1; page <= pages; page++) {
      const pageUrl = page === 1 ? url : `${url}page/${page}/`
      try {
        const got = await cached(pageUrl, parsePage)
        rulings.push(...got.rulings)
        pages = Math.max(pages, got.pages)
        inARow = 0
      } catch (err) {
        if (err instanceof Refused) throw err
        console.error(`failed: ${pageUrl}: ${err instanceof Error ? err.message : String(err)}`)
        failed.push(pageUrl)
        // eslint-disable-next-line preserve-caught-error -- logged above, and ES2020 has no `cause`
        if (++inARow >= MAX_FAILURES) throw new Error(`${MAX_FAILURES} pages in a row failed: stopping`)
      }
    }
    out.push(`\n## ${title}\n${url}`, ...[...uses].map(u => `- ours: ${u}`))
    for (const r of rulings) {
      const first = seen.get(r.id)
      if (first !== undefined) {
        out.push(`\n### #${r.id} (see ${first})`)
        continue
      }
      seen.set(r.id, title)
      out.push(`\n### #${r.id} ${r.categories}`, ...(r.question ? [`Q: ${r.question}`] : []), `A: ${r.answer}`, `Source: ${r.source}`)
    }
    if (++done % 10 === 0) console.log(`  categories ${done}/${targets.size}`)
  }

  const head = [
    '# Rulings digest (local only: do not commit)',
    `${seen.size} rulings in ${targets.size} categories. ${lookedUp} names looked up, ${unmatched.length} without a category.`,
    ...(failed.length ? [`INCOMPLETE, failed pages: ${failed.join(' ')}`] : []),
  ]
  writeFileSync(DIGEST, [...head, ...out].join('\n') + '\n')
  console.log(`${seen.size} rulings → ${DIGEST}`)
  if (failed.length) {
    console.error(`${failed.length} pages failed: rerun to retry them`)
    process.exitCode = 1
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
