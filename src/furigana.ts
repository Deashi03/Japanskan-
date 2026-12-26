import { KANJI_READINGS } from './kanjiReadings'

/** En bit av en mening: texten, och läsningen om biten innehåller kanji. */
export interface Seg { t: string; r?: string; start: number }

const KANA = /[぀-ゟ゠-ヿー]/
const PUNCT = /[\s　、。，．,.!?！？「」『』（）()［］[\]…‥・〜～~：:；;"'”“’‘\-—―–=＝/／♪☆★→←]/
const DIGIT = /[0-9０-９]/
const NUMBER = /^(?:[0-9０-９]+|[〇一二三四五六七八九]+)/
const LATIN = /[A-Za-zＡ-Ｚａ-ｚ]/
const SMALL_KE = /[ヶヵケ]/

/** Katakana → hiragana, tecken för tecken så att längden inte ändras. */
const hira = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))

// ---------------------------------------------------------------- Kanjiläsningar

/** Ord vars läsning hör till hela ordet och inte går att dela på tecknen. */
const WHOLE_WORDS: Record<string, string> = Object.fromEntries(
  (
    '明日:あした 明日:あす 今日:きょう 昨日:きのう 一昨日:おととい 明後日:あさって 今朝:けさ 今年:ことし 一昨年:おととし 今夜:こよい ' +
    '大人:おとな 一人:ひとり 二人:ふたり 一日:ついたち 二日:ふつか 二十日:はつか 二十歳:はたち 時計:とけい 七夕:たなばた ' +
    '上手:じょうず 下手:へた 部屋:へや 眼鏡:めがね 果物:くだもの 八百屋:やおや 真面目:まじめ 迷子:まいご 土産:みやげ ' +
    '景色:けしき 梅雨:つゆ 紅葉:もみじ 雪崩:なだれ 吹雪:ふぶき 田舎:いなか 浴衣:ゆかた 相撲:すもう 風邪:かぜ 笑顔:えがお ' +
    '何処:どこ 何時:いつ 貴方:あなた 流石:さすが 火傷:やけど 黒子:ほくろ 雑魚:ざこ 玩具:おもちゃ 煙草:たばこ 麦酒:ビール ' +
    '従兄弟:いとこ 従姉妹:いとこ 芝生:しばふ 足袋:たび 草履:ぞうり 白髪:しらが 息吹:いぶき 五月雨:さみだれ 五月:さつき ' +
    '意気地:いくじ 為替:かわせ 固唾:かたず 仮名:かな 河原:かわら 川原:かわら 雑踏:ざっとう 清水:しみず 砂利:じゃり 数珠:じゅず ' +
    '相応:ふさわ 太刀:たち 立ち退:たちの 梅雨:ばいう 凸凹:でこぼこ 仲人:なこうど 名残:なごり 野良:のら 博士:はかせ 日和:ひより ' +
    '息子:むすこ 木綿:もめん 最寄:もよ 大和:やまと 行方:ゆくえ 若人:わこうど 海老:えび 蒲公英:たんぽぽ 向日葵:ひまわり ' +
    '海苔:のり 海月:くらげ 海豚:いるか 不味:まず 美味:おい 可笑:おか 素人:しろうと 玄人:くろうと 老舗:しにせ 三味線:しゃみせん ' +
    '尻尾:しっぽ 悪戯:いたずら 台詞:せりふ 欠伸:あくび 所謂:いわゆる 何故:なぜ 団扇:うちわ 蕎麦:そば 秋刀魚:さんま 百合:ゆり ' +
    '紫陽花:あじさい 案山子:かかし 時雨:しぐれ 竹刀:しない 心地:ここち 乳母:うば 神楽:かぐら 母屋:おもや 叔父:おじ 伯父:おじ 叔母:おば ' +
    '伯母:おば 桟敷:さじき 稚児:ちご 築山:つきやま 投網:とあみ 十重二十重:とえはたえ 読経:どきょう 祝詞:のりと 早苗:さなえ 弥生:やよい 師走:しわす ' +
    '胡座:あぐら 御手洗:みたらい 飛鳥:あすか 春日:かすが 長閑:のどか 生憎:あいにく 似非:えせ 只管:ひたすら 微風:そよかぜ 黄昏:たそがれ'
  )
    .split(' ')
    .filter(Boolean)
    .reduce<[string, string][]>((all, e) => {
      const [w, r] = e.split(':')
      const old = all.find((x) => x[0] === w)
      if (old) old[1] += ',' + r
      else all.push([w, r])
      return all
    }, []),
)

