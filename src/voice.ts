// Val av japansk röst för uppläsningen. Webbläsaren lämnar en lista med röster, och förut togs
// den första japanska. På nyare iPhone står ofta en av de syntetiska "Eloquence"-rösterna
// (Eddy, Flo, Reed …) först: de låter mekaniska och läser ofta kanji fel. Här rangordnas
// rösterna så att de naturliga (Kyoko, O-ren, Siri, förbättrade röster) går före.

export interface VoiceInfo { name: string; lang: string; voiceURI: string; localService?: boolean; default?: boolean }

/** Syntetiska röster och skämtröster som finns på Apples enheter. */
const POOR = /\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|albert|bahh|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|fred|kathy)\b|bad news|good news/i
const GOOD = /kyoko|o-?ren|otoya|hattori|sakura|ayumi|haruka|ichiro|nanami|keita/i
const BETTER = /premium|enhanced|förbättrad|siri|neural|natural|online/i

export const isJapanese = (v: VoiceInfo) => v.lang.replace('_', '-').toLowerCase().startsWith('ja')

/** Högre är bättre. */
export function voiceScore(v: VoiceInfo): number {
  let s = 0
  if (!POOR.test(v.name)) s += 100
  if (BETTER.test(v.name)) s += 40
  if (GOOD.test(v.name)) s += 20
  if (v.localService) s += 5
  if (v.default) s += 2
  return s
}

/** De japanska rösterna, bästa först (ordningen i webbläsarens lista avgör vid lika poäng). */
export function japaneseVoices<T extends VoiceInfo>(voices: T[]): T[] {
  return voices
    .filter(isJapanese)
    .map((v, i) => ({ v, i, s: voiceScore(v) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.v)
}

/** Rösten som ska användas: den man valt själv om den finns kvar på enheten, annars den bästa. */
export function pickVoice<T extends VoiceInfo>(voices: T[], preferred?: string | null): T | undefined {
  const ja = japaneseVoices(voices)
  return ja.find((v) => v.voiceURI === preferred) ?? ja[0]
}
