# Japanskan

En app för att lära sig förstå och prata japanska. Du importerar ord som en AI har gjort
ordkort av, och appen schemalägger repetitionerna med FSRS. Den fungerar i webbläsaren på
datorn och kan installeras på mobilens hemskärm (PWA), och framstegen kan synkas mellan
enheterna.

## Så fungerar den

**Ord kommer från en AI.** Under *Ordlista → Importera* finns en färdig instruktion att kopiera.
Klistra in den hos valfri AI (till exempel ChatGPT eller DeepSeek) tillsammans med dina ord, och
importera filen eller klistra in svaret. Instruktionen står på egna ben: AI:n behöver inte känna
till appen. Orden kan stå på japanska, med latinska bokstäver eller som en svensk beskrivning.
AI:n gör högst tre ord per svar, och du skriver "fortsätt" för nästa del.
Under *Ordlista → Önskelista* kan du anteckna ord du stöter på och kopiera hela listan, med
instruktionen först, med ett tryck. `exempel-ordlista.json` visar formatet, och
`ordlistor/` innehåller de ordlistor och tillägg som följer med projektet.

Importen tål att AI:n skriver text runt svaret, lägger det i kodblock, delar upp det på flera
svar (klistra in ett i taget eller flera på en gång) eller blir avklippt mitt i. Vid ett avklippt
svar kommer de hela orden med, och appen säger efter vilket ord det tog slut.

**Varje ord kan ha:** läsning, betydelse, synonymer (godkänns som svar), nedbrytning per kanji,
ordklass, ämnen och sökord, grammatikförklaring, upp till 35 exempelmeningar i tre
svårighetsgrader, böjningar med exempel och vanliga förväxlingar.

**Ett pass** väljs på 5, 10, 15 eller 20 minuter:

1. Nya ord (5 som standard) presenteras ett steg i taget. De två enkla exempelmeningarna läses upp.
2. Varje nytt ord går igenom sex övningar: flerval, dra till betydelse, lyssna, svenska → japanska,
   skriv på svenska och skriv ordet på japanska (kanji, hiragana eller romaji).
3. Därefter repeteras ord som ska repeteras i dag. Repetitioner består av skriva på japanska,
   lyssna på en mening och skriva på svenska, och ibland lucktext eller en mening med en böjd
   form av ordet. Det som förföll en tidigare dag går först; inom varje dag är ordningen slumpad.
   Samma ord kommer aldrig två gånger tätt inpå varandra när det finns annat att fråga om, och
   ord som liknar varandra (samma ämne, eller ord du blandat ihop) läggs inte intill varandra.
4. Tar tiden slut gör appen klart de påbörjade orden och omproven, och frågar om du vill
   fortsätta med resten av dagens repetitioner.

Efter varje svar visas en exempelmening med ordet (utom i dra-övningen). I övningen "lyssna på en
mening" väljs de felaktiga svaren så att de är ungefär lika långa som det rätta, och några av dem
handlar om samma ord, så att det inte går att gissa rätt på längden.

**Pausa och fortsätt senare:** pausknappen har valet *Till menyn*. Passet sparas på enheten och
kan återupptas från startsidan senare samma dag, även om appen har stängts. Nästa dag (efter
04:00) kastas det, eftersom schemat då har ändrats.

Framstegsfältet högst upp visar hur stor del av passets innehåll som är gjort (nya ord och
repetitioner), inte hur mycket tid som gått. Tiden står i siffror bredvid.

När ett nytt ord presenteras finns två val i en meny som dras ut från en flik vid högerkanten: *Jag kan redan det här ordet*
(ordet hoppar över inlärningen och repeteras som vanligt) och *Studera inte det här ordet* (ordet
pausas och kommer varken som nytt ord eller repetition; det går att ångra i några sekunder och
att återuppta i ordlistan).

