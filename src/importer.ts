import { CATEGORIES } from './categories'
import type { Breakdown, Distinction, Example, Form, Grammar, Word, WordExtra } from './types'

const EXAMPLE_WORD = {
  word: '冤罪',
  reading: 'えんざい',
  meaning: 'Felaktig dom / att bli oskyldigt anklagad eller dömd för ett brott.',
  synonyms: ['oskyldigt dömd', 'justitiemord', 'falsk anklagelse'],
  pos: ['noun'],
  categories: ['juridik', 'brott'],
  tags: ['felaktig dom', 'domstol', 'rättegång'],
  breakdown: [
    { kanji: '冤', reading: 'えん', meaning: 'falsk anklagelse, orättvisa' },
    { kanji: '罪', reading: 'ざい', meaning: 'brott, skuld' },
  ],
  examples: [
    { ja: '彼は冤罪を訴えている。', reading: 'かれは えんざいを うったえている', sv: 'Han hävdar att han är oskyldigt dömd.' },
    { ja: 'それは冤罪です。', reading: 'それは えんざいです', sv: 'Det är en felaktig anklagelse.' },
  ],
  moreExamples: [
    { ja: '冤罪事件として大きく報道された。', reading: 'えんざいじけんとして おおきく ほうどうされた', sv: 'Det rapporterades stort som ett fall av felaktig dom.', level: 2 },
    { ja: '弁護士は冤罪の可能性を指摘し、再審を求めた。', reading: 'べんごしは えんざいの かのうせいを してきし さいしんを もとめた', sv: 'Advokaten pekade på risken för en felaktig dom och begärde resning.', level: 3 },
  ],
  distinctions: [
    { word: '冤罪', reading: 'えんざい', meaning: 'en felaktig anklagelse eller dom' },
    { word: '無罪', reading: 'むざい', meaning: 'oskyldig / frikänd i juridisk mening' },
  ],
  forms: [],
}

