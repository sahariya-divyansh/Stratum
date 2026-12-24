# Research

What is known about spotting lies, and what this project does about it. Generated from `src/data/research.ts` by `npm run docs`.

## What happens when someone lies

The truth usually comes to mind first. To lie, a person has to hold it back, decide what to say in its place, build that, and then act sincere, all while guessing what the listener already knows [1]. That takes effort, so answers slow down. Across 114 studies with button-press tasks the slowdown was large [2].

Preparation changes everything. In a 2026 experiment 60 people described an event from their life, and 31 of them were lying. Surprise questions took the liars 2.8 times as long as simple control questions, and the honest people 2.1 times. On questions they had seen coming, the liars were the faster ones [3].

Two other things go on at the same time. Some liars get nervous. And nearly all of them try to look normal, which means holding their body in check. Skin conductance reacts to simply recognising something, while a slower heart and quieter breathing track the effort of hiding it [4].

None of this is unique to lying. Hard questions cause effort and accusations cause nerves in honest people too. Decades of work have not found a sign that appears only when someone lies, and no theory gives a good reason to expect one [5].

**What it changed here:** It never says someone is lying. It says how far they moved from their own normal, and which way that points. Surprise questions are only ever compared with other surprise questions.

## How much each sign is worth

The largest review looked at 158 signs across 1,338 measurements. The typical effect was tiny: 0.10 on a scale where 0.8 counts as large. Only 3 of the 88 best-studied signs passed 0.40 [6]. Liars said less, gave fewer details, had larger pupils and tenser voices, and pressed their lips together slightly more.

Saying less is the one that keeps coming back. In 2026, 196 people from six regions of Indonesia told the truth and lied about the same filmed theft. Asked the same question both ways, their lie was the shorter answer 65% of the time and held more silence 65% of the time [7].

Even those numbers may be too high. A 2019 simulation showed that small studies plus a preference for exciting results could produce the published record even if no sign worked at all [8] [9].

Combining signs helps. Across 144 results, the best combinations separated lies from truths about 68% of the time [10]. People left to their own judgement manage 54%, and professionals do no better [11].

**What it changed here:** Every sign starts from its published strength or a little below it, and none can decide a reading alone.

## Signs that don’t work

Looking away. People in 58 countries name it as the mark of a liar [12]. Measured 32 separate times, eye contact differs by 0.01 on average [6].

Looking up and to the right. Three separate studies found nothing [13].

Micro-expressions. They are rare, they show up in honest people as well [14], and training people to spot them left accuracy slightly below chance [15]. In 70 filmed interviews a detector for them also scored at chance [16].

Stress in the voice. Two commercial programs were tested on 319 people in a jail and did no better than guessing [17].

**What it changed here:** Looking away and flashes of expression are shown on screen, because people expect them, and given almost no weight.

## What a camera can see

Each heartbeat pushes a little more blood into the skin and changes its colour by less than one percent. The method used here removes lighting and movement and keeps what is left [18]. On standard test videos it is off by about 4 beats a minute. On phone videos with mixed light, movement and skin tones it is off by about 12 [19]. Shorter windows and careful settings bring the easy case down to 1 or 2 [20].

The spot between the eyebrows beat 27 other parts of the face for this, during both movement and mental tasks [21].

Darker skin reflects less light, so the signal is weaker and the error is larger. One comparison reports errors rising from about 5 beats a minute on light skin to 14 on dark skin with methods like this one [22] [23].

Blinks are easy to count from the shape of the eyelids [24]. Where someone is looking is harder: webcams miss by 1.4 to 4 degrees [25]. Pupil size, one of the better signs, can’t be read reliably with an ordinary camera in dark brown eyes.

Lips show when someone starts and stops talking to within about a fifth of a second. They don’t show pauses. Mouths keep moving while the voice is silent, so the camera caught 31% of the longer pauses in real narration, and a microphone caught 92% [26] [27].

**What it changed here:** It scores its own confidence in the pulse and ignores it when the light is poor. A heart-rate strap can take over, which removes the skin-tone problem. The microphone is optional, and only its loudness is used.

## How well machines have done

