/**
 * App-wide settings (app_settings key-value table).
 * AI content language: the target language for all agent output
 * (scripts, extraction, storyboards, prompts).
 * Layering rule: this module depends only on db and must never import agents/*
 * (agents/context.ts imports this module).
 *
 * Note: the API is deliberately synchronous (better-sqlite3 .get()/.run()) so that
 * buildAgentRequestContext in agents/context.ts can call it directly.
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export const CONTENT_LANGUAGES = ['zh', 'en', 'ja', 'ko'] as const
export type ContentLanguage = typeof CONTENT_LANGUAGES[number]

const CONTENT_LANGUAGE_KEY = 'content_language'

function isContentLanguage(v: unknown): v is ContentLanguage {
  return typeof v === 'string' && (CONTENT_LANGUAGES as readonly string[]).includes(v)
}

/** Read the global content language; falls back to 'en' when unset or invalid */
export function getContentLanguage(): ContentLanguage {
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, CONTENT_LANGUAGE_KEY))
    .get()
  return isContentLanguage(row?.value) ? row.value : 'en'
}

/** Write the global content language (upsert) */
export function setContentLanguage(lang: ContentLanguage): ContentLanguage {
  if (!isContentLanguage(lang)) throw new Error(`Invalid content language: ${lang}`)
  db.insert(schema.appSettings)
    .values({ key: CONTENT_LANGUAGE_KEY, value: lang, updatedAt: now() })
    .onConflictDoUpdate({
      target: schema.appSettings.key,
      set: { value: lang, updatedAt: now() },
    })
    .run()
  return lang
}

const TOURS_SEEN_KEY = 'tours_seen'
const MAX_TOURS_SEEN = 64

function sanitizeTourIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return []
  return [...new Set(ids.filter(v => typeof v === 'string' && v.length > 0 && v.length <= 100))].slice(0, MAX_TOURS_SEEN)
}

/** Seen guided-tour ids (stored as a JSON array). The desktop port changes between launches, so localStorage is unreliable and the list lives in the db */
export function getToursSeen(): string[] {
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, TOURS_SEEN_KEY))
    .get()
  try { return sanitizeTourIds(JSON.parse(row?.value || '[]')) } catch { return [] }
}

/** Save the seen guided-tour ids (upsert) */
export function setToursSeen(ids: unknown): string[] {
  const clean = sanitizeTourIds(ids)
  const value = JSON.stringify(clean)
  db.insert(schema.appSettings)
    .values({ key: TOURS_SEEN_KEY, value, updatedAt: now() })
    .onConflictDoUpdate({
      target: schema.appSettings.key,
      set: { value, updatedAt: now() },
    })
    .run()
  return clean
}

// ===== Banned words for AI rewriting =====
// Words (e.g. "baccarat") that tend to trip image/video content moderation downstream.
// The replacement is optional; if empty, the AI is asked to rephrase
const BANNED_WORDS_KEY = 'banned_words'
const MAX_BANNED_WORDS = 500

export interface BannedWord { word: string; replace: string }

function sanitizeBannedWords(input: unknown): BannedWord[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: BannedWord[] = []
  for (const it of input) {
    const word = String((it as any)?.word ?? '').trim().slice(0, 50)
    const replace = String((it as any)?.replace ?? '').trim().slice(0, 50)
    // A replacement must not contain the banned word, or it would still match afterwards
    if (!word || seen.has(word) || replace.includes(word)) continue
    seen.add(word)
    out.push({ word, replace })
  }
  return out.slice(0, MAX_BANNED_WORDS)
}

export function getBannedWords(): BannedWord[] {
  const row = db.select().from(schema.appSettings)
    .where(eq(schema.appSettings.key, BANNED_WORDS_KEY))
    .get()
  try { return sanitizeBannedWords(JSON.parse(row?.value || '[]')) } catch { return [] }
}

export function setBannedWords(list: unknown): BannedWord[] {
  const clean = sanitizeBannedWords(list)
  const value = JSON.stringify(clean)
  db.insert(schema.appSettings)
    .values({ key: BANNED_WORDS_KEY, value, updatedAt: now() })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: now() } })
    .run()
  return clean
}

/**
 * Apply the banned-word list to text. Words with a replacement are substituted
 * (longest first, so a short word cannot break a longer one).
 * Returns the new text, what was replaced, and banned words still present.
 */
export function applyBannedWords(text: string, list = getBannedWords()) {
  let out = text
  const replaced: { word: string; replace: string; count: number }[] = []
  for (const { word, replace } of [...list].sort((a, b) => b.word.length - a.word.length)) {
    if (!replace) continue
    const count = out.split(word).length - 1
    if (count) {
      out = out.split(word).join(replace)
      replaced.push({ word, replace, count })
    }
  }
  const remaining = list.filter(({ word, replace }) => !replace && out.includes(word)).map(w => w.word)
  return { text: out, replaced, remaining }
}