const DIGITS: Record<string, string> = {
  '0': 'ぜろ,れい,まる', '1': 'いち,ひと', '2': 'に,ふた', '3': 'さん,み,みっ', '4': 'よん,よ,し,よっ', '5': 'ご,いつ',
  '6': 'ろく,む,むっ', '7': 'なな,しち', '8': 'はち,や,よう,やっ', '9': 'きゅう,く,ここの',
}
/** Läsningar som KANJIDIC saknar men som är vanliga i löpande text. */
const EXTRA: Record<string, string> = {
  日: 'か,ぴ', 何: 'なん,なに', 三: 'みっ,さん', 四: 'よん,よっ,よ', 六: 'むっ', 八: 'やっ,よう', 七: 'なな', 十: 'じゅっ,じっ,とお', 応: 'のう',
  人: 'と,り', 私: 'わたし,あたし', 他: 'ほか', 君: 'くん,きみ', 家: 'うち', 達: 'たち', 話: 'ばなし', 雨: 'さめ,あま', 酒: 'さか', 春: 'はる',
  音: 'のん', 皇: 'のう', 真: 'まっ,まん', 夫: 'ふう', 女: 'にょう', 詩: 'しい', 合: 'がっ,かっ', 主: 'しゅう', 早: 'さっ', 留: 'る',
}

const VOICED: Record<string, string[]> = {
  か: ['が'], き: ['ぎ'], く: ['ぐ'], け: ['げ'], こ: ['ご'],
  さ: ['ざ'], し: ['じ'], す: ['ず'], せ: ['ぜ'], そ: ['ぞ'],
  た: ['だ'], ち: ['ぢ', 'じ'], つ: ['づ', 'ず'], て: ['で'], と: ['ど'],
  は: ['ば', 'ぱ'], ひ: ['び', 'ぴ'], ふ: ['ぶ', 'ぷ'], へ: ['べ', 'ぺ'], ほ: ['ぼ', 'ぽ'],
}
/** Verbets sista kana → stammens, för ord som skrivs utan okurigana (受付 = うけつけ). */
const STEM: Record<string, string> = { う: 'い', く: 'き', ぐ: 'ぎ', す: 'し', つ: 'ち', ぬ: 'に', ぶ: 'び', む: 'み', る: 'り' }

/** Läsningar ur ordens egna nedbrytningar (冤 → えん), utöver den inbyggda tabellen. */
let own = new Map<string, Set<string>>()
let builtIn: Map<string, string> | null = null
/** Varje teckens läsningar med kostnad: 0 = precis som i lexikonet, mer för varianter. */
const readingCache = new Map<string, Map<string, number>>()

export function setReadingDict(entries: Iterable<{ kanji: string; reading: string }>) {
  const next = new Map<string, Set<string>>()
  for (const { kanji, reading } of entries) {
    const text = (kanji ?? '').trim()
    const read = hira(reading ?? '').replace(/[^぀-ゟー]/g, '')
    if (!text || !read || [...text].some((c) => !isKanji(c))) continue
    const set = next.get(text) ?? new Set<string>()
    set.add(read)
    next.set(text, set)
  }
  own = next
  readingCache.clear()
}

const isKanji = (c: string) => !KANA.test(c) && !PUNCT.test(c) && !DIGIT.test(c) && !LATIN.test(c)

function readingsOf(char: string): Map<string, number> {
  const cached = readingCache.get(char)
  if (cached) return cached
  builtIn ??= new Map(KANJI_READINGS.split(' ').map((e) => { const c = [...e][0]; return [c, e.slice(c.length)] }))
  const out = new Map<string, number>()
  const add = (r: string, cost: number) => { if (r && cost < (out.get(r) ?? Infinity)) out.set(r, cost) }
  const base = (r: string, cost: number) => {
    add(r, cost)
    for (const v of VOICED[r[0]] ?? []) add(v + r.slice(1), cost + 0.3)
    if (r.length > 1 && /[くつちき]$/.test(r)) {
      add(r.slice(0, -1) + 'っ', cost + 0.3)
      for (const v of VOICED[r[0]] ?? []) add(v + r.slice(1, -1) + 'っ', cost + 0.6)
    }
  }
  for (const entry of (builtIn.get(char) ?? '').split(',')) {
    if (!entry) continue
    const [stem, okuri] = entry.split('.')
    base(stem, 0)
    if (okuri) {
      const full = stem + okuri
      base(full, 0.8)
      base(full.slice(0, -1), 0.6)
      const last = STEM[full.slice(-1)]
      if (last) base(full.slice(0, -1) + last, 0.6)
    }
  }
  for (const r of (EXTRA[char] ?? '').split(',')) if (r) base(r, 0.1)
  for (const r of own.get(char) ?? []) base(r, 0.4)
  readingCache.set(char, out)
  return out
}

// ---------------------------------------------------------------- Läsning → kanji