Published claims run from 51% to 100% [28], and a review of 28 face-based systems found that many never explain why they chose the features they did [29]. The high ones rarely survive a change of scene. In a 2026 international challenge, models were tested on people and settings they had not seen. The winner reached 71%, second place 58% and third 57% [30]. When models trained on one public dataset were tested on another, the best combination averaged 59% [31]. Big video-and-language models struggle with the visual side too [32].

Part of the problem is the data. The most used courtroom dataset has 121 clips [33], and a model that only guesses whether the speaker is a man or a woman does about as well on it as published lie detectors [34] [35]. Newer collections use game shows, where the stakes are laughs [36].

This project’s own signals show the same thing on those clips. They score 69% when a speaker can appear in both training and testing, and 55% on speakers they have never met, which is no better than guessing.

The study closest to this project filmed 70 people through 24 questions each. Pulse from the camera sorted lies from truths 63.4% of the time [16]. Counting from the paper’s own numbers, always answering “truth” would have scored 57%. A smaller 2026 study reached 66.7% [37].

Text is no easier. A review of 25 years and 6,136 models put the average at 74% and found that large language models had not raised it. The authors see a ceiling at 70 to 75% [38].

**What it changed here:** If this tool ever shows 95% accuracy, something is wrong with the test. The practice mode scores it on you, with answers it has never seen.

## Asking the right way beats watching harder

The best-supported method doesn’t ask “did you do it?”. It shows a detail only a guilty person would recognise, hidden among similar ones, and checks whether the body singles it out [39]. Under good lab conditions it wrongly accuses about 4% of innocent people and misses about 17% of guilty ones [40]. Those numbers come from wired sensors, not a camera. The ordinary polygraph, which compares accusing questions with embarrassing ones, still has no agreed error rate [41].

It has a second advantage. Innocent people have no reason to react more to one item than another, so the chance of a false alarm can be worked out from the shuffled order alone.

In open conversation, one habit helps listeners more than any other: ignore the face and judge only how much detail there is. Nine studies found that people who did this beat people who used everything they noticed [42].

Surprise questions and telling a story backwards may help too. One review put them at 71% against 56% for ordinary questioning [43]. Later reviews found a benefit of only a few points [44] [45]. Asking for details that can be checked has some support [46].

**What it changed here:** The hidden-word test is built this way and works out its own chance of a false alarm. In interviews it suggests the next question and lets you rate the detail yourself.

## Who gets misread

Autistic adults telling the truth were seen as more deceptive than other people by 1,410 viewers. No single behaviour explained it [47]. Nervous people, people who are ill or tired, and people speaking a second language face the same risk.

Culture matters less than people think for the signs themselves. Whole-body movement went with guilt in both South Asian and White British volunteers [48], and in a study of people speaking their first and second languages, lies sounded thinner in both [49]. How people talk in a second language does shift, which can fool a listener.

Being told that a machine suspects someone changes behaviour. People who ask for its opinion tend to accuse when it does [50], while others overrule it exactly when it is most sure [51].

Rare lies make everything worse. Most people tell few lies, and a small group tells most of them [52]. If 1 person in 20 lies, even a fairly good detector mostly accuses honest people. The US National Research Council warned about exactly this when it reviewed the polygraph [53] [54].

**What it changed here:** Every reading that leans toward a lie comes with an innocent explanation, and the accuracy page lets you see who gets accused when lies are rare.

## What the law says

Rules differ from country to country, so check your own before pointing this at anyone.

United States. Since 1988 most private employers have been barred from using lie detectors on staff or applicants. The law covers voice-stress analysers and similar devices as well as the polygraph, but not government employers [55].

European Union. Since February 2025 it is illegal to use AI to infer emotions at work or in schools, apart from medical and safety uses. Lie detectors used by police or at borders count as high risk [56].

Elsewhere. Employees in Ontario, Canada, have the right to refuse a lie detector test [57]. New South Wales in Australia has banned them for job and insurance decisions since 1983 [58]. India’s Supreme Court ruled in 2010 that nobody can be forced to take one [59].

The record so far is not encouraging. A European border trial flagged a reporter who had answered every question honestly, marking four of sixteen answers as false [60]. Its developers had tested it on 32 people [61] [62].

