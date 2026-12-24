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
| Timing | When the lips start and stop moving | `engine/speech.ts`, `engine/watcher.ts` |

Each number carries a reliability from 0 to 1: the share of its variation that is real change and not
measurement error. For the pulse this was fitted by comparing measured and true changes in simulated
people. Below a confidence of 0.25 a change in pulse says nothing, so it counts for nothing.

## From numbers to a reading

`src/engine/fusion.ts` adds up log-likelihood ratios.

1. The person's answers that are known to be true give a normal value and spread for every sign.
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
