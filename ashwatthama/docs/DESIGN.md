# How it works

```
camera ─► reader worker ─► numbers per frame ─► engine worker ─► readings ─► stage and words
          (face model)      (no image kept)      (recorder, tests)
simulated person ───────────────┘
```

Everything runs in the browser. There is no server, no account and no upload.

## From picture to numbers

`src/camera/reader.worker.ts` runs Google's Face Landmarker (478 points, 52 expression scores, head
pose) and reduces each frame to about thirty numbers: average skin colour in four regions, eye
openness, lip gap, a few expression scores, head angles, and how far the chest moved. The frame goes
back to the page for display and is then dropped.

| Signal | Method | File |
|---|---|---|
| Pulse | POS projection on four skin regions, short-time spectrum, two-pass Viterbi tracking | `engine/pulse.ts`, `engine/ridge.ts` |
| Breath | Sub-pixel vertical motion of the chest, or the slight bob of the head | `engine/breath.ts` |
| Blinks | Eye openness against the person's own open level | `engine/eyes.ts` |
| Face | Lip pressing and brow level, with the effect of head turns removed | `engine/features.ts` |
| Timing | How fast the lips move, or the microphone's loudness when it is on | `engine/speech.ts`, `engine/watcher.ts` |

Each number carries a reliability from 0 to 1: the share of its variation that is real change and not
measurement error. For the pulse this was fitted by comparing measured and true changes, in simulated
people and in real webcam video with a finger sensor. Below a confidence of 0.26 a change in pulse says
nothing, so it counts for nothing.

## From numbers to a reading

`src/engine/fusion.ts` adds up log-likelihood ratios.

1. The person's answers that are known to be true give a normal value and spread for every sign.
   Two of the first five should be surprise questions, because their delay is a sign of its own.
2. Each real answer becomes a shift from that normal, in units of the person's own spread.
3. A sign's weight depends on its published strength, how much people differ, how much honest people
   react to touchy questions, and how reliable the reading was.
4. No sign can add more than 1.3 to the log-odds. Below 30% it says "leans truthful", above 70%
   "leans deceptive", and in between "can't tell".

`src/engine/personal.ts` replaces the published strengths with one person's own, learned from answers
where the software told them to lie or tell the truth. It scores itself by hiding each answer in turn,
then repeats the scoring with shuffled labels to see how often luck does as well.

`src/engine/hidden.ts` is the hidden-word test. It compares words only within the same round, and its
false alarm rate comes from reshuffling the order, not from a theory about liars.

## What real recordings changed

Everything here first ran on simulated people. Real ones then showed what the simulation had wrong.
The scripts are in `real/`, and each says where its data comes from.

- **Hearing people talk.** The first speech finder measured how much the gap between the lips varied.
  On synthetic faces it was nearly perfect. On 17 real speakers it noticed 74% of their sentences. Real
  lips move about a third as much as the simulated ones did, and a mouth that slowly falls open varies a
  lot without saying anything. It now measures speed, and noticed all of them.
- **Long pauses.** The watcher ended an answer after 1.4 seconds of silence. In recorded testimony 71% of
  the clips hold a longer silence than that, though some of it falls before or after the answer. Speech
  that starts again within four seconds now belongs to the same answer.
- **Surprise questions.** They slow honest people down too. Compared with easy questions, the delay sign
  leaned deceptive for 93% of honest people. They now have a sign of their own, and an ordinary delay is
  shown but not counted, because prepared lies come out fast.
- **Pauses.** Lies hold more of them, but lips hide them: against the true share of silence the camera
  scored a correlation of 0.03 and the microphone 0.89. So the sign exists only when the microphone is on.
- **The wrong rhythm.** On 40 real people the pulse tracker was worse on average than the textbook method,
  4.6 beats a minute against 2.0. It looks at many short windows, and sometimes settled on a rhythm that
  wasn't the heart. It now finds the usual rate from 20-second looks first, which halved the error on
  those people. On 40 new ones it still didn't beat the textbook: 4.3 against 3.3. What does hold up is its
  own doubt. It trusted 64% of the new readings, and 98% of those were within 5 beats.
- **Too much trust.** At its most confident the engine used to count a pulse change at 0.92 of full
  weight. On real and simulated people alike it only deserves about 0.75.
- **Spread.** One honest person's delays vary by 0.63 on a log scale, not the 0.45 assumed at first.
- **Small faces.** Below about 70 pixels wide, reading lips was no better than chance, so timing from
  lips fades out there.

The simulated people were then rebuilt to match: smaller lip movement, lips that lead and trail the
voice, mouths that keep moving through pauses, slower answers to surprises, and noisier timing.

## Things that were tried and dropped

- Adding the four skin regions together in phase before finding the pulse. It should cancel private
  noise, but shared lighting noise adds up as well. Error rose from 3.1 to 4.0 beats a minute.
- Measuring the pulse rise against the few seconds before a question. Those seconds still hold the
  previous answer's raised pulse, so several lies in a row cancelled out.
- Letting the "usual rate" steer the final heart-rate value. It removed wild errors but also flattened
  real changes by a third, so now it only chooses where to look.
- A neural network over all signals. There is no honest way to train one here: published models lose
  most of their accuracy on new faces, and training on the simulator would only teach it the simulator.

## The stage

`src/stage` is plain WebGL 2 with no 3D library. The rule is that nothing moves unless a signal moves
it. Heartbeats run outward along the branches as light, breathing swells the tree, blinks and
expressions grow twigs, and the wheel turns one notch per beat.