**What it changed here:** The interview asks for the other person’s agreement before the camera starts. It isn’t built for hiring, policing, schools or borders.

## Tools like this one

Truthsayer is a free Python program from 2022 that reads pulse, blinks, gaze and lips and compares them with a baseline [63]. LiarLiar sells something similar for video calls, with no published test results that we could find [64]. EyeDetect tracks the eyes with special hardware and claims about 86%, and critics point out that the supporting studies come from people connected to the company [65].

What is different here: it works out a real chance level for each test, learns one person’s own tells, publishes simulated results including the ones that make it look bad, and says “can’t tell” most of the time.

**What it changed here:** Everything runs in the browser, and the code and every experiment are open to check.

## The evidence table

These numbers are the engine’s starting beliefs and the simulator’s world. "Shift" is the average change when lying, in units of a person’s own answer-to-answer variation. "Spread" is how much that differs between people.

| Sign | Shift | Spread | Why | Sources |
|---|---|---|---|---|
| Heart rate during the answer | +0.4 | 0.45 | In 70 recorded interviews, pulse alone sorted lies from truths 63.4% of the time. It was the best camera sign tested, and adding eye movements did not improve it. | [16] [37] |
| Breathing before the answer | -0.15 | 0.35 | Holding back an answer quiets the breath. The evidence is strong for silent hidden-knowledge tests and much thinner for open interviews, so it counts for little here. | [39] [4] |
| Blinks during the answer | -0.2 | 0.4 | Mental effort suppresses blinking. Two studies found fewer blinks during lies, but the big meta-analysis found a tiny change in the other direction. | [66] [67] [6] |
| Blinks just after the answer | +0.12 | 0.35 | One study saw a burst of blinks once the lie was over. A later study could not repeat it. | [66] [67] |
| Looking away | +0.03 | 0.15 | People in 58 countries say liars look away. Measured properly, the difference is almost nothing, so this is shown but barely counted. | [6] [12] [13] |
| Pressed lips | +0.16 | 0.3 | One of the few facial signs that held up across studies, though it is small. | [6] |
| Brow movement | +0.12 | 0.4 | Muscle sensors found that some people leak through the brow and others through the cheeks. Which one differs by person, so this only becomes useful after the practice test. | [68] |
| Flashes of expression | 0 | 0.15 | Famous from television, but at chance level when tested. Shown for interest and given no weight. | [16] [14] [15] |
| Head movement | +0.08 | 0.4 | Studies disagree. Motion-capture suits found liars move more, while a meta-analysis found slightly less nodding. | [48] [69] |
| Pause before answering | 0 | 0.35 | Prepared lies come out fast and unprepared ones slowly, and a camera can’t know which it is looking at. So on ordinary questions this is shown and not counted. | [3] [6] [70] |
| Pause before a surprise question | +0.3 | 0.35 | Making something up takes time. When 60 people were asked questions they hadn’t expected, this alone ranked liars above honest people 67% of the time. Everyone slows down though, so it is only compared with surprise questions you know the answer to. | [3] [6] [2] |
| Silence inside the answer | +0.25 | 0.35 | In 196 recorded testimonies, lies held more silence than the truth in 65% of matched answers. Older studies found no difference, so it counts for about half of that. Lips hide it, so it needs the microphone. | [7] [6] |
| Length of the answer | -0.35 | 0.4 | Liars say less. It is one of the larger effects in the biggest review of the field, and it held again in 2026: when 196 people answered the same question both ways, the lie was shorter 65% of the time. | [6] [7] |
| Skin conductance (sensor) | +0.55 | 0.45 | The strongest body signal in hidden-knowledge research. Needs a finger sensor. | [39] |
| Richness of detail (your rating) | -0.45 | 0.4 | The best single sign for a human listener. Nine studies found that people who judged only the amount of detail beat people who went with their gut. | [42] [6] |

For the hidden-word test, per showing of the hidden word:

