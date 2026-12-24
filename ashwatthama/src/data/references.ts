export interface Reference {
  id: string;
  who: string;
  year: number | string;
  title: string;
  where: string;
  url: string;
  /** How it was read: the whole paper, or its abstract and quoted excerpts. */
  read: 'full' | 'abstract';
}

const R = (
  id: string,
  who: string,
  year: number | string,
  title: string,
  where: string,
  url: string,
  read: Reference['read'] = 'abstract',
): Reference => ({ id, who, year, title, where, url, read });

/** Everything cited on the research page or in the evidence table. */
export const REFERENCES: readonly Reference[] = [
  // Signs of lying
  R('depaulo2003', 'DePaulo, Lindsay, Malone, Muhlenbruck, Charlton, Cooper', 2003, 'Cues to deception', 'Psychological Bulletin 129', 'http://www.cs.columbia.edu/~julia/papers/depaulo03.pdf'),
  R('luke2019', 'Luke', 2019, 'Lessons from Pinocchio: cues to deception may be highly exaggerated', 'Perspectives on Psychological Science', 'https://pubmed.ncbi.nlm.nih.gov/31173537/'),
  R('hartwig2014', 'Hartwig, Bond', 2014, 'Lie detection from multiple cues: a meta-analysis', 'Applied Cognitive Psychology 28', 'https://onlinelibrary.wiley.com/doi/abs/10.1002/acp.3052'),
  R('sporer2006', 'Sporer, Schwandt', 2006, 'Paraverbal indicators of deception: a meta-analytic synthesis', 'Applied Cognitive Psychology 20', 'https://onlinelibrary.wiley.com/doi/10.1002/acp.1190'),
  R('sporer2007', 'Sporer, Schwandt', 2007, 'Moderators of nonverbal indicators of deception', 'Psychology, Public Policy, and Law 13', 'https://psycnet.apa.org/record/2007-01724-001'),
  R('leal2008', 'Leal, Vrij', 2008, 'Blinking during and after lying', 'Journal of Nonverbal Behavior 32', 'https://link.springer.com/doi/10.1007/s10919-008-0051-0'),
  R('perelman2014', 'Perelman', 2014, 'Detecting deception via eyeblink frequency modulation', 'PeerJ 2', 'https://peerj.com/articles/260'),
  R('shuster2021', 'Shuster and colleagues', 2021, 'Lie to my face: an electromyography approach to the study of deceptive behavior', 'Brain and Behavior', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8671780/'),
  R('vanderzee2019', 'van der Zee, Poppe, Taylor, Anderson', 2019, 'To freeze or not to freeze: a culture-sensitive motion capture approach to detecting deceit', 'PLoS ONE', 'https://research.utwente.nl/en/publications/to-freeze-or-not-to-freeze-a-culture-sensitive-motion-capture-app/'),
  R('suchotzki2017', 'Suchotzki, Verschuere, Van Bockstaele, Ben-Shakhar, Crombez', 2017, 'Lying takes time: a meta-analysis on reaction time measures of deception', 'Psychological Bulletin 143', 'https://pure.uva.nl/ws/files/21256417/Lying_takes_time.pdf'),
  R('walczyk2014', 'Walczyk, Harris, Duck, Mulay', 2014, 'A social-cognitive framework for understanding serious lies: Activation-Decision-Construction-Action Theory', 'New Ideas in Psychology', 'https://www.researchgate.net/publication/261600327_A_social-cognitive_framework_for_understanding_serious_lies_Activation-Decision-Construction-Action_Theory'),
  R('serota2010', 'Serota, Levine, Boster', 2010, 'The prevalence of lying in America', 'Human Communication Research', 'https://oakland.edu/Assets/upload/docs/News/2014/Serota-et-al-Prevalence-of-Lying-2010.pdf'),
  // People as lie detectors
  R('bond2006', 'Bond, DePaulo', 2006, 'Accuracy of deception judgments', 'Personality and Social Psychology Review 10', 'https://pubmed.ncbi.nlm.nih.gov/16859438/'),
  R('verschuere2023', 'Verschuere and colleagues', 2023, 'The use-the-best heuristic facilitates deception detection', 'Nature Human Behaviour 7', 'https://www.nature.com/articles/s41562-023-01556-2'),
  R('gdrt2006', 'Global Deception Research Team', 2006, 'A world of lies', 'Journal of Cross-Cultural Psychology 37', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2957901'),
  R('wiseman2012', 'Wiseman and colleagues', 2012, 'The eyes don’t have it: lie detection and neuro-linguistic programming', 'PLoS ONE 7', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3394779/'),
  R('burgoon2018', 'Burgoon', 2018, 'Microexpressions are not the best way to catch a liar', 'Frontiers in Psychology 9', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC6158306/'),
  R('jordan2019', 'Jordan and colleagues', 2019, 'A test of the micro-expressions training tool: does it improve lie detection?', 'Journal of Investigative Psychology and Offender Profiling', 'https://pure.hud.ac.uk/en/publications/a-test-of-the-micro-expressions-training-tool-does-it-improve-lie/'),
  R('gelman2019', 'Gelman', 2019, 'Don’t believe people who say they can look at your face and tell that you’re lying', 'Statistical Modeling (blog)', 'https://statmodeling.stat.columbia.edu/2019/12/01/dont-believe-people-who-say-they-can-look-at-your-face-and-tell-that-youre-lying/'),
  R('lim2021', 'Lim, Young, Brewer', 2021, 'Autistic adults may be erroneously perceived as deceptive and lacking credibility', 'Journal of Autism and Developmental Disorders', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8813809/'),
  R('dando2023', 'Dando, Taylor, Sandham', 2023, 'Cross cultural verbal cues to deception: truth and lies in first and second language forensic interview contexts', 'Frontiers in Psychology 14', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10267829/'),
  // Hidden knowledge
  R('meijer2014', 'Meijer, klein Selle, Elber, Ben-Shakhar', 2014, 'Memory detection with the Concealed Information Test: a meta-analysis', 'Psychophysiology 51', 'https://onlinelibrary.wiley.com/doi/10.1111/psyp.12239'),
  R('kleinselle2016', 'klein Selle, Verschuere, Kindt, Meijer, Ben-Shakhar', 2016, 'Orienting versus inhibition in the Concealed Information Test', 'Psychophysiology', 'https://cris.openu.ac.il/en/publications/orienting-versus-inhibition-in-the-concealed-information-test-dif-2/'),
  R('kleinselle2023', 'klein Selle and colleagues', 2023, 'A new theoretical perspective on concealed information detection', 'Psychophysiology', 'https://onlinelibrary.wiley.com/doi/10.1111/psyp.14187'),
  R('gamer2012', 'Frontiers research review', 2012, 'Heart rate and other autonomic responses to concealed information', 'Frontiers in Human Neuroscience', 'https://www.frontiersin.org/articles/10.3389/fnhum.2012.00308/full'),
  R('benshakhar2003', 'Ben-Shakhar, Elaad', 2003, 'The validity of psychophysiological detection of information with the Guilty Knowledge Test', 'Journal of Applied Psychology', 'https://www.openu.ac.il/personal_sites/gershon-ben-shakhar/B&EJAP03.pdf'),
  R('rosenzweig2019', 'Rosenzweig, Bonneh', 2019, 'Familiarity revealed by involuntary eye movements on the fringe of awareness', 'Scientific Reports 9', 'https://www.nature.com/articles/s41598-019-39889-6'),
  R('rosenzweig2020', 'Rosenzweig, Bonneh', 2020, 'Concealed information revealed by involuntary eye movements in a mock terror experiment', 'Scientific Reports 10', 'https://pubmed.ncbi.nlm.nih.gov/32873884/'),
  R('rsvp2023', 'RSVP study', 2023, 'Concealed information detection in rapid serial visual presentation with oculomotor measures', 'Preprint', 'https://www.researchgate.net/publication/374784890_Concealed_information_detection_in_rapid_serial_visual_presentation_with_oculomotor_measures'),
  R('nrc2003', 'US National Research Council', 2003, 'The polygraph and lie detection', 'National Academies Press', 'https://www.nationalacademies.org/read/10420/chapter/7'),
  R('iacono2019', 'Iacono, Ben-Shakhar', 2019, 'Current status of forensic lie detection with the comparison question technique', 'Law and Human Behavior', 'https://cris.huji.ac.il/en/publications/current-status-of-forensic-lie-detection-with-the-comparison-ques/'),
  // Interviewing
  R('vrij2017', 'Vrij, Fisher, Blank', 2017, 'A cognitive approach to lie detection: a meta-analysis', 'Legal and Criminological Psychology 22', 'https://www.semanticscholar.org/paper/A-cognitive-approach-to-lie-detection:-A-Vrij-Fisher/ba7feb8d5c35bcbf6b4d79b8e0fb4d59ce9ad34b'),
  R('levine2018', 'Levine, Blair, Carpenter', 2018, 'A critical look at meta-analytic evidence for the cognitive approach to lie detection', 'Legal and Criminological Psychology 23', 'https://bpspsychub.onlinelibrary.wiley.com/doi/10.1111/lcrp.12115'),
  R('macgiolla2021', 'Mac Giolla, Luke', 2021, 'Does the cognitive approach to lie detection improve the accuracy of human observers?', 'Applied Cognitive Psychology 35', 'https://onlinelibrary.wiley.com/doi/full/10.1002/acp.3777'),
  R('palena2021', 'Palena, Caso, Vrij, Nahari', 2021, 'The verifiability approach: a meta-analysis', 'Journal of Applied Research in Memory and Cognition', 'https://researchportal.port.ac.uk/en/publications/the-verifiability-approach-a-meta-analysis/'),
  // Reading a body with a camera
  R('wang2017', 'Wang, den Brinker, Stuijk, de Haan', 2017, 'Algorithmic principles of remote PPG', 'IEEE Transactions on Biomedical Engineering 64', 'https://doi.org/10.1109/TBME.2016.2609282'),
  R('liu2022', 'Liu and colleagues', 2022, 'rPPG-Toolbox: deep remote PPG toolbox', 'arXiv', 'https://arxiv.org/abs/2210.00716', 'full'),
  R('prism2025', 'PRISM authors', 2025, 'Adaptive parameter optimization for robust remote photoplethysmography', 'arXiv', 'https://arxiv.org/abs/2511.21903', 'full'),
  R('li2024', 'Li, Elgendi, Menon', 2024, 'Optimal facial regions for remote heart rate measurement during physical and cognitive activities', 'npj Cardiovascular Health', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12912399/'),
  R('bondarenko2025', 'Bondarenko, Menon, Elgendi', 2025, 'Demographic bias in public remote photoplethysmography datasets', 'npj Digital Medicine', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12491395/'),
  R('dasari2021', 'Dasari, Arul Prakash, Jeni, Tucker', 2021, 'Evaluation of biases in remote photoplethysmography methods', 'npj Digital Medicine', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8175478/'),
  R('webcam2023', 'Webcam eye-tracking validation', 2023, 'Deep-learning webcam eye tracking for online research', 'Behavior Research Methods', 'https://link.springer.com/10.3758/s13428-023-02190-6'),
  R('soukupova2016', 'Soukupová, Čech', 2016, 'Real-time eye blink detection using facial landmarks', 'Computer Vision Winter Workshop', 'https://vision.fe.uni-lj.si/cvww2016/proceedings/papers/05.pdf'),
  // Machines as lie detectors
  R('speth2021', 'Speth, Vance, Czajka, Bowyer, Wright, Flynn', 2021, 'Deception detection and remote physiological monitoring: a dataset and baseline experimental results', 'IJCB', 'https://arxiv.org/abs/2106.06583', 'full'),
  R('perezrosas2015', 'Pérez-Rosas, Abouelenien, Mihalcea, Burzo', 2015, 'Deception detection using real-life trial data', 'ACM International Conference on Multimodal Interaction', 'https://doi.org/10.1145/2818346.2820758'),
  R('rosa2026', 'Rosa, Melis, Sartori, Zangrossi', 2026, 'Detecting deception in event narratives: response latencies and error rates to unexpected questions (dataset)', 'Zenodo', 'https://doi.org/10.5281/zenodo.23689425'),
  R('rahayu2026', 'Rahayu, Fatichah, Yuniarti, Probowati, Kusnanti', 2026, 'Indonesian deception detection dataset of video-based testimonial (dataset)', 'Zenodo', 'https://doi.org/10.5281/zenodo.24387696'),
  R('mcdrppg2025', 'Egorov, Botman, Blinov, Zubkova, Ivaschenko, Kolsanov, Savchenko', 2025, 'Gaze into the heart: a multi-view video dataset for rPPG and health biomarkers estimation', 'ACM International Conference on Multimedia', 'https://doi.org/10.1145/3746027.3758255'),
  R('grid2006', 'Cooke, Barker, Cunningham, Shao', 2006, 'An audio-visual corpus for speech perception and automatic speech recognition', 'Journal of the Acoustical Society of America', 'https://doi.org/10.5281/zenodo.3625687'),
  R('avbook2023', 'Varano, Guilleminot, Reichenbach', 2023, 'AVbook, a high-frame-rate corpus of narrative audiovisual speech for investigating multimodal speech perception', 'Journal of the Acoustical Society of America', 'https://doi.org/10.1121/10.0019460'),
  R('chi2026', 'CHI extended abstract', 2026, 'Lie to Me: investigating remote deception detection through rPPG and LLM analysis', 'CHI 2026', 'https://doi.org/10.1145/3772363.3798519'),
  R('svc2026', 'Zhu and colleagues', 2026, 'SVC 2026: the second multimodal deception detection challenge', 'arXiv', 'https://arxiv.org/abs/2604.05748', 'full'),
  R('guo2024', 'Guo and colleagues', 2024, 'Benchmarking cross-domain audio-visual deception detection', 'arXiv', 'https://arxiv.org/abs/2405.06995', 'full'),
  R('guo2023', 'Guo and colleagues', 2023, 'Audio-visual deception detection: DOLOS dataset and parameter-efficient crossmodal learning', 'ICCV', 'https://arxiv.org/abs/2303.12745', 'full'),
  R('camara2022', 'Camara and colleagues', 2022, 'Can lies be faked? Comparing low-stakes and high-stakes deception video datasets', 'arXiv', 'https://arxiv.org/abs/2211.13035', 'full'),
  R('mambreyan2022', 'Mambreyan, Punskaya, Gunes', 2022, 'Dataset bias in deception detection', 'ICPR', 'https://ieeexplore.ieee.org/document/9956151/'),
  R('delmas2024', 'Delmas, Denault, Burgoon, Dunbar', 2024, 'A review of automatic lie detection from facial features', 'Journal of Nonverbal Behavior 48', 'https://link.springer.com/article/10.1007/s10919-024-00451-2'),
  R('constancio2023', 'Constâncio and colleagues', 2023, 'Deception detection with machine learning: a systematic review and statistical analysis', 'PLoS ONE 18', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9910662/'),
  R('miah2025', 'Miah, Anika, Shi, Huang', 2025, 'Hidden in plain sight: evaluation of the deception detection capabilities of LLMs in multimodal settings', 'ACL', 'https://arxiv.org/abs/2506.09424', 'full'),
  R('loconte2026', 'Loconte, Festor, Fatjanova, Bolkvadze, Kleinberg', 2026, 'A persistent accuracy ceiling in automated verbal deception detection', 'arXiv', 'https://arxiv.org/abs/2610.12118', 'full'),
  R('loconte2025', 'Loconte, Monaro, Pietrini, Verschuere, Kleinberg', 2025, 'Humans incorrectly reject confident accusatory AI judgments', 'arXiv', 'https://arxiv.org/abs/2512.02848', 'full'),
  R('suchotzki2024', 'Suchotzki, Gamer', 2024, 'Detecting deception with artificial intelligence: promises and perils', 'Trends in Cognitive Sciences 28', 'https://www.uni-wuerzburg.de/en/news-and-events/news/detail/news/vorsicht-bei-ki-erkennung-von-luegen/'),
  R('vonschenk2024', 'von Schenk, Klockmann, Bonnefon, Rahwan, Köbis', 2024, 'Lie detection algorithms disrupt the social dynamics of accusation behavior', 'iScience', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11302104/'),
  R('damphousse2007', 'Damphousse and colleagues', 2007, 'Assessing the validity of voice stress analysis tools in a jail setting', 'US National Institute of Justice', 'https://www.ojp.gov/ncjrs/virtual-library/abstracts/assessing-validity-voice-stress-analysis-tools-jail-setting'),
  // In the world
  R('intercept2019', 'The Intercept', 2019, 'We tested Europe’s new lie detector for travelers and immediately triggered a false positive', 'News', 'https://theintercept.com/2019/07/26/europe-border-control-ai-lie-detector/'),
  R('techreview2020', 'MIT Technology Review', 2020, 'Lie detectors have always been suspect. AI has made the problem worse', 'News', 'https://www.technologyreview.com/2020/03/13/905323/ai-lie-detectors-polygraph-silent-talker-iborderctrl-converus-neuroid/'),
  R('sanchez2019', 'Sánchez-Monedero, Dencik', 2019, 'The politics of deceptive borders: “biomarkers of deceit” and the case of iBorderCtrl', 'arXiv', 'https://arxiv.org/abs/1911.09156', 'full'),
  R('nextgov2018', 'Nextgov', 2018, 'US Customs and Border Protection is using retinal scans to try to catch liars', 'News', 'https://www.nextgov.com/emerging-tech/2018/12/us-customs-and-border-protection-using-retinal-scans-try-catch-liars/153541/'),
  R('apa', 'American Psychological Association', 'n.d.', 'Do “lie detectors” work? What psychological science says about polygraphs', 'APA', 'https://www.apa.org/topics/cognitive-neuroscience/polygraph'),
  R('eppa', 'US Department of Labor', 'n.d.', 'Fact sheet 36: Employee Polygraph Protection Act of 1988', 'Wage and Hour Division', 'https://www.dol.gov/agencies/whd/fact-sheets/36-eppa'),
  R('ontario2000', 'Province of Ontario', 2000, 'Employment Standards Act, 2000, Part XVI: Lie detectors', 'Statute', 'https://www.ontario.ca/laws/statute/00e41'),
  R('nsw1983', 'Parliament of New South Wales', 1983, 'Lie Detectors Act 1983 No 62', 'Statute', 'https://legislation.nsw.gov.au/view/whole/html/inforce/current/act-1983-062'),
  R('selvi2010', 'Supreme Court of India', 2010, 'Selvi and others v State of Karnataka', 'Judgment', 'https://main.sci.gov.in/pdf/aorexam/leading_cases/26.pdf'),
  R('aiact', 'European Commission', 2025, 'AI Act, Article 5 and Annex III', 'AI Act Service Desk', 'https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-5'),
  R('truthsayer', 'Everything Is Hacked', 2022, 'Truthsayer: remote lie detector and heart rate monitor', 'GitHub', 'https://github.com/everythingishacked/Truthsayer'),
  R('liarliar', 'LiarLiar.ai', 'n.d.', 'AI lie detector and heart rate monitor', 'Product site', 'https://liarliar.ai/'),
  // The name
];

export const reference = (id: string): Reference => {
  const r = REFERENCES.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown reference: ${id}`);
  return r;
};