**Eget uttal:** läser rösten ett ord fel (kanji kan läsas på flera sätt) kan du trycka på
*Fel uttal?* vid ordet – i introduktionen, i svarsrutan efter en fråga och i ordlistan – och
skriva hur det ska låta, helst med hiragana. Texten används sedan varje gång ordet läses upp,
även mitt i exempelmeningar.

**Ett ord räknas som "Kan"** först när det klarat lyssna, svenska → japanska och
japanska → svenska vid en repetition. Dra-övningar och flerval hjälper inlärningen men räknas inte
som bevis. Repetitioner räknas per dag; dygnet börjar klockan 04:00. Ett inlärt ord som ännu
inte klarat alla tre kommer tillbaka varje dag tills det gjort det, och svarsrutan säger då
"Kommer igen i morgon" och vilka färdigheter som återstår.

**Fel svar:** samma övning för samma ord kommer tillbaka i passet tills du svarat rätt, och
dessutom i morgon och en gång till inom tre dagar. Passet tar alltså inte slut med ett ord du
inte klarat, men du kan alltid avsluta själv med krysset. Bara det första felet i passet ändrar
schemat. Skriver du i en skrivövning i stället ett annat ord som finns i
ordlistan visas det ordet ("Du tänkte på …"), paret sparas och ordet övas i morgon.
I dra-övningen räknas ett feldrag inte som fel, men svarsrutan har knappen *Öva igen* för de ord
du vill få tillbaka som omprov.

**Streak freeze:** var tionde dag i rad ger en kupong. Missar du en dag används en kupong av sig
själv, så att din streak ligger kvar (den växer inte den dagen). Utan kupong nollställs den.
Kupongerna syns bredvid streaken på startsidan och i statistiken, och räknas fram ur vilka dagar
du har övat, så de blir lika på alla enheter.

**Röst:** under *Inställningar → Ljud* väljs den japanska rösten. Appen väljer själv en naturlig
röst framför de syntetiska som nyare iPhone ofta listar först, och du kan byta själv.

**Ljud på iPhone:** ljudmotorn byggs och startas bara i en riktig tryckning (när fingret släpps),
byts mot en ny om telefonen har avbrutit den eller om den står still, och stängs helt när appen
göms. Talet låses upp med en tyst mening vid första tryckningen. Reglerna står överst i
`src/fx.ts` och hålls på plats av `src/fxUnlock.test.ts`. De kommer från felsökningen av ljudet
på iPhone 17 i systerappen Swechan, som delar ljudkoden.