| Sign | Shift | Spread | Why | Sources |
|---|---|---|---|---|
| Heart slows | -0.36 | 0.2 | Holding back recognition slows the heart for up to 15 seconds. | [39] [4] [71] |
| Breath quiets | -0.46 | 0.22 | Breathing gets slower and shallower for about ten seconds. | [39] [4] |
| Blinks pause | -0.1 | 0.2 | Familiar things hold back the next blink. Found in some labs and not in others, so it counts for little. | [72] [73] [74] [75] |
| Skin conductance jumps | +0.68 | 0.28 | The classic sign. Needs a finger sensor. | [39] |

## Sources

Papers marked "full" were read in full. The rest were read as abstracts and quoted excerpts, so check the original before relying on a detail.

1. Walczyk, Harris, Duck, Mulay (2014). [A social-cognitive framework for understanding serious lies: Activation-Decision-Construction-Action Theory](https://www.researchgate.net/publication/261600327_A_social-cognitive_framework_for_understanding_serious_lies_Activation-Decision-Construction-Action_Theory). New Ideas in Psychology.
2. Suchotzki, Verschuere, Van Bockstaele, Ben-Shakhar, Crombez (2017). [Lying takes time: a meta-analysis on reaction time measures of deception](https://pure.uva.nl/ws/files/21256417/Lying_takes_time.pdf). Psychological Bulletin 143.
3. Rosa, Melis, Sartori, Zangrossi (2026). [Detecting deception in event narratives: response latencies and error rates to unexpected questions (dataset)](https://doi.org/10.5281/zenodo.23689425). Zenodo.
4. klein Selle, Verschuere, Kindt, Meijer, Ben-Shakhar (2016). [Orienting versus inhibition in the Concealed Information Test](https://cris.openu.ac.il/en/publications/orienting-versus-inhibition-in-the-concealed-information-test-dif-2/). Psychophysiology.
5. Suchotzki, Gamer (2024). [Detecting deception with artificial intelligence: promises and perils](https://www.uni-wuerzburg.de/en/news-and-events/news/detail/news/vorsicht-bei-ki-erkennung-von-luegen/). Trends in Cognitive Sciences 28.
6. DePaulo, Lindsay, Malone, Muhlenbruck, Charlton, Cooper (2003). [Cues to deception](http://www.cs.columbia.edu/~julia/papers/depaulo03.pdf). Psychological Bulletin 129.
7. Rahayu, Fatichah, Yuniarti, Probowati, Kusnanti (2026). [Indonesian deception detection dataset of video-based testimonial (dataset)](https://doi.org/10.5281/zenodo.24387696). Zenodo.
8. Luke (2019). [Lessons from Pinocchio: cues to deception may be highly exaggerated](https://pubmed.ncbi.nlm.nih.gov/31173537/). Perspectives on Psychological Science.
9. Gelman (2019). [Don’t believe people who say they can look at your face and tell that you’re lying](https://statmodeling.stat.columbia.edu/2019/12/01/dont-believe-people-who-say-they-can-look-at-your-face-and-tell-that-youre-lying/). Statistical Modeling (blog).
10. Hartwig, Bond (2014). [Lie detection from multiple cues: a meta-analysis](https://onlinelibrary.wiley.com/doi/abs/10.1002/acp.3052). Applied Cognitive Psychology 28.
11. Bond, DePaulo (2006). [Accuracy of deception judgments](https://pubmed.ncbi.nlm.nih.gov/16859438/). Personality and Social Psychology Review 10.
12. Global Deception Research Team (2006). [A world of lies](https://pmc.ncbi.nlm.nih.gov/articles/PMC2957901). Journal of Cross-Cultural Psychology 37.
13. Wiseman and colleagues (2012). [The eyes don’t have it: lie detection and neuro-linguistic programming](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3394779/). PLoS ONE 7.
14. Burgoon (2018). [Microexpressions are not the best way to catch a liar](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6158306/). Frontiers in Psychology 9.
15. Jordan and colleagues (2019). [A test of the micro-expressions training tool: does it improve lie detection?](https://pure.hud.ac.uk/en/publications/a-test-of-the-micro-expressions-training-tool-does-it-improve-lie/). Journal of Investigative Psychology and Offender Profiling.
16. Speth, Vance, Czajka, Bowyer, Wright, Flynn (2021). [Deception detection and remote physiological monitoring: a dataset and baseline experimental results](https://arxiv.org/abs/2106.06583). IJCB. Read in full.
17. Damphousse and colleagues (2007). [Assessing the validity of voice stress analysis tools in a jail setting](https://www.ojp.gov/ncjrs/virtual-library/abstracts/assessing-validity-voice-stress-analysis-tools-jail-setting). US National Institute of Justice.
18. Wang, den Brinker, Stuijk, de Haan (2017). [Algorithmic principles of remote PPG](https://doi.org/10.1109/TBME.2016.2609282). IEEE Transactions on Biomedical Engineering 64.
19. Liu and colleagues (2022). [rPPG-Toolbox: deep remote PPG toolbox](https://arxiv.org/abs/2210.00716). arXiv. Read in full.
20. PRISM authors (2025). [Adaptive parameter optimization for robust remote photoplethysmography](https://arxiv.org/abs/2511.21903). arXiv. Read in full.
21. Li, Elgendi, Menon (2024). [Optimal facial regions for remote heart rate measurement during physical and cognitive activities](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12912399/). npj Cardiovascular Health.
22. Bondarenko, Menon, Elgendi (2025). [Demographic bias in public remote photoplethysmography datasets](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12491395/). npj Digital Medicine.
23. Dasari, Arul Prakash, Jeni, Tucker (2021). [Evaluation of biases in remote photoplethysmography methods](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8175478/). npj Digital Medicine.
24. Soukupová, Čech (2016). [Real-time eye blink detection using facial landmarks](https://vision.fe.uni-lj.si/cvww2016/proceedings/papers/05.pdf). Computer Vision Winter Workshop.
25. Webcam eye-tracking validation (2023). [Deep-learning webcam eye tracking for online research](https://link.springer.com/10.3758/s13428-023-02190-6). Behavior Research Methods.
26. Cooke, Barker, Cunningham, Shao (2006). [An audio-visual corpus for speech perception and automatic speech recognition](https://doi.org/10.5281/zenodo.3625687). Journal of the Acoustical Society of America.
27. Varano, Guilleminot, Reichenbach (2023). [AVbook, a high-frame-rate corpus of narrative audiovisual speech for investigating multimodal speech perception](https://doi.org/10.1121/10.0019460). Journal of the Acoustical Society of America.
28. Constâncio and colleagues (2023). [Deception detection with machine learning: a systematic review and statistical analysis](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9910662/). PLoS ONE 18.
29. Delmas, Denault, Burgoon, Dunbar (2024). [A review of automatic lie detection from facial features](https://link.springer.com/article/10.1007/s10919-024-00451-2). Journal of Nonverbal Behavior 48.
30. Zhu and colleagues (2026). [SVC 2026: the second multimodal deception detection challenge](https://arxiv.org/abs/2604.05748). arXiv. Read in full.
31. Guo and colleagues (2024). [Benchmarking cross-domain audio-visual deception detection](https://arxiv.org/abs/2405.06995). arXiv. Read in full.
32. Miah, Anika, Shi, Huang (2025). [Hidden in plain sight: evaluation of the deception detection capabilities of LLMs in multimodal settings](https://arxiv.org/abs/2506.09424). ACL. Read in full.
33. Pérez-Rosas, Abouelenien, Mihalcea, Burzo (2015). [Deception detection using real-life trial data](https://doi.org/10.1145/2818346.2820758). ACM International Conference on Multimodal Interaction.
34. Mambreyan, Punskaya, Gunes (2022). [Dataset bias in deception detection](https://ieeexplore.ieee.org/document/9956151/). ICPR.
35. Camara and colleagues (2022). [Can lies be faked? Comparing low-stakes and high-stakes deception video datasets](https://arxiv.org/abs/2211.13035). arXiv. Read in full.
36. Guo and colleagues (2023). [Audio-visual deception detection: DOLOS dataset and parameter-efficient crossmodal learning](https://arxiv.org/abs/2303.12745). ICCV. Read in full.
37. CHI extended abstract (2026). [Lie to Me: investigating remote deception detection through rPPG and LLM analysis](https://doi.org/10.1145/3772363.3798519). CHI 2026.
38. Loconte, Festor, Fatjanova, Bolkvadze, Kleinberg (2026). [A persistent accuracy ceiling in automated verbal deception detection](https://arxiv.org/abs/2610.12118). arXiv. Read in full.
39. Meijer, klein Selle, Elber, Ben-Shakhar (2014). [Memory detection with the Concealed Information Test: a meta-analysis](https://onlinelibrary.wiley.com/doi/10.1111/psyp.12239). Psychophysiology 51.
40. Ben-Shakhar, Elaad (2003). [The validity of psychophysiological detection of information with the Guilty Knowledge Test](https://www.openu.ac.il/personal_sites/gershon-ben-shakhar/B&EJAP03.pdf). Journal of Applied Psychology.
41. Iacono, Ben-Shakhar (2019). [Current status of forensic lie detection with the comparison question technique](https://cris.huji.ac.il/en/publications/current-status-of-forensic-lie-detection-with-the-comparison-ques/). Law and Human Behavior.
42. Verschuere and colleagues (2023). [The use-the-best heuristic facilitates deception detection](https://www.nature.com/articles/s41562-023-01556-2). Nature Human Behaviour 7.
43. Vrij, Fisher, Blank (2017). [A cognitive approach to lie detection: a meta-analysis](https://www.semanticscholar.org/paper/A-cognitive-approach-to-lie-detection:-A-Vrij-Fisher/ba7feb8d5c35bcbf6b4d79b8e0fb4d59ce9ad34b). Legal and Criminological Psychology 22.
44. Levine, Blair, Carpenter (2018). [A critical look at meta-analytic evidence for the cognitive approach to lie detection](https://bpspsychub.onlinelibrary.wiley.com/doi/10.1111/lcrp.12115). Legal and Criminological Psychology 23.
45. Mac Giolla, Luke (2021). [Does the cognitive approach to lie detection improve the accuracy of human observers?](https://onlinelibrary.wiley.com/doi/full/10.1002/acp.3777). Applied Cognitive Psychology 35.
46. Palena, Caso, Vrij, Nahari (2021). [The verifiability approach: a meta-analysis](https://researchportal.port.ac.uk/en/publications/the-verifiability-approach-a-meta-analysis/). Journal of Applied Research in Memory and Cognition.
47. Lim, Young, Brewer (2021). [Autistic adults may be erroneously perceived as deceptive and lacking credibility](https://pmc.ncbi.nlm.nih.gov/articles/PMC8813809/). Journal of Autism and Developmental Disorders.
48. van der Zee, Poppe, Taylor, Anderson (2019). [To freeze or not to freeze: a culture-sensitive motion capture approach to detecting deceit](https://research.utwente.nl/en/publications/to-freeze-or-not-to-freeze-a-culture-sensitive-motion-capture-app/). PLoS ONE.
49. Dando, Taylor, Sandham (2023). [Cross cultural verbal cues to deception: truth and lies in first and second language forensic interview contexts](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10267829/). Frontiers in Psychology 14.
50. von Schenk, Klockmann, Bonnefon, Rahwan, Köbis (2024). [Lie detection algorithms disrupt the social dynamics of accusation behavior](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11302104/). iScience.
51. Loconte, Monaro, Pietrini, Verschuere, Kleinberg (2025). [Humans incorrectly reject confident accusatory AI judgments](https://arxiv.org/abs/2512.02848). arXiv. Read in full.
52. Serota, Levine, Boster (2010). [The prevalence of lying in America](https://oakland.edu/Assets/upload/docs/News/2014/Serota-et-al-Prevalence-of-Lying-2010.pdf). Human Communication Research.
53. US National Research Council (2003). [The polygraph and lie detection](https://www.nationalacademies.org/read/10420/chapter/7). National Academies Press.
54. American Psychological Association (n.d.). [Do “lie detectors” work? What psychological science says about polygraphs](https://www.apa.org/topics/cognitive-neuroscience/polygraph). APA.
55. US Department of Labor (n.d.). [Fact sheet 36: Employee Polygraph Protection Act of 1988](https://www.dol.gov/agencies/whd/fact-sheets/36-eppa). Wage and Hour Division.
56. European Commission (2025). [AI Act, Article 5 and Annex III](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-5). AI Act Service Desk.
57. Province of Ontario (2000). [Employment Standards Act, 2000, Part XVI: Lie detectors](https://www.ontario.ca/laws/statute/00e41). Statute.
58. Parliament of New South Wales (1983). [Lie Detectors Act 1983 No 62](https://legislation.nsw.gov.au/view/whole/html/inforce/current/act-1983-062). Statute.
59. Supreme Court of India (2010). [Selvi and others v State of Karnataka](https://main.sci.gov.in/pdf/aorexam/leading_cases/26.pdf). Judgment.
60. The Intercept (2019). [We tested Europe’s new lie detector for travelers and immediately triggered a false positive](https://theintercept.com/2019/07/26/europe-border-control-ai-lie-detector/). News.
61. MIT Technology Review (2020). [Lie detectors have always been suspect. AI has made the problem worse](https://www.technologyreview.com/2020/03/13/905323/ai-lie-detectors-polygraph-silent-talker-iborderctrl-converus-neuroid/). News.
62. Sánchez-Monedero, Dencik (2019). [The politics of deceptive borders: “biomarkers of deceit” and the case of iBorderCtrl](https://arxiv.org/abs/1911.09156). arXiv. Read in full.
63. Everything Is Hacked (2022). [Truthsayer: remote lie detector and heart rate monitor](https://github.com/everythingishacked/Truthsayer). GitHub.
64. LiarLiar.ai (n.d.). [AI lie detector and heart rate monitor](https://liarliar.ai/). Product site.
65. Nextgov (2018). [US Customs and Border Protection is using retinal scans to try to catch liars](https://www.nextgov.com/emerging-tech/2018/12/us-customs-and-border-protection-using-retinal-scans-try-catch-liars/153541/). News.
66. Leal, Vrij (2008). [Blinking during and after lying](https://link.springer.com/doi/10.1007/s10919-008-0051-0). Journal of Nonverbal Behavior 32.
67. Perelman (2014). [Detecting deception via eyeblink frequency modulation](https://peerj.com/articles/260). PeerJ 2.
68. Shuster and colleagues (2021). [Lie to my face: an electromyography approach to the study of deceptive behavior](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8671780/). Brain and Behavior.
69. Sporer, Schwandt (2007). [Moderators of nonverbal indicators of deception](https://psycnet.apa.org/record/2007-01724-001). Psychology, Public Policy, and Law 13.
70. Sporer, Schwandt (2006). [Paraverbal indicators of deception: a meta-analytic synthesis](https://onlinelibrary.wiley.com/doi/10.1002/acp.1190). Applied Cognitive Psychology 20.
71. Frontiers research review (2012). [Heart rate and other autonomic responses to concealed information](https://www.frontiersin.org/articles/10.3389/fnhum.2012.00308/full). Frontiers in Human Neuroscience.
72. Rosenzweig, Bonneh (2019). [Familiarity revealed by involuntary eye movements on the fringe of awareness](https://www.nature.com/articles/s41598-019-39889-6). Scientific Reports 9.
73. Rosenzweig, Bonneh (2020). [Concealed information revealed by involuntary eye movements in a mock terror experiment](https://pubmed.ncbi.nlm.nih.gov/32873884/). Scientific Reports 10.
74. klein Selle and colleagues (2023). [A new theoretical perspective on concealed information detection](https://onlinelibrary.wiley.com/doi/10.1111/psyp.14187). Psychophysiology.
75. RSVP study (2023). [Concealed information detection in rapid serial visual presentation with oculomotor measures](https://www.researchgate.net/publication/374784890_Concealed_information_detection_in_rapid_serial_visual_presentation_with_oculomotor_measures). Preprint.
76. Egorov, Botman, Blinov, Zubkova, Ivaschenko, Kolsanov, Savchenko (2025). [Gaze into the heart: a multi-view video dataset for rPPG and health biomarkers estimation](https://doi.org/10.1145/3746027.3758255). ACM International Conference on Multimedia.