export const AI_PROMPT = `Du ska skapa en ordlista för appen "Japanskan" (en svensk som lär sig förstå och prata japanska). Listan med ord står sist i meddelandet. Svara med en JSON-fil i ett kodblock, i detta format (ordningen på fälten spelar ingen roll, och "moreExamples" är förkortad här):

${JSON.stringify({ version: 2, words: [EXAMPLE_WORD] }, null, 2)}

Om listan med ord:
- Gör EXAKT de ord som står i listan, i samma ordning. Lägg inte till egna ord och hoppa inte över något.
- En rad kan innehålla flera ord med kommatecken emellan: varje ord blir en egen post.
- Står ett ord i latinska bokstäver (romaji), bara i kana, eller som en svensk eller engelsk beskrivning ("ordet för tillstånd"): välj det vanligaste japanska ordet som passar och gör posten för det.
- Ställ inga motfrågor. Är något oklart väljer du det vanligaste alternativet.
- Högst 3 ord per svar, eftersom varje ord blir långt. Har listan fler ord: gör de 3 första, och skriv efter kodblocket hur många ord som är kvar. När jag skriver "fortsätt" gör du nästa 3 i ett nytt kodblock med samma format. Korta aldrig ned innehållet för att få plats; ta hellre färre ord per svar. Blev ett svar avbrutet mitt i ett ord börjar du om med det ordet.

Regler för varje ord:
- "word": ordet så som det normalt skrivs (med kanji om det brukar skrivas så). En grammatisk konstruktion skrivs med 〜 (t.ex. "〜てしまう").
- "reading": hela ordets läsning i hiragana (katakana om ordet skrivs med katakana), utan 〜.
- "meaning": kort och tydlig förklaring på svenska.
- "synonyms": 1–8 andra svenska ord eller korta uttryck som också är fullt korrekta översättningar. Hitta inte på varianter bara för att fylla ut.
- "pos": ordklass som lista, med värden ur: noun, suru (する-verb; ett substantiv som också är する-verb får ["noun", "suru"]), ru (ichidan-verb), u (godan-verb), irregular, i-adj, na-adj, no-adj, adverb, pronoun, counter, prefix, suffix, particle, conjunction, interjection, expression (fasta uttryck och hälsningar, även fyrteckensuttryck), proverb, grammar (grammatisk konstruktion snarare än vokabulär), slang, name.
- "categories": 1–5 ämnen ur exakt denna lista: ${CATEGORIES.join(', ')}.
- "tags": 2–8 fria svenska sökord i gemener (t.ex. "åklagare", "yrke", "titel").
- "breakdown": en rad per kanji i ordet, med läsningen den har i just detta ord och betydelsen på svenska. Ett ord med ett enda kanji får en rad. Ord utan kanji får en tom lista [].
- "examples": EXAKT två enkla exempelmeningar som visas när ordet är nytt: så lätta ord som möjligt (helst N5–N4) utöver målordet. "ja" = meningen, "reading" = hela meningen i hiragana med mellanslag mellan orden och utan skiljetecken, "sv" = naturlig svensk översättning.
- "moreExamples": 18 fler meningar (33 om pos innehåller "grammar"), med "level": 1 = enkel, 2 = vardaglig mellannivå, 3 = längre eller formellare. Minst 4 av varje nivå. Målordet ska finnas i varje mening, gärna i olika böjningar och sammanhang. Ingen mening får upprepas, och skriv riktiga meningar – aldrig "…" eller andra platshållare.
- I alla meningar: kana i "ja" måste stå exakt likadant i "reading" (skriv は som は), katakanaord skrivs i katakana även i "reading", och siffror skrivs med kanji (三人), inte 3.
- "grammar": bara om pos innehåller "grammar": { "formula": hur konstruktionen byggs, "function": en mening om vad den gör, "explanation": 3–6 meningar om betydelse, nyans och ton och hur den skiljer sig från liknande grammatik, "pitfalls": vanliga fel, som en text }.
- "forms": för böjbara ord (suru, ru, u, irregular, i-adj, na-adj, och grammatik som böjs): 6–10 vanliga böjningar som en lyssnare måste känna igen (t.ex. て-form, た-form, ない-form, potential, passiv, kausativ, villkor; för adjektiv 〜くない, 〜かった osv.). Varje form: { "label": "て-form", "ja": "食べて", "reading": "たべて", "ex": { "ja": ..., "reading": ..., "sv": ... } }. Meningen i "ex" måste innehålla formen exakt så som den står i "ja". Övriga ord får en tom lista [].
- "distinctions": bara om det finns ord som är lätta att blanda ihop med målordet. Lista då målordet självt och de liknande orden, med en kort förklaring av skillnaden för varje. Annars tom lista [].
- All förklarande text ska vara på svenska.
- Svaret ska vara giltig JSON: dubbla citattecken, inga kommentarer, inga avslutande kommatecken.

Här är orden:
`

/** Det som kan läsas ut om ett ords innehåll utöver grundkortet. */
export interface Rich {
  pos: string[]
  categories: string[]
  tags: string[]
  grammar?: Grammar
  moreExamples: Example[]
  forms: Form[]
}

export interface ParsedWord extends Rich {
  word: string
  reading: string
  meaning: string
  breakdown: Breakdown[]
  examples: Example[]
  distinctions: Distinction[]
  synonyms: string[]
}

/** En rad i en tilläggsfil: nytt innehåll till ett ord som redan finns. */
export interface ParsedEnrich extends Rich {
  word: string
}

export interface ParseResult {
  words: ParsedWord[]
  enrich: ParsedEnrich[]
  errors: string[]
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
/** En lista med texter. En AI skriver ibland en enda text med kommatecken i stället för en lista. */
const strList = (v: unknown) => {
  const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,、;]/) : []
  return [...new Set(items.map(str).filter(Boolean))]
}

function list<T>(v: unknown, fields: (keyof T & string)[], required: (keyof T & string)[]): T[] | null {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) return null
  const out: T[] = []
  for (const item of v) {
    if (!item || typeof item !== 'object') return null
    const o: Record<string, string> = {}
    for (const f of fields) o[f] = str((item as Record<string, unknown>)[f])
    if (required.some((f) => !o[f])) return null
    out.push(o as T)
  }
  return out
}

