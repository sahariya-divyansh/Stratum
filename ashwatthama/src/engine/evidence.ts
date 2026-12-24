/**
 * What the research says each sign is worth. This table is the single source for the engine's
 * weights, the simulated world, and the chart on the research page.
 *
 * `d` is the average shift when someone lies, in units of that person's own answer-to-answer
 * variation. `tau` is how much the shift differs between people: when it is larger than `d`, a good
 * part of the population moves the other way. Values are set at or below the published averages,
 * because Luke (2019) shows the published averages are probably inflated.
 */
export type Channel = 'pulse' | 'breath' | 'eyes' | 'face' | 'head' | 'timing' | 'sensor';

export type CueId =
  | 'pulse'
  | 'breath'
  | 'blinkDuring'
  | 'blinkAfter'
  | 'gaze'
  | 'lips'
  | 'brow'
  | 'bursts'
  | 'head'
  | 'delay'
  | 'surprise'
  | 'pauses'
  | 'length'
  | 'sweat'
  | 'detail';

export interface Cue {
  id: CueId;
  channel: Channel;
  name: string;
  /** The change in plain words, about "them". The interface swaps in "you" where it needs to. */
  up: string;
  down: string;
  d: number;
  tau: number;
  /**
   * How far a truthful person can drift on a touchy question, in the same units. This is what
   * makes nervous honest people look guilty, so the engine budgets for it.
   */
  touchy: number;
  /** Typical answer-to-answer variation in the raw unit. Steadies the baseline when it is short. */
  scale: number;
  refs: readonly string[];
  why: string;
}

export const CUES: readonly Cue[] = [
  {
    id: 'pulse',
    channel: 'pulse',
    name: 'Heart rate during the answer',
    up: 'their pulse rose more than usual',
    down: 'their pulse rose less than usual',
    d: 0.4,
    tau: 0.45,
    touchy: 0.35,
    scale: 3,
    refs: ['speth2021', 'chi2026'],
    why: 'In 70 recorded interviews, pulse alone sorted lies from truths 63.4% of the time. It was the best camera sign tested, and adding eye movements did not improve it.',
  },
  {
    id: 'breath',
    channel: 'breath',
    name: 'Breathing before the answer',
    up: 'they breathed more deeply than usual before answering',
    down: 'they held their breath or breathed lightly before answering',
    d: -0.15,
    tau: 0.35,
    touchy: 0.25,
    scale: 0.35,
    refs: ['meijer2014', 'kleinselle2016'],
    why: 'Holding back an answer quiets the breath. The evidence is strong for silent hidden-knowledge tests and much thinner for open interviews, so it counts for little here.',
  },
  {
    id: 'blinkDuring',
    channel: 'eyes',
    name: 'Blinks during the answer',
    up: 'they blinked more than usual',
    down: 'they blinked less than usual',
    d: -0.2,
    tau: 0.4,
    touchy: 0.2,
    scale: 1,
    refs: ['leal2008', 'perelman2014', 'depaulo2003'],
    why: 'Mental effort suppresses blinking. Two studies found fewer blinks during lies, but the big meta-analysis found a tiny change in the other direction.',
  },
  {
    id: 'blinkAfter',
    channel: 'eyes',
    name: 'Blinks just after the answer',
    up: 'they blinked in a flurry straight after answering',
    down: 'they blinked less than usual after answering',
    d: 0.12,
    tau: 0.35,
    touchy: 0.2,
    scale: 1,
    refs: ['leal2008', 'perelman2014'],
    why: 'One study saw a burst of blinks once the lie was over. A later study could not repeat it.',
  },
  {
    id: 'gaze',
    channel: 'eyes',
    name: 'Looking away',
    up: 'they looked away more than usual',
    down: 'they looked away less than usual',
    d: 0.03,
    tau: 0.15,
    touchy: 0.2,
    scale: 0.15,
    refs: ['depaulo2003', 'gdrt2006', 'wiseman2012'],
    why: 'People in 58 countries say liars look away. Measured properly, the difference is almost nothing, so this is shown but barely counted.',
  },
  {
    id: 'lips',
    channel: 'face',
    name: 'Pressed lips',
    up: 'they pressed their lips together more than usual',
    down: 'their lips stayed looser than usual',
    d: 0.16,
    tau: 0.3,
    touchy: 0.2,
    scale: 0.06,
    refs: ['depaulo2003'],
    why: 'One of the few facial signs that held up across studies, though it is small.',
  },
  {
    id: 'brow',
    channel: 'face',
    name: 'Brow movement',
    up: 'their brow moved more than usual',
    down: 'their brow stayed stiller than usual',
    d: 0.12,
    tau: 0.4,
    touchy: 0.25,
    scale: 0.07,
    refs: ['shuster2021'],
    why: 'Muscle sensors found that some people leak through the brow and others through the cheeks. Which one differs by person, so this only becomes useful after the practice test.',
  },
  {
    id: 'bursts',
    channel: 'face',
    name: 'Flashes of expression',
    up: 'they showed more split-second expressions than usual',
    down: 'they showed fewer split-second expressions than usual',
    d: 0,
    tau: 0.15,
    touchy: 0.15,
    scale: 1,
    refs: ['speth2021', 'burgoon2018', 'jordan2019'],
    why: 'Famous from television, but at chance level when tested. Shown for interest and given no weight.',
  },
  {
    id: 'head',
    channel: 'head',
    name: 'Head movement',
    up: 'they moved their head more than usual',
    down: 'they held their head stiller than usual',
    d: 0.08,
    tau: 0.4,
    touchy: 0.25,
    scale: 0.35,
    refs: ['vanderzee2019', 'sporer2007'],
    why: 'Studies disagree. Motion-capture suits found liars move more, while a meta-analysis found slightly less nodding.',
  },
  {
    id: 'delay',
    channel: 'timing',
    name: 'Pause before answering',
    up: 'they took longer than usual to start answering',
    down: 'they started answering faster than usual',
    d: 0,
    tau: 0.35,
    touchy: 0.4,
    scale: 0.65,
    refs: ['rosa2026', 'depaulo2003', 'sporer2006'],
    why: 'Prepared lies come out fast and unprepared ones slowly, and a camera can’t know which it is looking at. So on ordinary questions this is shown and not counted.',
  },
  {
    id: 'surprise',
    channel: 'timing',
    name: 'Pause before a surprise question',
    up: 'they took longer than usual to answer a surprise question',
    down: 'they answered a surprise question faster than usual',
    d: 0.3,
    tau: 0.35,
    touchy: 0.3,
    scale: 0.65,
    refs: ['rosa2026', 'depaulo2003', 'suchotzki2017'],
    why: 'Making something up takes time. When 60 people were asked questions they hadn’t expected, this alone ranked liars above honest people 67% of the time. Everyone slows down though, so it is only compared with surprise questions you know the answer to.',
  },
  {
    id: 'pauses',
    channel: 'timing',
    name: 'Silence inside the answer',
    up: 'they paused more than usual while answering',
    down: 'they paused less than usual while answering',
    d: 0.25,
    tau: 0.35,
    touchy: 0.2,
    scale: 0.13,
    refs: ['rahayu2026', 'depaulo2003'],
    why: 'In 196 recorded testimonies, lies held more silence than the truth in 65% of matched answers. Older studies found no difference, so it counts for about half of that. Lips hide it, so it needs the microphone.',
  },
  {
    id: 'length',
    channel: 'timing',
    name: 'Length of the answer',
    up: 'they gave a longer answer than usual',
    down: 'they gave a shorter answer than usual',
    d: -0.35,
    tau: 0.4,
    touchy: 0.2,
    scale: 0.65,
    refs: ['depaulo2003', 'rahayu2026'],
    why: 'Liars say less. It is one of the larger effects in the biggest review of the field, and it held again in 2026: when 196 people answered the same question both ways, the lie was shorter 65% of the time.',
  },
  {
    id: 'sweat',
    channel: 'sensor',
    name: 'Skin conductance (sensor)',
    up: 'their skin conductance jumped more than usual',
    down: 'their skin conductance moved less than usual',
    d: 0.55,
    tau: 0.45,
    touchy: 0.4,
    scale: 0.5,
    refs: ['meijer2014'],
    why: 'The strongest body signal in hidden-knowledge research. Needs a finger sensor.',
  },
  {
    id: 'detail',
    channel: 'sensor',
    name: 'Richness of detail (your rating)',
    up: 'they gave more detail than usual',
    down: 'they gave less detail than usual',
    d: -0.45,
    tau: 0.4,
    touchy: 0.15,
    scale: 1.8,
    refs: ['verschuere2023', 'depaulo2003'],
    why: 'The best single sign for a human listener. Nine studies found that people who judged only the amount of detail beat people who went with their gut.',
  },
] as const;

