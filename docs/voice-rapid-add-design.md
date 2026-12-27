# Hands-free Rapid Add: "read the bottle aloud" (design, 2026-12-27, #1023)

**Status: design only. Nothing here is built, no model was called and no price was looked up.** The
API route `POST /api/voice` answers 501 `voice_not_available`. The owner chooses the engine first
(section 9).

The idea is the owner's (November 2026): the phone lies beside the bin, he picks up a bottle, says
"Mooncat, The Reaper", hears "The Reaper, added" and picks up the next. A throwaway listening test was
written in November and paused before it ever ran, so **the one question everything hangs on is still
open: does a phone hear shade names well enough?** They are puns, foreign words and made-up spellings
("Lincoln Park After Dark" is easy; "Mooncat Hades' Ferryman" and "ILNP Cygnus Loop" may not be).

## 1. What it is, and what it is not

- One more way to say *which bottle this is*, inside inventory mode (#533). It gives a brand and a
  shade name; the server matches them with the matcher the photos use.
- Not an assistant. No "delete my last one", no "show me pink holos". The old `VoiceCommand` type in
  `packages/shared/src/types/voice.ts` (add, update, delete, search) should go when this is built.
- Not a second flow. The shelf, the review pass, the exact undo and the limits of inventory mode
  (`docs/agents/capture-barcodes-bottle.md`, "Inventory mode") are used as they are.

## 2. The two engines

| | A. On the device | B. Azure Speech |
|---|---|---|
| Expo app | `expo-speech-recognition`: Apple's and Android's own recognizer, `requiresOnDeviceRecognition` | Record a phrase, send it to our API, which calls Azure |
| Web | The browser's `SpeechRecognition`. Not available in every browser, and some send the audio to their maker unless `processLocally` is asked for and supported | Record with `MediaRecorder`, same API route |
| What leaves the phone | Nothing but the recognized text, which goes to our API as a typed name does | The recording of each phrase, to our API and on to Azure Speech |
| Knows our words | A short list of hints (`contextualStrings`): brand names, not 7,000 shade names | A phrase list: Microsoft gives 70,000 characters or about 5,000 phrases for real-time, more for fast transcription. Enough for one brand's shade names, or most of the catalog's |
| Works offline | The hearing does; the match still needs the API | No |
| Cost | None | Paid per hour of audio. **List price: to be checked by the owner.** Terraform already defines a Speech account (`azurerm_cognitive_account.speech`); the app setting holds a placeholder key |
| Needs | iOS: microphone and speech permission, and the on-device model of the language. Android: 12 or later, and a language download the first time | A key in Key Vault, a cap per person like the photo cap, privacy text |

Checked in the documentation on 2026-12-27: the MDN page for `SpeechRecognition`, the README of
`expo-speech-recognition`, and Microsoft's pages on phrase lists and on speech data and privacy. **Not
checked:** which browsers support on-device recognition today, Apple's current time limit per
request (about a minute for years; one phrase is a few seconds), and how any of it hears our names.

The site also refuses the microphone today: `permissions-policy: microphone=()` in
`apps/web/public/staticwebapp.config.json`. The web version needs that changed to `self`.

## 3. How a bottle goes

Beside inventory mode's flow as it is now. "Says" is the phone's own voice, as with "Say each result
out loud" (`lib/speak.ts`: never a voice that sends the text away). The microphone is closed while the
phone speaks, or it hears itself.

| Step | The person says | The phone does | The phone says |
|---|---|---|---|
| Start | (taps "Read them aloud" in the run's bar) | Asks for the microphone once, then listens. A dot and "Listening" stay on screen | "Listening. Say the brand and the name." |
| A bottle | "Mooncat, The Reaper" | Shows the text as it is heard, looks it up | |
| Sure, new | | Adds it, as a confident photo match does | "The Reaper, added" |
| Sure, owned already | | Holds it on the shelf (`owned`), as now | "You have The Reaper. On the shelf" |
| Near-duplicate, wishlist, had before | | Holds it with the same reason as now | "The Reaper, on the shelf" |
| Several fit | | Waits for one answer | "The Reaper or The Reaper's Bride?" |
| | "The first", or the name again | Adds or holds it | "The Reaper, added" |
| Not sure after a second try | | Holds it (`unknown`) with what was heard | "I'll keep that one for later" |
| Not in the catalog | | Holds it (`create`) with the brand and the name as heard | "Not in the catalog. On the shelf" |
| Same brand again | "Next, Blood Orange" or only the name | Keeps the brand of the last sure bottle for a name alone | as above |
| Mistake | "Undo" | The exact undo of the last add | "Took back The Reaper" |
| Stop | "Stop", or a tap | Closes the microphone | "12 added, 3 waiting" |

Only four words are commands: *undo*, *stop*, *again*, *skip*. Each has a button that does the same.
A shade can be called "Again", so a command counts only when it is the whole phrase and no question
is open.

Voice and camera do not run together in the first version. Someone who wants a photo for a bottle
("I can't read it") taps the camera, which is there as before.

## 4. How a spoken name is matched

- The phone sends its best few hearings of the phrase, in order, with the session: a new evidence
  source, *spoken*. **It must not be sent as a typed name.** A typed name is never doubted by the
  matcher; a heard one has to be.
- The server splits off the brand (names, aliases and "ways to say it": O-P-I, "moon cat"), then
  compares the rest with that brand's names. The November test has a working brand splitter with 41
  brands to start from; the aliases belong in the database (`brand_alias`), not in the app.
- Spelling similarity is not enough: "Hades" and "Haiti's" are close to the ear, not to the eye. It
  needs a sound-alike comparison (a phonetic key per name, stored beside `name_key`), which does not
  exist yet and is the main new server code.
- **When it may add without a tap:** the brand is known, one name of that brand is the best by spelling
  *or* by sound, and it leads the next by a clear margin. Everything else asks or waits. No color
  confirms a spoken name, so its bar must be higher than a photo's.
- A language model is the last resort, for a phrase nothing matched, and only if the owner wants to
  pay for it. Leave it out of the first version.
- The lookup is database work, like `/check`. It makes no paid call with engine A.

## 5. Privacy

- **Audio is never stored,** by us, with either engine: no file, no blob, no log. With A it never
  leaves the device; the app refuses to start when only a recognizer that sends audio is there, and
  says why. With B it passes through our API in memory; Microsoft states that real-time and fast
  transcription keep neither audio nor text after the answer.
- The text of what was heard is stored with the scan, as a photo's text is, because it is needed to see
  why a match was wrong. It goes when the account goes. It can hold what someone else in the room
  said, so phrases that matched nothing are kept only on the device's shelf.
- The microphone is open only during a run, with a sign on the screen, and closes on stop, on a
  locked screen, when the app goes to the back, and after two quiet minutes.
- The privacy page says nothing about sound today. Its text must change before the first tester
  uses this, with either engine. That is the owner's text.

## 6. When something goes wrong

| What | What the person sees or hears |
|---|---|
| Microphone refused | "Rapid Add can't hear you. Allow the microphone in Settings, or use the camera." The camera works as before |
| No recognizer, or only one that sends audio away | The button is not offered; the camera flow is unchanged |
| The language is not on the phone yet (Android) | "Your phone needs to download English first", with the system's dialog |
| Too noisy, or nothing heard | After 8 seconds, a soft tone, once. It does not nag |
| Heard, but nothing like a polish ("pass me the remover") | Nothing is added and nothing is said; the text shows on screen for a moment |
| No connection | "No connection. I'll wait." The phrases heard so far stay on the shelf |
| The answer is lost after an add was sent | As in inventory mode now: the bottle is on the shelf before its add is sent |
| A call comes in, or headphones are pulled out | The run pauses; "Paused. Say or tap Carry on" when it returns |
| The cap is reached (B only) | The run stops, keeps everything, and says when it can go on |

## 7. Accessibility

- Everything said is also on screen, in the live region inventory mode already has; everything that can
  be said has a button of at least 44 px.
- With VoiceOver or TalkBack on, the screen reader and the phone's voice would talk over each other:
  use the screen reader's own announcement then, and listen only after it ends.
- People who do not speak clearly, or in a shared room, lose nothing: it is one switch in a run, off by
  default, beside the camera.
- Names are read back by a voice that will mispronounce them, so the text on screen is large.

## 8. Testing

1. **The listening test comes first.** 50 real names from at least 8 brands (10 easy, 25 usual, 15
   hard), read by two people in a quiet and in a normal room, on one iPhone and one Android phone.
   Score each phrase: right first, right in the best five, wrong. **Go on when at least 80% are right
   first, 95% are in the best five, and the matcher would have added none wrongly.** Below that, the
   design is a "say it instead of typing it" field, which is still useful and much smaller.
2. Matching is a pure function of (hearings, catalog): unit tests with recorded *text*, never audio.
   Keep the phrases of step 1 as its fixture set, as the bottle photos are for the reader.
3. Zero wrong automatic adds on that set, the same gate as inventory mode.
4. The page is tested with a fake recognizer that plays a list of phrases; the states of section 6
   each get a case. A browser test cannot check hearing; a real phone must.
5. Count automatic adds and their undos per source (photo, voice) as inventory mode does.

## 9. Size and recommendation

| Part | Rough size |
|---|---|
| Listening test: fix and run the paused spike | half a day, plus the owner's phone and half an hour of reading. Needs his okay for an iOS build |
| Sound-alike matching and the spoken evidence on the server | 2 to 3 days |
| Expo app: listening, the run, the states | 3 to 4 days. **Inventory mode is web only today**, so the app needs it first (about a week, its own task) |
| Web: the same with the browser's recognizer | 2 days; useful only where recognition stays on the device |
| Engine B: route, key, cap, cost alarm, privacy text | 2 days more, and a running cost |

**Recommendation: engine A, in the Expo app, after the listening test; engine B only if that test
fails on hearing and not on matching.** On the device it is free, private by construction, quick, and
needs no key, cap or contract. Its weak side is the short hint list, and the sound-alike matching is
meant to make up for that. B hears with thousands of our names as hints, and is the honest fallback
if A mishears them, at a price and with recordings leaving the phone.

Order: listening test → decision → sound-alike matching → inventory mode in the app → voice in it.

**For the owner to decide:** (1) engine A or B, or keep it parked; (2) an iOS build for the listening
test; (3) with B, the price and a monthly limit; (4) the privacy text; (5) whether a spoken name may
ever add without a tap, or only fills the shelf.

The paused test is uncommitted in the worktree `magical-rhodes-2a2059`
(`apps/mobile/src/lib/voice-spike.ts`, `apps/mobile/src/app/(app)/voice-spike.tsx`). Do not prune that
worktree before the listening test has run.
