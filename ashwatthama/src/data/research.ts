/**
 * The research, written once. The site and docs/RESEARCH.md are both made from this file.
 * [id] marks a source from references.ts.
 */
export interface Topic {
  id: string;
  title: string;
  body: readonly string[];
  /** What the finding changed in the software. */
  so: string;
}

export const TOPICS: readonly Topic[] = [
  {
    id: 'mind',
    title: 'What happens when someone lies',
    body: [
      'The truth usually comes to mind first. To lie, a person has to hold it back, decide what to say in its place, build that, and then act sincere, all while guessing what the listener already knows [walczyk2014]. That takes effort, so answers slow down. Across 114 studies with button-press tasks the slowdown was large [suchotzki2017].',
      'Preparation changes everything. In a 2026 experiment 60 people described an event from their life, and 31 of them were lying. Surprise questions took the liars 2.8 times as long as simple control questions, and the honest people 2.1 times. On questions they had seen coming, the liars were the faster ones [rosa2026].',
      'Two other things go on at the same time. Some liars get nervous. And nearly all of them try to look normal, which means holding their body in check. Skin conductance reacts to simply recognising something, while a slower heart and quieter breathing track the effort of hiding it [kleinselle2016].',
      'None of this is unique to lying. Hard questions cause effort and accusations cause nerves in honest people too. Decades of work have not found a sign that appears only when someone lies, and no theory gives a good reason to expect one [suchotzki2024].',
    ],
    so: 'It never says someone is lying. It says how far they moved from their own normal, and which way that points. Surprise questions are only ever compared with other surprise questions.',
  },
  {
    id: 'signs',
    title: 'How much each sign is worth',
    body: [
      'The largest review looked at 158 signs across 1,338 measurements. The typical effect was tiny: 0.10 on a scale where 0.8 counts as large. Only 3 of the 88 best-studied signs passed 0.40 [depaulo2003]. Liars said less, gave fewer details, had larger pupils and tenser voices, and pressed their lips together slightly more.',
      'Saying less is the one that keeps coming back. In 2026, 196 people from six regions of Indonesia told the truth and lied about the same filmed theft. Asked the same question both ways, their lie was the shorter answer 65% of the time and held more silence 65% of the time [rahayu2026].',
      'Even those numbers may be too high. A 2019 simulation showed that small studies plus a preference for exciting results could produce the published record even if no sign worked at all [luke2019] [gelman2019].',
      'Combining signs helps. Across 144 results, the best combinations separated lies from truths about 68% of the time [hartwig2014]. People left to their own judgement manage 54%, and professionals do no better [bond2006].',
    ],
    so: 'Every sign starts from its published strength or a little below it, and none can decide a reading alone.',
  },
  {
    id: 'myths',
    title: 'Signs that don’t work',
    body: [
      'Looking away. People in 58 countries name it as the mark of a liar [gdrt2006]. Measured 32 separate times, eye contact differs by 0.01 on average [depaulo2003].',
      'Looking up and to the right. Three separate studies found nothing [wiseman2012].',
      'Micro-expressions. They are rare, they show up in honest people as well [burgoon2018], and training people to spot them left accuracy slightly below chance [jordan2019]. In 70 filmed interviews a detector for them also scored at chance [speth2021].',
      'Stress in the voice. Two commercial programs were tested on 319 people in a jail and did no better than guessing [damphousse2007].',
    ],
    so: 'Looking away and flashes of expression are shown on screen, because people expect them, and given almost no weight.',
  },
  {
    id: 'camera',
    title: 'What a camera can see',
    body: [
      'Each heartbeat pushes a little more blood into the skin and changes its colour by less than one percent. The method used here removes lighting and movement and keeps what is left [wang2017]. On standard test videos it is off by about 4 beats a minute. On phone videos with mixed light, movement and skin tones it is off by about 12 [liu2022]. Shorter windows and careful settings bring the easy case down to 1 or 2 [prism2025].',
      'The spot between the eyebrows beat 27 other parts of the face for this, during both movement and mental tasks [li2024].',
      'Darker skin reflects less light, so the signal is weaker and the error is larger. One comparison reports errors rising from about 5 beats a minute on light skin to 14 on dark skin with methods like this one [bondarenko2025] [dasari2021].',
      'Blinks are easy to count from the shape of the eyelids [soukupova2016]. Where someone is looking is harder: webcams miss by 1.4 to 4 degrees [webcam2023]. Pupil size, one of the better signs, can’t be read reliably with an ordinary camera in dark brown eyes.',
      'Lips show when someone starts and stops talking to within about a fifth of a second. They don’t show pauses. Mouths keep moving while the voice is silent, so the camera caught 31% of the longer pauses in real narration, and a microphone caught 92% [grid2006] [avbook2023].',
    ],
    so: 'It scores its own confidence in the pulse and ignores it when the light is poor. A heart-rate strap can take over, which removes the skin-tone problem. The microphone is optional, and only its loudness is used.',
  },
  {
    id: 'machines',
    title: 'How well machines have done',
    body: [
      'Published claims run from 51% to 100% [constancio2023], and a review of 28 face-based systems found that many never explain why they chose the features they did [delmas2024]. The high ones rarely survive a change of scene. In a 2026 international challenge, models were tested on people and settings they had not seen. The winner reached 71%, second place 58% and third 57% [svc2026]. When models trained on one public dataset were tested on another, the best combination averaged 59% [guo2024]. Big video-and-language models struggle with the visual side too [miah2025].',
      'Part of the problem is the data. The most used courtroom dataset has 121 clips [perezrosas2015], and a model that only guesses whether the speaker is a man or a woman does about as well on it as published lie detectors [mambreyan2022] [camara2022]. Newer collections use game shows, where the stakes are laughs [guo2023].',
      'This project’s own signals show the same thing on those clips. They score 69% when a speaker can appear in both training and testing, and 55% on speakers they have never met, which is no better than guessing.',
      'The study closest to this project filmed 70 people through 24 questions each. Pulse from the camera sorted lies from truths 63.4% of the time [speth2021]. Counting from the paper’s own numbers, always answering “truth” would have scored 57%. A smaller 2026 study reached 66.7% [chi2026].',
      'Text is no easier. A review of 25 years and 6,136 models put the average at 74% and found that large language models had not raised it. The authors see a ceiling at 70 to 75% [loconte2026].',
    ],
    so: 'If this tool ever shows 95% accuracy, something is wrong with the test. The practice mode scores it on you, with answers it has never seen.',
  },
  {
    id: 'asking',
    title: 'Asking the right way beats watching harder',
    body: [
      'The best-supported method doesn’t ask “did you do it?”. It shows a detail only a guilty person would recognise, hidden among similar ones, and checks whether the body singles it out [meijer2014]. Under good lab conditions it wrongly accuses about 4% of innocent people and misses about 17% of guilty ones [benshakhar2003]. Those numbers come from wired sensors, not a camera. The ordinary polygraph, which compares accusing questions with embarrassing ones, still has no agreed error rate [iacono2019].',
      'It has a second advantage. Innocent people have no reason to react more to one item than another, so the chance of a false alarm can be worked out from the shuffled order alone.',
      'In open conversation, one habit helps listeners more than any other: ignore the face and judge only how much detail there is. Nine studies found that people who did this beat people who used everything they noticed [verschuere2023].',
      'Surprise questions and telling a story backwards may help too. One review put them at 71% against 56% for ordinary questioning [vrij2017]. Later reviews found a benefit of only a few points [levine2018] [macgiolla2021]. Asking for details that can be checked has some support [palena2021].',
    ],
    so: 'The hidden-word test is built this way and works out its own chance of a false alarm. In interviews it suggests the next question and lets you rate the detail yourself.',
  },
  {
    id: 'fair',
    title: 'Who gets misread',
    body: [
      'Autistic adults telling the truth were seen as more deceptive than other people by 1,410 viewers. No single behaviour explained it [lim2021]. Nervous people, people who are ill or tired, and people speaking a second language face the same risk.',
      'Culture matters less than people think for the signs themselves. Whole-body movement went with guilt in both South Asian and White British volunteers [vanderzee2019], and lies sounded thinner in Hindi and in English [dando2023]. How people talk in a second language does shift, which can fool a listener.',
      'Being told that a machine suspects someone changes behaviour. People who ask for its opinion tend to accuse when it does [vonschenk2024], while others overrule it exactly when it is most sure [loconte2025].',
      'Rare lies make everything worse. Most people tell few lies, and a small group tells most of them [serota2010]. If 1 person in 20 lies, even a fairly good detector mostly accuses honest people. The US National Research Council warned about exactly this when it reviewed the polygraph [nrc2003] [apa].',
    ],
    so: 'Every reading that leans toward a lie comes with an innocent explanation, and the accuracy page lets you see who gets accused when lies are rare.',
  },
  {
    id: 'law',
    title: 'What the law says',
    body: [
      'India. In Selvi v State of Karnataka (2010) the Supreme Court held that forcing someone to take a polygraph, brain-mapping or narco test breaks the right against self-incrimination in Article 20(3). A volunteer still gets safeguards [selvi2010].',
      'European Union. Since February 2025 it is illegal to use AI to infer emotions at work or in schools, apart from medical and safety uses. Lie detectors used by police or at borders count as high risk [aiact].',
      'The record so far is not encouraging. A European border trial flagged a reporter who had answered every question honestly, marking four of sixteen answers as false [intercept2019]. Its developers had tested it on 32 people [techreview2020] [sanchez2019].',
    ],
    so: 'The interview asks for the other person’s agreement before the camera starts. It isn’t built for hiring, policing, schools or borders.',
  },
  {
    id: 'others',
    title: 'Tools like this one',
    body: [
      'Truthsayer is a free Python program from 2022 that reads pulse, blinks, gaze and lips and compares them with a baseline [truthsayer]. LiarLiar sells something similar for video calls, with no published test results that we could find [liarliar]. EyeDetect tracks the eyes with special hardware and claims about 86%, and critics point out that the supporting studies come from people connected to the company [nextgov2018].',
      'What is different here: it works out a real chance level for each test, learns one person’s own tells, publishes simulated results including the ones that make it look bad, and says “can’t tell” most of the time.',
    ],
    so: 'Everything runs in the browser, and the code and every experiment are open to check.',
  },
  {
    id: 'name',
    title: 'Why it is called Ashwatthama',
    body: [
      'In the Drona Parva, Yudhishthira tells Drona clearly that Ashwatthama is dead and then, too quietly to hear, adds the word elephant. Until that moment his chariot had stayed four fingers above the earth. After it, his horses touched the ground [ganguli]. In the critical edition the line is 7.164.106.',
      'Ashwatthama is also said to have been born with a gem on his forehead [gem]. By coincidence that is where a camera reads the pulse best.',
    ],
    so: 'The wheel on screen floats four fingers high for an honest reading and comes down as the reading leans the other way.',
  },
];
