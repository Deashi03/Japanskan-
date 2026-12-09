// Eget uttal: talsyntesen läser ibland ett ord med fel läsning (kanji kan läsas på flera
// sätt). Då kan man ange hur ordet ska läsas, och den texten används överallt där ordet
// läses upp – ensamt eller mitt i en exempelmening.

/** Par av (skriven form, text som ska läsas), längsta skrivna form först. */
export type SayList = [string, string][]

/** Bygger listan ur orden: bara ord som har ett eget uttal som skiljer sig från skriften. */
export function sayList(words: Iterable<{ word: string; say?: string }>): SayList {
  const out: SayList = []
  for (const w of words) if (w.say && w.say.trim() && w.say.trim() !== w.word) out.push([w.word, w.say.trim()])
  return out.sort((a, b) => b[0].length - a[0].length)
}

/** Byter ut orden i en text mot deras egna uttal. Ord på ett enda tecken byts bara när de
 *  är hela texten – annars skulle de ändra andra ord som råkar innehålla samma tecken. */
export function applySay(text: string, list: SayList): string {
  let out = text
  for (const [from, to] of list) {
    if ([...from].length === 1) {
      if (out === from) out = to
    } else if (out.includes(from)) out = out.split(from).join(to)
  }
  return out
}