/** Vad en gissning kostar i förhållande till en känd läsning. */
const UNKNOWN = 10

interface Step { cost: number; ni: number; nj: number; segs: Seg[]; next: Step | null }

/** Lägger meningens läsning ovanpå rätt kanji.
 *
 *  Alla sätt att fördela läsningen vägs mot varandra och det billigaste vinner. Kana i meningen
 *  måste stå likadant i läsningen; varje kanji får helst en läsning som finns i lexikonet; och
 *  mellanslagen i läsningen, som skiljer orden åt, ska inte hamna mitt i ett kanji. Därför
 *  hamnar かのじょ över 彼女 även när nästa ord också är の.
 *
 *  `fixed` pekar ut ett ord vars läsning är känd (målordet): det får exakt den läsningen om det
 *  går, och ingen grupp sträcker sig över dess gränser. Går meningen inte att passa ihop med
 *  läsningen returneras null, och då får läsningen visas för sig. */
export function furigana(ja: string, reading: string, fixed?: { at: number; len: number; reading: string }): Seg[] | null {
  if (!ja || !reading) return null
  let target = ''
  /** Positioner i `target` där läsningen har ett mellanslag eller skiljetecken. */
  const gaps = new Set<number>()
  for (const c of hira(reading)) {
    if (PUNCT.test(c)) gaps.add(target.length)
    else target += c
  }
  const spaced = gaps.size > 0
  const fixedReading = fixed ? [...hira(fixed.reading)].filter((c) => !PUNCT.test(c)).join('') : ''
  const inside = (from: number, to: number) => {
    let n = 0
    for (let k = from + 1; k < to; k++) if (gaps.has(k)) n++
    return n
  }
  const crossesFixed = (from: number, to: number) =>
    !!fixed && [fixed.at, fixed.at + fixed.len].some((c) => c > from && c < to)

  const memo = new Map<number, Step | null>()
  const solve = (i: number, j: number): Step | null => {
    if (i >= ja.length) return j === target.length ? { cost: 0, ni: i, nj: j, segs: [], next: null } : null
    const key = i * (target.length + 1) + j
    const seen = memo.get(key)
    if (seen !== undefined) return seen
    let best: Step | null = null
    const consider = (cost: number, ni: number, nj: number, segs: () => Seg[]) => {
      if (nj > target.length || (best && cost >= best.cost)) return
      const next = solve(ni, nj)
      if (next && (!best || cost + next.cost < best.cost)) best = { cost: cost + next.cost, ni, nj, segs: segs(), next }
    }
    const c = String.fromCodePoint(ja.codePointAt(i)!)
    const after = i + c.length
    const plain = () => [{ t: c, start: i }]

    // Målordet i ett stycke, med sin kända läsning.
    const atFixed = !!fixed && i === fixed.at
    if (atFixed && fixedReading && target.startsWith(fixedReading, j)) {
      const to = j + fixedReading.length
      const word = ja.slice(i, i + fixed.len)
      consider(inside(j, to), i + fixed.len, to, () => (furigana(word, fixed.reading) ?? [{ t: word, r: fixedReading, start: 0 }]).map((s) => ({ ...s, start: s.start + i })))
    }
    // Siffror i ett tal läses inte en och en (1945 = せんきゅうひゃくよんじゅうご).
    const splitsNumber = i > 0 && NUMBER.test(ja[i - 1]) && NUMBER.test(c) && !(fixed && i === fixed.at + fixed.len)
    const extra = (atFixed ? 6 : 0) + (splitsNumber ? 3 : 0)

    if (PUNCT.test(c)) consider(extra, after, j, plain)
    else if (KANA.test(c)) {
      const k = hira(c)
      const t = target[j]
      if (t === k) consider(extra, after, j + 1, plain)
      // En AI skriver ibland partiklarna som de låter, och långa vokaler på olika sätt.
      else if (t && ((k === 'は' && t === 'わ') || (k === 'へ' && t === 'え') || (k === 'を' && t === 'お') || (k === 'ー' && /[あいうえお]/.test(t)) || (t === 'ー' && /[あいうえお]/.test(k))))
        consider(extra + 3, after, j + 1, plain)
      if (SMALL_KE.test(c) && t && /[かがこ]/.test(t)) consider(extra + 1, after, j + 1, () => [{ t: c, r: t, start: i }])
    } else if (LATIN.test(c) && target[j] && target[j].normalize('NFKC').toLowerCase() === c.normalize('NFKC').toLowerCase()) {
      consider(extra, after, j + 1, plain)
    } else {
      const known = (chars: string, read: string, cost: number) => {
        if (target.startsWith(read, j)) consider(extra + cost + 6 * inside(j, j + read.length), i + chars.length, j + read.length, () => [{ t: chars, r: read, start: i }])
      }
      if (DIGIT.test(c)) {
        for (const r of DIGITS[c.normalize('NFKC')].split(',')) { known(c, r, 0); if (/[くち]$/.test(r)) known(c, r.slice(0, -1) + 'っ', 0.3) }
        if (target[j]?.normalize('NFKC') === c.normalize('NFKC')) consider(extra, after, j + 1, plain)
      } else {
        // 々 upprepar tecknet före.
        const prev = c === '々' && i > 0 ? ja[i - 1] : c
        for (const [r, cost] of readingsOf(prev)) known(c, r, cost)
      }
      // Årtal och andra tal i siffror läses som en enhet (1945, 二〇二五).
      const number = i > 0 && NUMBER.test(ja[i - 1]) ? undefined : NUMBER.exec(ja.slice(i))?.[0]
      if (number && number.length > 1 && !crossesFixed(i, i + number.length))
        for (let len = 2; len <= Math.min(6 * number.length, target.length - j); len++)
          consider(extra + 1 + Math.abs(len - 2.5 * number.length) * 0.1 + inside(j, j + len), i + number.length, j + len, () => [{ t: number, r: target.slice(j, j + len), start: i }])
      // Hela grupper: ord med egen läsning (大人), och annars en gissning.
      let end = i
      let count = 0
      while (end < ja.length && count < 8) {
        const n = String.fromCodePoint(ja.codePointAt(end)!)
        if (KANA.test(n) || PUNCT.test(n)) break
        end += n.length
        count++
        if (crossesFixed(i, end)) break
        const chars = ja.slice(i, end)
        if (count > 1) {
          for (const r of WHOLE_WORDS[chars]?.split(',') ?? []) known(chars, hira(r), 0.2)
          for (const r of own.get(chars) ?? []) known(chars, r, 1)
        }
        for (let len = 1; len <= Math.min(5 * count, target.length - j); len++) {
          const cost = UNKNOWN + 6 * (count - 1) + Math.abs(len - 2 * count)
          consider(extra + cost + 6 * inside(j, j + len), end, j + len, () => [{ t: chars, r: target.slice(j, j + len), start: i }])
        }
      }
    }
    // Ett nytt ord börjar oftast där en kanjigrupp tar vid efter kana.
    if (best && spaced && i > 0 && j > 0 && !gaps.has(j) && isKanji(c) && KANA.test(ja[i - 1])) (best as Step).cost += 0.3
    memo.set(key, best)
    return best
  }

  let step = solve(0, 0)
  if (!step) return null
  const out: Seg[] = []
  for (; step; step = step.next) {
    for (const s of step.segs) {
      const last = out[out.length - 1]
      const cut = fixed && (s.start === fixed.at || s.start === fixed.at + fixed.len)
      if (last && !last.r && !s.r && !cut) last.t += s.t
      else out.push({ ...s })
    }
  }
  return out
}