function example(v: unknown): Example | null {
  const o = (v ?? {}) as Record<string, unknown>
  const ja = str(o.ja)
  const sv = str(o.sv)
  if (!ja || !sv) return null
  const n = Number(o.level)
  const level = n === 1 || n === 2 || n === 3 ? n : undefined
  return { ja, reading: str(o.reading), sv, ...(level ? { level } : {}) }
}

const examples = (v: unknown) => (Array.isArray(v) ? v.map(example).filter((e): e is Example => !!e) : [])

function forms(v: unknown): Form[] {
  if (!Array.isArray(v)) return []
  return v
    .map((f) => {
      const o = (f ?? {}) as Record<string, unknown>
      const ex = example(o.ex)
      const label = str(o.label)
      const ja = str(o.ja)
      return label && ja && ex ? { label, ja, reading: str(o.reading), ex } : null
    })
    .filter((f): f is Form => !!f)
}

function rich(o: Record<string, unknown>, more: unknown): Rich {
  const g = (o.grammar ?? null) as Record<string, unknown> | null
  const grammar = g && str(g.formula) && str(g.explanation)
    ? { formula: str(g.formula), function: str(g.function), explanation: str(g.explanation), pitfalls: str(g.pitfalls) || undefined }
    : undefined
  // Ämnen matchas utan hänsyn till stora och små bokstäver; okända ämnen tas bort.
  const cats = new Map<string, string>(CATEGORIES.map((c) => [c.toLowerCase(), c]))
  return {
    pos: strList(o.pos).map((p) => p.toLowerCase()),
    categories: [...new Set(strList(o.categories).map((c) => cats.get(c.toLowerCase())).filter((c): c is string => !!c))],
    tags: strList(o.tags).map((t) => t.toLowerCase()),
    grammar,
    moreExamples: examples(more),
    forms: forms(o.forms),
  }
}

/** Plockar ut alla JSON-värden på toppnivå ur en text: varje sammanhängande { … } eller [ … ].
 *  En AI skriver ofta text före och efter, lägger svaret i ett eller flera kodblock, eller delar
 *  upp det på flera svar som klistras in efter varandra. Ett värde som aldrig avslutas (svaret
 *  blev avklippt) kommer med som sista bit med `open: true`. */
export function jsonChunks(text: string): { text: string; open: boolean }[] {
  const out: { text: string; open: boolean }[] = []
  let depth = 0
  let start = -1
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === '\\') i++
      else if (ch === '"') inString = false
      continue
    }
    if (depth > 0 && ch === '"') inString = true
    else if (ch === '{' || ch === '[') {
      if (depth === 0) start = i
      depth++
    } else if ((ch === '}' || ch === ']') && depth > 0) {
      depth--
      if (depth === 0) {
        out.push({ text: text.slice(start, i + 1), open: false })
        start = -1
      }
    }
  }
  if (depth > 0 && start >= 0) out.push({ text: text.slice(start), open: true })
  return out
}

/** Tolkar en bit JSON, med lagning av det en AI oftast gör fel: avslutande kommatecken. */
function parseLoose(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))
  }
}