export const cue = (id: CueId): Cue => CUES.find((c) => c.id === id)!;

/**
 * Hidden-knowledge test: average shift per viewing of the item someone is hiding, compared with the
 * other items. Set so that eight viewings reproduce the pooled lab effects in Meijer et al. (2014):
 * heart rate 0.89, breathing 1.11, skin conductance 1.55.
 */
export interface HiddenCue {
  id: 'pulse' | 'breath' | 'blink' | 'sweat';
  channel: Channel;
  name: string;
  d: number;
  tau: number;
  refs: readonly string[];
  why: string;
}

export const HIDDEN_CUES: readonly HiddenCue[] = [
  {
    id: 'pulse',
    channel: 'pulse',
    name: 'Heart slows',
    d: -0.36,
    tau: 0.2,
    refs: ['meijer2014', 'kleinselle2016', 'gamer2012'],
    why: 'Holding back recognition slows the heart for up to 15 seconds.',
  },
  {
    id: 'breath',
    channel: 'breath',
    name: 'Breath quiets',
    d: -0.46,
    tau: 0.22,
    refs: ['meijer2014', 'kleinselle2016'],
    why: 'Breathing gets slower and shallower for about ten seconds.',
  },
  {
    id: 'blink',
    channel: 'eyes',
    name: 'Blinks pause',
    d: -0.1,
    tau: 0.2,
    refs: ['rosenzweig2019', 'rosenzweig2020', 'kleinselle2023', 'rsvp2023'],
    why: 'Familiar things hold back the next blink. Found in some labs and not in others, so it counts for little.',
  },
  {
    id: 'sweat',
    channel: 'sensor',
    name: 'Skin conductance jumps',
    d: 0.68,
    tau: 0.28,
    refs: ['meijer2014'],
    why: 'The classic sign. Needs a finger sensor.',
  },
] as const;