/** Hur många kana som får plats över ett kanji i en mening utan att texten spärras isär. */
const ROOM = 2

/** Slår ihop grannar till en grupp där en läsning är längre än sitt tecken (勉[べん]強[きょう] →
 *  勉強[べんきょう]), så att kana fördelas jämnt över ordet i stället för att tecknen spärras ojämnt. */
export function groupRuby(segs: Seg[]): Seg[] {
  const out: Seg[] = []
  for (let i = 0; i < segs.length; ) {
    let end = i
    while (end < segs.length && segs[end].r) end++
    if (end === i) { out.push(segs[i++]); continue }
    let run = segs.slice(i, end)
    const done = new Set<Seg>()
    const over = (s: Seg) => [...s.r!].length - ROOM * [...s.t].length
    for (;;) {
      const at = run.findIndex((s) => over(s) > 0 && !done.has(s))
      if (at < 0 || run.length < 2) break
      // Minsta grupp runt tecknet där läsningen ryms; ryms den ingenstans räcker närmaste grannen.
      let pick: [number, number] | null = null
      for (let size = 2; size <= run.length && !pick; size++)
        for (let from = Math.max(0, at - size + 1); from <= at && from + size <= run.length; from++)
          if (run.slice(from, from + size).reduce((n, s) => n + over(s), 0) <= 0) { pick = [from, from + size]; break }
      const fits = !!pick
      if (!pick) pick = at > 0 ? [at - 1, at + 1] : [0, 2]
      const part = run.slice(...pick)
      const merged = { t: part.map((s) => s.t).join(''), r: part.map((s) => s.r).join(''), start: part[0].start }
      run = [...run.slice(0, pick[0]), merged, ...run.slice(pick[1])]
      if (!fits) done.add(merged)
    }
    out.push(...run)
    i = end
  }
  return out
}