/** Räddar det som går ur en trasig eller avklippt fil: varje helt objekt i listan tolkas för sig. */
function salvage(text: string): unknown[] {
  const at = text.indexOf('[')
  if (at < 0) return []
  const items: unknown[] = []
  for (const chunk of jsonChunks(text.slice(at + 1))) {
    if (chunk.open || !chunk.text.startsWith('{')) continue
    try {
      items.push(parseLoose(chunk.text))
    } catch {
      /* ett trasigt ord hoppas över */
    }
  }
  return items
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function parseWordFile(text: string): ParseResult {
  const errors: string[] = []
  const raw = text.trim().replace(/^\uFEFF/, '')
  const chunks = jsonChunks(raw)
  if (!chunks.length) return { words: [], enrich: [], errors: ['Hittar ingen JSON i texten. Klistra in hela AI:ns svar.'] }

  // Varje bit kan vara { "words": [...] }, { "enrich": [...] }, en ren lista med ord eller ett
  // enda ord. Allt läggs ihop, så att ett svar i flera delar kan klistras in på en gång.
  const wordItems: unknown[] = []
  const enrichItems: unknown[] = []
  let cut = false
  let firstError = ''
  for (const chunk of chunks) {
    let json: unknown
    try {
      if (chunk.open) throw new Error('avklippt')
      json = parseLoose(chunk.text)
    } catch (e) {
      const items = salvage(chunk.text)
      if (chunk.open) cut = true
      if (!items.length) {
        firstError ||= (e as Error).message
        continue
      }
      if (!chunk.open) errors.push('En del av svaret var inte giltig JSON. De ord som gick att läsa har tagits med.')
      json = /"enrich"\s*:/.test(chunk.text.slice(0, chunk.text.indexOf('['))) ? { enrich: items } : items
    }
    if (Array.isArray(json)) wordItems.push(...json)
    else if (isObj(json) && Array.isArray(json.enrich)) enrichItems.push(...json.enrich)
    else if (isObj(json) && Array.isArray(json.words)) wordItems.push(...json.words)
    else if (isObj(json) && str(json.word) && (str(json.meaning) || str(json.reading))) wordItems.push(json)
  }
  if (!wordItems.length && !enrichItems.length) {
    if (firstError) return { words: [], enrich: [], errors: ['Texten är inte giltig JSON: ' + firstError] }
    return { words: [], enrich: [], errors: ['Hittar ingen lista "words" i texten.'] }
  }

  // Tilläggsfil: nytt innehåll till ord som redan finns.
  if (enrichItems.length && !wordItems.length) {
    const enrich: ParsedEnrich[] = []
    enrichItems.forEach((item, i) => {
      const o = (item ?? {}) as Record<string, unknown>
      const word = str(o.word)
      if (!word) return void errors.push(`Rad ${i + 1}: saknar "word".`)
      enrich.push({ word, ...rich(o, o.examples) })
    })
    if (!enrich.length && !errors.length) errors.push('Filen innehåller inga ord.')
    return { words: [], enrich, errors }
  }

  const words: ParsedWord[] = []
  wordItems.forEach((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    const label = `Ord ${i + 1}${str(o.word) ? ` (${str(o.word)})` : ''}`
    const word = str(o.word)
    const reading = str(o.reading)
    const meaning = str(o.meaning)
    const missing = [!word && '"word"', !reading && '"reading"', !meaning && '"meaning"'].filter(Boolean)
    if (missing.length) {
      errors.push(`${label}: saknar ${missing.join(', ')}.`)
      return
    }
    const breakdown = list<Breakdown>(o.breakdown, ['kanji', 'reading', 'meaning'], ['kanji', 'meaning'])
    const intro = list<Example>(o.examples, ['ja', 'reading', 'sv'], ['ja', 'sv'])
    const distinctions = list<Distinction>(o.distinctions, ['word', 'reading', 'meaning'], ['word', 'meaning'])
    if (!breakdown) errors.push(`${label}: "breakdown" har fel format (ordet importeras utan nedbrytning).`)
    if (!intro) errors.push(`${label}: "examples" har fel format (ordet importeras utan exempel).`)
    if (!distinctions) errors.push(`${label}: "distinctions" har fel format (ordet importeras utan skillnader).`)
    // Fler än två exempel i "examples" (äldre format): de två första visas när ordet är
    // nytt, resten hamnar bland de övriga meningarna.
    const introList = intro ?? []
    const r = rich(o, o.moreExamples)
    if (introList.length + r.moreExamples.length === 0) errors.push(`${label}: har inga exempelmeningar. Ordet importeras, men övningarna blir enklare.`)
    words.push({
      word,
      reading,
      meaning,
      breakdown: breakdown ?? [],
      examples: introList.slice(0, 2),
      distinctions: distinctions ?? [],
      synonyms: strList(o.synonyms),
      ...r,
      moreExamples: [...introList.slice(2), ...r.moreExamples],
    })
  })
  if (cut) {
    const last = words[words.length - 1]?.word
    errors.push(`Svaret är avklippt${last ? ` efter ${last}` : ''}. ${words.length} ord kom med. Be AI:n fortsätta med resten och importera det svaret också.`)
  }
  if (!words.length && !errors.length) errors.push('Filen innehåller inga ord.')
  return { words, enrich: [], errors }
}

const hasRich = (r: Rich) => !!(r.pos.length || r.categories.length || r.tags.length || r.grammar || r.moreExamples.length || r.forms.length)

/** Ordets alla meningar: de två enkla från introduktionen följda av de övriga. */
const fullExtra = (intro: Example[], r: Rich): WordExtra => ({
  examples: [...intro.map((e) => ({ ...e, level: e.level ?? (1 as const) })), ...r.moreExamples.filter((e) => !intro.some((i) => i.ja === e.ja))],
  forms: r.forms,
})

/** Lägger till nytt innehåll i ett befintligt ord. Bara ordets text ändras – aldrig framstegen. */
export function enrichWord(old: Word, r: Rich): { word: Word; extra?: WordExtra } {
  const extra = r.moreExamples.length || r.forms.length ? fullExtra(old.examples, r) : undefined
  const word: Word = {
    ...old,
    pos: r.pos.length ? r.pos : old.pos,
    categories: r.categories.length ? r.categories : old.categories,
    tags: r.tags.length ? [...new Set([...(old.tags ?? []), ...r.tags])] : old.tags,
    grammar: r.grammar ?? old.grammar,
    ...(extra ? { extraCount: extra.examples.length, formCount: extra.forms.length } : {}),
  }
  return { word, extra }
}

/** Gör om ett tolkat ord till ett nytt ord i appen, med sitt extrainnehåll. */
export function toWord(p: ParsedWord, base: Pick<Word, 'id' | 'list' | 'createdAt' | 'order'>): { word: Word; extra?: WordExtra } {
  const { moreExamples, forms: f, pos, categories, tags, grammar, ...core } = p
  const word: Word = { ...core, ...base, ...(pos.length ? { pos } : {}), ...(categories.length ? { categories } : {}), ...(tags.length ? { tags } : {}), ...(grammar ? { grammar } : {}) }
  if (!moreExamples.length && !f.length) return { word }
  const extra = fullExtra(p.examples, p)
  return { word: { ...word, extraCount: extra.examples.length, formCount: extra.forms.length }, extra }
}

export interface Update { word: Word; extra?: WordExtra }

/** Delar upp i nya ord och dubbletter (samma ord finns redan, eller två gånger i filen).
 *  Ord som redan finns läggs aldrig till igen, men de får det som filen har och som de
 *  saknar: synonymer, och – om filen har det – ordklass, ämnen, exempelmeningar och
 *  böjningar. Det rör bara ordets text, aldrig framstegen. */
export function splitDuplicates(parsed: ParsedWord[], existing: Iterable<Word>) {
  const byWord = new Map<string, Word>()
  for (const w of existing) byWord.set(w.word, w)
  const seen = new Set<string>(byWord.keys())
  const fresh: ParsedWord[] = []
  const duplicates: ParsedWord[] = []
  const updates: Update[] = []
  for (const p of parsed) {
    if (!seen.has(p.word)) {
      seen.add(p.word)
      fresh.push(p)
      continue
    }
    duplicates.push(p)
    const old = byWord.get(p.word)
    if (!old) continue
    const have = new Set(old.synonyms ?? [])
    const added = p.synonyms.filter((x) => !have.has(x))
    let next: Update | undefined = added.length ? { word: { ...old, synonyms: [...(old.synonyms ?? []), ...added] } } : undefined
    if (hasRich(p) && !old.extraCount) next = enrichWord(next?.word ?? old, p)
    if (!next) continue
    byWord.set(p.word, next.word)
    const i = updates.findIndex((u) => u.word.id === old.id)
    if (i >= 0) updates[i] = next
    else updates.push(next)
  }
  return { fresh, duplicates, updates }
}

/** Matchar en tilläggsfil mot orden som finns. */
export function matchEnrichment(entries: ParsedEnrich[], existing: Iterable<Word>) {
  const byWord = new Map<string, Word>()
  for (const w of existing) byWord.set(w.word, w)
  const updates: Update[] = []
  const missing: string[] = []
  for (const e of entries) {
    const old = byWord.get(e.word)
    if (!old) missing.push(e.word)
    else updates.push(enrichWord(old, e))
  }
  return { updates, missing }
}