**Röst och ljudeffekter:** ljud spelas direkt, utan inlagda väntetider. Svarar du medan rösten
läser tystas rösten, och effekten börjar 0,06 s senare i stället för ovanpå; bilden väntar inte.
Färgen på svaret och svarsrutan visas direkt vid trycket. Bara firandet (glansen, "5 i rad" och
partiklarna) väntar in ljudet när hörlurarna är långsamma. Mät tiden från tryck till bild med
`npm run taps`. Rösten väcks aldrig med tysta meningar i förväg: på iPhone sänker varje uppläsning – även en tyst –
allt annat ljud medan den pågår och ungefär en sekund efteråt
([WebKit-fel 278598](https://bugs.webkit.org/show_bug.cgi?id=278598)), och en riktig mening får
vänta bakom den. Fördröjningen som firandet följer mäts en gång och sparas, så att den inte
hoppar.

**Ljuddiagnos:** under *Inställningar → Ljud → Ljuddiagnos* visas ljudets läge och en logg över de
senaste händelserna, med knapparna Testton, Testa uppläsning, Bygg om ljudmotorn och Kopiera
rapport. Riktigt ljud på en iPhone går inte att pröva i testerna, så rapporten är sättet att se
vad som är tyst och varför.

**Bara repetera:** på startsidan finns ett andra pass utan nya ord. Det tar bara ord du redan har
börjat med, på 5, 10, 15 eller 20 minuter eller obegränsat. Ett obegränsat pass räknar tiden
uppåt, tar först dagens repetitioner och fortsätter sedan med extra övning tills du avslutar det.
Finns inga ord att repetera blir passet extra övning, som inte påverkar schemat.

**Svit:** varje rätt i rad får en egen liten melodi. Ljudet växer med sviten (klockor, stämmor,
bas och eko kommer till var femte rätt), och var femte rätt avslutas med en löpning. I en lång
svit stannar ljudet inte på den högsta nivån utan går i vågor, så att det fortsätter att
förändras. 10, 20, 30 … får fyrverkerier på skärmen. Ljudförslagen från 0.10 ligger kvar i
`ljudlabb/` men används inte av appen, och `ikoner/` innehåller alla förslag på appbild.

## Publicera på GitHub Pages

1. Gå till repots **Settings → Pages** och välj **Source: GitHub Actions**.
2. Varje ändring på `main` testas och publiceras sedan automatiskt till
   `https://deashi03.github.io/Japanskan-/`.

På mobilen: öppna adressen och välj *Lägg till på hemskärmen* i webbläsarens delningsmeny.
När en ny version har laddats ned visas en knapp på startsidan.

## Synk mellan enheter (valfritt)

Utan synk sparas allt bara på den enhet du använder. För att synka:

1. Skapa ett gratis projekt på [supabase.com](https://supabase.com).
2. Kör innehållet i `supabase/schema.sql` i **SQL Editor**.
3. Lägg projektets URL och *anon public key* i `src/config.ts`.
4. Skapa ett konto under *Inställningar → Synk mellan enheter* och logga in med samma konto
   överallt.

Synken skickar upp ändringar i omgångar om högst 400 kB, hämtar i små sidor, provar om vid
nätfel och sparar framsteg löpande, så den klarar även stora importer.

## Utveckling

```bash
npm install
```

```bash
npm run dev
```

Enhetstester (logik, schemaläggning, ljudplan, synk mot en låtsasserver):

```bash
npm test
```

Webbläsartester (Playwright; bygger appen och kör 24 scenarier: första passet, lyssningsövningar, repetitionspass, pausat pass, import av AI-svar, eget uttal, framstegsfält och meny, streak freeze, röstval,
fel svar och förväxlingar, svit och ordlista). Första gången behövs webbläsaren:

```bash
npx playwright install chromium
```

```bash
npm run e2e
```

Prestandamätning (inte en del av testerna): importerar båda ordlistorna, gör alla 828 ord till
repetitioner och kör 30 svar med sex gånger långsammare processor. Skriver ut skripttid och långa
uppgifter på huvudtråden, så att två versioner går att jämföra:

```bash
npm run perf
```

Testerna körs automatiskt för varje pull request och före varje publicering (se
`.github/workflows/`).

### Struktur

| Mapp / fil | Innehåll |
|---|---|
| `src/srs.ts` | FSRS, färdigheter, omprov, övningsval |
| `src/session.ts` | passets kö, övningar, rättning, förväxlingar |
| `src/streak.ts` | ljudets nivå efter svitens längd (ren logik, testbar) |
| `src/furigana.ts` | lägger läsningen över rätt kanji: väger alla uppdelningar mot kända läsningar och mellanslagen i läsningen |
| `src/kanjiReadings.ts` | läsningar för cirka 3 150 kanji, ur [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) © EDRDG, [CC BY-SA 4.0](https://www.edrdg.org/edrdg/licence.html) |
| `src/fx.ts` | ljudmotor (med reglerna för iPhone), uppläsning, ljuddiagnos, partiklar och fyrverkerier |
| `src/store.ts`, `src/syncCore.ts`, `src/sync.ts` | lagring (svarsloggarna läses in i bakgrunden efter start), synkkärna och Supabase-koppling |
| `src/importer.ts` | import av ordlistor och tilläggsfiler, AI-instruktionen |
| `src/ui/` | skärmarna |
| `e2e/` | webbläsartester |
| `ordlistor/` | ordlistor och tillägg |
