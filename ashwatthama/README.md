# Ashwatthama

A camera that looks for signs of lying in a face, compares them with that person's own normal, and
says so when it can't tell. It runs entirely in the browser: no server, no account, no upload. It never
listens to the words, so it works in any language.

**Try it: [ashwatthama-nu.vercel.app](https://ashwatthama-nu.vercel.app)**

![A simulated person being questioned on the landing page](docs/images/hero.jpg)

> **Read this first.** Nobody can reliably detect lies from a face, and this can't either. On real court
> recordings it did no better than guessing. People manage about 54%, and the best system in a 2026
> international challenge reached 71% on new faces. This is a research toy with honest numbers. Don't use
> it to decide about anyone's job, relationship or freedom, and only point it at people who agreed.

## What it does

- **Find the word I'm hiding.** You secretly pick one of six words. It shows them in random order and
  works out which one your body treats differently. This is the method with the best evidence behind it.
- **Learn how I lie.** It asks questions and tells you when to lie. Then it learns your tells and
  scores itself on answers it hid from itself.
- **Interview someone.** You ask, it reads the answers against ones you know are true, suggests the
  next question, and explains every reading.

It reads pulse from tiny colour changes in the skin, breathing from the chest, blinks, lips and brow,
head movement, and how long answers take. Three sensors can be added: the device's own microphone, which
times answers far better than lips do, a Bluetooth heart-rate strap, and a home-made finger sensor. A new
one takes one small file.

![Camera check, hidden-word test and its result on a phone](docs/images/phone.jpg)

## How accurate is it?

<!-- results -->
**On real lies, no better than a coin flip.** 121 clips of court testimony from the
[Real-life Trial dataset](https://doi.org/10.1145/2818346.2820758) went through the app's own face reader.
108 showed a face well enough to measure. The analysis was committed before any result was seen.

| Real court testimony | Right side of a coin flip |
|---|---|
| Published signs, nothing learned | 46% (38 to 57) |
| Learned, tested on people it never met | 55% (48 to 65) |
| Learned, same people in training and testing (not a fair test) | 69% (52 to 80) |

It was a harder test than using the app: no known-true answers to compare with, a pulse in only 3 clips,
and verdicts that are not always the truth. It is still the only test of the whole camera on real lies.

**Timing is what held up.** Two teams published experiments in 2026 where people were told to lie or to be
honest: [60 people](https://doi.org/10.5281/zenodo.23689425) and [196 people](https://doi.org/10.5281/zenodo.24387696). They timed the answers, so this
tests the signs and not the app.

| When people lied | How often (50% is useless) |
|---|---|
| Slower than honest people on surprise questions | 67% (53 to 80) |
| Slower than honest people on questions they expected | 35% (21 to 49) |
| Shorter answer than their own truth, same question | 65% (61 to 69) |
| More silence than their own truth, same question | 65% (61 to 69) |

**It can tell when real people talk.** Checked on 33 people reading sentences with every word timed
([GRID](https://doi.org/10.5281/zenodo.3625687)) and on longer narration ([AVbook](https://doi.org/10.1121/10.0019460)).

| On people it was not tuned on | Watching lips | With the microphone |
|---|---|---|
| Sentences noticed | 100% | 100% |
| Start of speech, off by | 0.21 s | 0.08 s |
| Longer pauses noticed | 31% | 92% |

**It can read a real pulse.** 40 people on a webcam with a sensor on their finger
([MCD-rPPG](https://doi.org/10.1145/3746027.3758255)), none of them used to tune it.

| Off by, in beats a minute | Average | Middle |
|---|---|---|
| When it trusts itself, 64% of clips | 1.1 | 0.6 |
| All clips | 4.3 | 0.8 |
| Textbook method, all clips | 3.3 | 0.5 |

**On simulated people, better than that.** Measured on 16,300 simulated people. Ranges are 95% confidence.

| Interview, 5 known answers and 4 real ones | Right side of a coin flip | Gives a verdict | Right when it does | Honest people flagged |
|---|---|---|---|---|
| Typical room | 63% (61 to 66) | 17% | 75% | 3% |
| Good light, sitting still | 64% (59 to 68) | 21% | 80% | 1% |
| Dim room, handheld phone | 64% (60 to 69) | 9% | 91% | 0% |
| After 24 practice questions with the same person | 73% (69 to 76) | 43% | 87% | 4% |
| With the microphone on | 66% (63 to 70) | 23% | 78% | 3% |
| With microphone, finger sensor and detail rating | 74% (70 to 77) | 50% | 84% | 6% |
| Lying leaves no trace (control) | 49% (45 to 52) | 17% | 45% | 4% |
| The published effect sizes are wrong | 60% (57 to 64) | 13% | 65% | 2% |
| Someone cheating the known questions | 63% (59 to 67) | 20% | 68% | 5% |

| Hidden word, one of six (guessing gets 17%) | Finds it |
|---|---|
| 3 rounds, 3½ minutes | 46% (43 to 48) |
| 5 rounds, 5½ minutes | 56% (53 to 58) |
| 5 rounds with a finger sensor | 70% (65 to 75) |

With no word in mind at all, it called a standout 5% of the time. The design target is 5%.
<!-- /results -->

The simulated numbers show that the software does what it should in a world built from published research,
with cameras tuned to make the same pulse errors real ones do. They don't show that it catches real lies.
The practice test on your own face is the check that matters to you, and it says how often luck would have
done as well.

The camera path is tested separately. A synthetic face with a known pulse and known blinks is drawn as
video and fed through Google's face model in a real browser. Over two runs of about a minute, average pulse
error was 0.4 beats a minute, breathing was within 0.9 breaths a minute, and 36 of 38 blinks were found.
That is a clean, steady face, so expect real cameras to do worse.

## Run it

Needs Node 22.18 or newer.

```bash
npm install
npm run dev        # downloads the face model once, then opens a local server
```

The camera needs `https` or `localhost`. Add `?pace=20` to the address to run simulated people at 20
times normal speed.

```bash
npm test                      # unit tests
npm run build                 # production build in dist/
npm run e2e                   # drives the build in a real browser (needs Playwright)
npm run e2e:truth             # scores the camera path against a synthetic face
npm run simulate              # every accuracy experiment, about 20 minutes on 4 cores
npm run simulate -- --quick   # a tenth of it
npm run docs                  # rewrites RESEARCH.md and the numbers above
node real/extract.mjs …       # reads faces from a folder of real videos
node real/score.ts …          # and the checks on real people: score.ts, timing.ts, speech.ts
```

## Read more

- [Research](docs/RESEARCH.md): what is known about lying, with sources, and what each finding changed
- [How it works](docs/DESIGN.md): the engine, and the ideas that were tried and dropped
- [Adding a sensor](docs/SENSORS.md)

## The name

Say it ash-wat-THAH-ma. It is the name at the centre of an ancient story about a half-truth, where every word
said out loud was true and the important part was whispered.

## Licence

MIT. Google's face model (Apache-2.0) and the Anek typeface (OFL 1.1) are covered in [NOTICE](NOTICE.md).
