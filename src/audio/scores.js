// DEADPOINT: Open Air — the written music, as data (no code beyond tiny note helpers).
// Three scores share one grammar, read by src/audio/conductor.js and checked note by note in
// test/music_check.mjs:
//   lumera  "Dorico"     D Dorian, 84 BPM, swung 16ths: nylon guitar in Travis picking, cajon, shaker, bass, harmonics
//   sirena  "Risacca"    G major, 12/8 at dotted quarter = 63: kalimba and marimba in three against two, frame drum, fretless bass
//   hub     "Trailhead"  D major, 72 BPM: one guitar; each crag you have topped at adds its instrument
// The gym keeps its own score in src/audio.js (D minor): D is home everywhere, Punta Sirena sits a fifth below.
//
// Pitches are MIDI numbers (60 = C4). A chord is
//   r    root pitch class            v    the five-note voicing the lead plays (guitar: thumb root, thumb fifth,
//   b    bass note                        three fingers; kalimba: five tines, low to high)
//   pad  three notes of the air pad  d    the marimba dyad (Sirena)
//   acc  [[natural, altered]] pitch classes the chord borrows from outside the scale (C# in A7, D# in B7...)
//   dom  true on dominants: the call leads into the target with the chord's own leading tone

// ---------------------------------------------------------------------------------------------
// Instrument bank (see dsp.js bankJobs). Strings and bars at 24 kHz, two round-robins on the leads:
// rr 0 is the soft stroke (flesh, far from the bridge), rr 1 the bright one (nail, closer), so an
// accent changes timbre as well as level. Noise and metal carry no rate: they take the context's.
export const BANK = {
  gtr:    { type: 'pluck', sr: 24000, lo: 38, hi: 83, step: 3, rr: 2, body: 'nylon', bright: [0.5, 0.72], pick: [0.2, 0.14], t60: [2.4, 1.0], secs: [1.8, 0.95] },
  bass:   { type: 'pluck', sr: 24000, lo: 33, hi: 48, step: 3, rr: 1, body: 'bass', bright: [0.3], pick: [0.3], t60: [0.9, 0.9], secs: 1.0, hf: 0.3 },
  harm:   { type: 'pluck', sr: 24000, lo: 80, hi: 95, step: 3, rr: 1, body: 'harm', bright: [0.9], pick: [0.5], t60: [1.6, 1.3], secs: 1.2, hf: 0.9, noise: 0.15 },
  kal:    { type: 'kalimba', sr: 24000, lo: 62, hi: 83, step: 3, rr: 2, t60: [1.6, 1.0], secs: 1.25 },
  mar:    { type: 'marimba', sr: 24000, lo: 41, hi: 62, step: 3, rr: 1, t60: [0.75, 0.75], secs: 1.0 },
  cajon:  { type: 'drum', hits: ['cajonBass', 'cajonSlap', 'cajonTip'], rr: 3 },
  frame:  { type: 'drum', hits: ['frameLo', 'frameHi'], rr: 3 },
  shaker: { type: 'drum', hits: ['shaker'], rr: 3 },
  metal:  { type: 'metal', hits: ['gate', 'snap', 'draw', 'chain'], rr: 3 },
  // twelve calls per crag, syllables on the venue's pentatonic two octaves up ("birds in key")
  birdsL: { type: 'chirp', sr: 24000, tones: [2349.3, 2637.0, 3136.0, 3520.0, 3951.1, 4698.6, 587.33, 493.88],
    calls: [['tit', [0, 1, 2, 3]], ['tit', [2, 3, 4, 5]], ['tit', [1, 3, 5]], ['trill', [3, 4, 5]], ['trill', [1, 2, 3]], ['warble', [0, 1, 2, 3, 4, 5]],
      ['warble', [2, 3, 4, 5]], ['warble', [0, 1, 2, 3]], ['tit', [0, 2, 4]], ['warble', [1, 2, 3, 4]], ['cuckoo', [6, 7]], ['cuckoo', [6, 7]]] },   // the cuckoo sings D5 B4
  birdsS: { type: 'chirp', sr: 24000, tones: [2349.3, 2637.0, 3136.0, 3520.0, 3951.1, 4698.6, 1174.7, 987.77, 783.99, 1318.5, 5274.0, 6271.9],
    calls: [['gull', [6, 7]], ['gull', [7, 8]], ['gull', [6, 9]], ['gull', [8]], ['gull', [6]], ['swift', [5, 10]], ['swift', [10, 11]], ['swift', [5]], ['swift', [10]],
      ['tit', [0, 2, 3]], ['tit', [1, 3, 4]], ['warble', [0, 1, 2, 3, 4]]] },
  cicada: { type: 'cicada', sr: 24000, secs: 6 },
};

// ---------------------------------------------------------------------------------------------
// Patterns. One entry = [step, what, velocity].
//   lead   what = index into chord.v (guitar: 0 thumb root, 1 thumb fifth, 2-4 fingers; kalimba: tine 0-4),
//          or '4+' = the scale step above voice 4 (a hammer-on)
//   bass   'r' root, '5' fifth, '8' octave, 'a' approach note into the next bar's root
//   drum   the hit name
//   dyad   0 root, 1 fifth, 2 both (marimba)
//   chime  index into chord.v, played on the second instrument one octave up (harmonics)
// `v` = four variants drawn by a Markov chain that never repeats within two bars; `fill` replaces
// the last quarter of every fourth bar; `half` is the half-time bar of a rest; `under` the thinned
// bar that leaves room for the theme.

// Travis picking, 16 steps: thumb on 0 4 8 12 alternating root and fifth, fingers on 2 3 6 7 10 11 14 15.
const TRAVIS = {
  v: [
    [[0, 0, 0.95], [2, 2, 0.6], [3, 3, 0.5], [4, 1, 0.75], [6, 4, 0.6], [7, 2, 0.45], [8, 0, 0.85], [10, 3, 0.6], [11, 4, 0.5], [12, 1, 0.7], [14, 2, 0.55], [15, 3, 0.45]],
    [[0, 0, 0.95], [0, 4, 0.66], [3, 3, 0.5], [4, 1, 0.75], [6, 2, 0.55], [7, 3, 0.5], [8, 0, 0.85], [10, 4, 0.62], [11, 3, 0.48], [12, 1, 0.7], [14, 2, 0.55]],
    [[0, 0, 0.95], [2, 3, 0.58], [3, 2, 0.48], [4, 1, 0.75], [6, 4, 0.62], [8, 0, 0.85], [10, 2, 0.55], [11, 3, 0.5], [12, 1, 0.72], [14, 4, 0.6], [15, 3, 0.45]],
    [[0, 0, 0.95], [3, 2, 0.5], [4, 1, 0.72], [6, 3, 0.58], [7, 4, 0.6], [8, 0, 0.8], [11, 2, 0.5], [12, 1, 0.72], [14, 3, 0.55], [15, 4, 0.52]],
  ],
  fill: [
    [[12, 1, 0.7], [13, 2, 0.5], [14, 3, 0.58], [15, 4, 0.66]],                 // roll up into the next bar
    [[12, 1, 0.7], [13, 4, 0.55], [14, '4+', 0.62], [15, 4, 0.5]],              // hammer-on on the top string
    [[12, 1, 0.72], [14, 2, 0.5], [14, 4, 0.56]],                              // a pinch and air
  ],
  half: [[0, 0, 0.9], [4, 3, 0.5], [8, 1, 0.7], [12, 4, 0.5]],
  under: [[0, 0, 0.9], [3, 2, 0.42], [4, 1, 0.7], [7, 3, 0.4], [8, 0, 0.8], [11, 2, 0.42], [12, 1, 0.68], [15, 3, 0.4]],
};
const BASS16 = {
  v: [
    [[0, 'r', 0.9], [10, 'r', 0.6]],
    [[0, 'r', 0.9], [8, '5', 0.6], [14, 'r', 0.5]],
    [[0, 'r', 0.9], [7, 'r', 0.5], [10, '5', 0.6]],
    [[0, 'r', 0.9], [10, 'r', 0.55], [14, 'a', 0.6]],
  ],
  half: [[0, 'r', 0.85]],
};
const CAJON = {
  v: [
    [[0, 'cajonBass', 0.9], [4, 'cajonSlap', 0.7], [7, 'cajonBass', 0.6], [10, 'cajonBass', 0.6], [12, 'cajonSlap', 0.7]],
    [[0, 'cajonBass', 0.9], [4, 'cajonSlap', 0.7], [7, 'cajonTip', 0.3], [10, 'cajonBass', 0.65], [12, 'cajonSlap', 0.72], [15, 'cajonTip', 0.3]],
    [[0, 'cajonBass', 0.9], [4, 'cajonSlap', 0.7], [7, 'cajonBass', 0.55], [10, 'cajonBass', 0.6], [12, 'cajonSlap', 0.7], [15, 'cajonSlap', 0.4]],
    [[0, 'cajonBass', 0.9], [3, 'cajonBass', 0.4], [4, 'cajonSlap', 0.72], [9, 'cajonTip', 0.3], [10, 'cajonBass', 0.6], [12, 'cajonSlap', 0.7]],
  ],
  fill: [
    [[12, 'cajonSlap', 0.7], [13, 'cajonBass', 0.5], [14, 'cajonSlap', 0.5], [15, 'cajonSlap', 0.62]],
    [[12, 'cajonSlap', 0.7], [14, 'cajonTip', 0.4], [15, 'cajonBass', 0.6]],
  ],
  half: [[0, 'cajonBass', 0.85], [8, 'cajonSlap', 0.6]],
};
const sh = (steps, acc) => steps.map((s) => [s, 'shaker', acc(s)]);
const ALL16 = Array.from({ length: 16 }, (_, i) => i), EVEN16 = ALL16.filter((s) => s % 2 === 0);
const SHAKER = {
  v: [
    sh(ALL16, (s) => (s % 4 === 2 ? 0.9 : s % 2 ? 0.4 : 0.6)),                  // 16ths, off-beat 8ths accented
    sh(EVEN16, (s) => (s % 4 === 2 ? 0.9 : 0.55)),                              // 8ths
    sh(ALL16.filter((s) => s % 8 !== 0), (s) => (s % 4 === 2 ? 0.85 : s % 2 ? 0.4 : 0.6)),   // it breathes on 1 and 3
    sh(ALL16, (s) => (s % 8 === 4 ? 0.9 : s % 2 ? 0.38 : 0.58)),                // backbeat accents
  ],
  eighths: [1],                                                                 // variants allowed on the low tier
};
const CHIMES = {
  v: [
    [[6, 4, 0.5], [14, 3, 0.42]],
    [[10, 4, 0.48]],
    [],
    [[2, 3, 0.4], [14, 4, 0.5]],
  ],
};
// Kalimba, 12 steps (8ths of a 12/8 bar): the written G4 D5 B4 A4 D5 B4 E5 D5 on 0 2 3 5 6 8 9 11.
const KALIMBA = {
  v: [
    [[0, 0, 0.9], [2, 3, 0.6], [3, 2, 0.62], [5, 1, 0.5], [6, 3, 0.78], [8, 2, 0.55], [9, 4, 0.68], [11, 3, 0.5]],
    [[0, 0, 0.9], [2, 2, 0.55], [3, 3, 0.65], [5, 2, 0.5], [6, 4, 0.75], [8, 3, 0.55], [9, 2, 0.6], [11, 1, 0.48]],
    [[0, 0, 0.9], [3, 3, 0.66], [5, 2, 0.5], [6, 1, 0.7], [8, 3, 0.56], [9, 4, 0.68], [11, 2, 0.5]],
    [[0, 0, 0.9], [0, 3, 0.6], [2, 2, 0.5], [3, 4, 0.66], [6, 0, 0.7], [6, 3, 0.55], [8, 2, 0.5], [9, 3, 0.6], [11, 4, 0.5]],
  ],
  fill: [
    [[9, 1, 0.55], [10, 2, 0.6], [11, 3, 0.68]],
    [[9, 4, 0.6], [10, 3, 0.52], [11, '4+', 0.62]],
  ],
  half: [[0, 0, 0.85], [3, 3, 0.5], [6, 2, 0.6], [9, 3, 0.45]],
  under: [[0, 0, 0.8], [3, 2, 0.4], [6, 0, 0.6], [9, 2, 0.4]],
};
// Marimba dyads every two 8ths: six to the bar against the kalimba's four pulses.
const MARIMBA = {
  v: [
    [[0, 2, 0.8], [2, 2, 0.5], [4, 2, 0.6], [6, 2, 0.7], [8, 2, 0.5], [10, 2, 0.6]],
    [[0, 0, 0.8], [2, 1, 0.55], [4, 0, 0.6], [6, 1, 0.7], [8, 0, 0.55], [10, 1, 0.6]],
    [[0, 2, 0.8], [2, 1, 0.5], [4, 0, 0.55], [6, 2, 0.7], [8, 1, 0.5], [10, 0, 0.55]],
    [[0, 2, 0.8], [2, 1, 0.42], [4, 2, 0.66], [6, 1, 0.42], [8, 2, 0.66], [10, 1, 0.42]],
  ],
  fill: [[[8, 0, 0.5], [9, 1, 0.55], [10, 0, 0.62], [11, 1, 0.7]]],
  half: [[0, 2, 0.7], [6, 2, 0.55]],
};
const BASS12 = {
  v: [
    [[0, 'r', 0.9], [6, '5', 0.55], [10, 'a', 0.6]],
    [[0, 'r', 0.9], [9, 'r', 0.5]],
    [[0, 'r', 0.9], [6, 'r', 0.6], [11, 'a', 0.55]],
    [[0, 'r', 0.9], [5, '5', 0.5], [6, '8', 0.55]],
  ],
  half: [[0, 'r', 0.85]],
};
const FRAME = {
  v: [
    [[0, 'frameLo', 0.9], [3, 'frameHi', 0.6], [6, 'frameLo', 0.75], [9, 'frameHi', 0.62]],
    [[0, 'frameLo', 0.9], [3, 'frameHi', 0.6], [6, 'frameLo', 0.75], [9, 'frameHi', 0.62], [11, 'frameHi', 0.35]],
    [[0, 'frameLo', 0.9], [3, 'frameHi', 0.6], [6, 'frameLo', 0.7], [8, 'frameLo', 0.4], [9, 'frameHi', 0.6]],
    [[0, 'frameLo', 0.9], [3, 'frameHi', 0.6], [6, 'frameLo', 0.75], [9, 'frameHi', 0.6], [10, 'frameHi', 0.35], [11, 'frameHi', 0.45]],
  ],
  fill: [[[9, 'frameHi', 0.5], [10, 'frameHi', 0.6], [11, 'frameHi', 0.72]]],
  half: [[0, 'frameLo', 0.8], [6, 'frameHi', 0.5]],
};

// ---------------------------------------------------------------------------------------------
export const VENUES = {
  // ---- Val Lumera: "Dorico" ---------------------------------------------------------------
  lumera: {
    id: 'lumera', title: 'Dorico', tonic: 2, scale: [2, 4, 5, 7, 9, 11, 0],        // D E F G A B C
    bpm: 84, spb: 16, div: 4, swing: [0.53, 0.58], sigma: 0.008, home: 'A',
    melStart: 69, melLo: 65, melHi: 81, leadMax: 84, heart: 73.42,
    bank: ['gtr', 'cajon', 'bass', 'shaker', 'harm', 'metal', 'birdsL', 'cicada'],
    chords: {
      'Dm9':    { r: 2, v: [50, 57, 65, 72, 76], b: 38, pad: [57, 62, 64] },
      'G/D':    { r: 7, v: [50, 59, 67, 71, 74], b: 38, pad: [59, 62, 67] },
      'Cadd9':  { r: 0, v: [48, 55, 64, 67, 74], b: 36, pad: [55, 60, 62] },
      'G/B':    { r: 7, v: [47, 55, 62, 67, 71], b: 35, pad: [59, 62, 67] },
      'Bbmaj7': { r: 10, v: [46, 53, 62, 69, 74], b: 34, pad: [58, 62, 65], acc: [[11, 10]] },   // the Bb is the gym remembered
      'C':      { r: 0, v: [48, 55, 64, 67, 72], b: 36, pad: [55, 60, 64] },
      'A7sus4': { r: 9, v: [45, 52, 62, 67, 74], b: 45, pad: [57, 62, 64], dom: true },
      'A7':     { r: 9, v: [45, 52, 61, 67, 73], b: 45, pad: [57, 61, 64], acc: [[0, 1]], dom: true },
      'Fmaj7':  { r: 5, v: [53, 60, 64, 69, 76], b: 41, pad: [57, 60, 64] },
      'Em7':    { r: 4, v: [52, 59, 62, 67, 74], b: 40, pad: [59, 62, 64] },
      'Dm7':    { r: 2, v: [50, 57, 60, 65, 72], b: 38, pad: [57, 60, 65] },
      'G':      { r: 7, v: [43, 50, 62, 67, 71], b: 43, pad: [59, 62, 67] },
      'D/F#':   { r: 2, v: [42, 50, 62, 66, 69], b: 42, pad: [57, 62, 66], acc: [[5, 6]] },      // F#: the sun reaches the wall
      'Em7lo':  { r: 4, v: [40, 47, 59, 62, 67], b: 40, pad: [59, 62, 64] },
      'A7sus4c': { r: 9, v: [45, 52, 62, 67, 69], b: 45, pad: [57, 62, 64], dom: true },
    },
    // each bar: one chord, or two (the second from the half bar)
    parts: {
      A:  [['Dm9'], ['G/D'], ['Dm9'], ['Cadd9', 'G/B']],
      A2: [['Dm9'], ['G/B'], ['Bbmaj7'], ['C', 'A7sus4']],
      B:  [['Fmaj7'], ['Em7'], ['Dm7'], ['A7sus4', 'A7']],                       // crux
      C:  [['G'], ['D/F#'], ['Em7lo'], ['A7sus4c']],                             // headwall
    },
    // [step, midi, length in steps] per bar; opens like the countdown: two short rising notes into a long one
    theme: [
      [[0, 69, 2], [2, 72, 2], [4, 74, 4], [8, 77, 2], [10, 76, 2], [12, 74, 4]],
      [[0, 71, 4], [4, 74, 4], [8, 67, 8]],
      [[0, 69, 2], [2, 72, 2], [4, 74, 2], [6, 76, 2], [8, 77, 4], [12, 81, 4]],
      [[0, 79, 4], [4, 76, 2], [6, 74, 2], [8, 71, 8]],
    ],
    themeParts: ['A', 'A2', 'B'],                                                // the theme fits these progressions
    tracks: [
      { id: 'lead', inst: 'gtr', kind: 'lead', from: 1, pat: TRAVIS },
      { id: 'bass', inst: 'bass', kind: 'bass', from: 2, pat: BASS16 },
      { id: 'shaker', inst: 'shaker', kind: 'drum', from: 2, pat: SHAKER },
      { id: 'drum', inst: 'cajon', kind: 'drum', from: 3, pat: CAJON },
      { id: 'second', inst: 'harm', kind: 'chime', from: 3, pat: CHIMES },
    ],
    // send: bVI bVII I (as the gym's top), strummed under the summit motif A4 C5 D5 | E5 G5 | F#5 A5 D6
    cadence: [
      { at: 0, sc: [10, 0, 2, 4, 5, 7, 9], v: [46, 53, 62, 65, 70], b: 34, mel: [[0, 69], [0.2, 72], [0.4, 74]] },
      { at: 0.6, sc: [0, 2, 4, 5, 7, 9, 10], v: [48, 55, 64, 67, 72], b: 36, mel: [[0, 76], [0.3, 79]] },
      { at: 1.2, sc: [2, 4, 6, 7, 9, 11, 1], v: [50, 57, 62, 66, 69], b: 38, mel: [[0, 78], [0.2, 81], [0.4, 86]], last: true },
    ],
    sparkle: [86, 90, 93, 95],                                                    // onsight: harmonics up the D major chord
    drumLo: 'cajon/cajonBass', drumHi: 'cajon/cajonSlap',
    // [gain, pan] per bus; music = the whole score's level into the shared pump low-pass
    mix: { music: 0.5, lead: [0.9, -0.18], second: [0.4, 0.3], bass: [0.75, 0], drum: [0.5, 0.1], shaker: [0.22, 0.35], cue: 0.72, pad: 0.1, wet: 0.2 },
    verb: { secs: 1.4, pre: 0.012, hi: 9000, lo: 2200, decay: 2.4, echoes: [[0.19, 0.5], [0.41, 0.25]], ret: 0.42 },   // two slaps off the far wall
    amb: { wind: 0.05, birds: 'birdsL', birdEvery: 5, cicada: 0.025, sea: 0 },
  },

  // ---- Punta Sirena: "Risacca" ------------------------------------------------------------
  sirena: {
    id: 'sirena', title: 'Risacca', tonic: 7, scale: [7, 9, 11, 0, 2, 4, 6],        // G A B C D E F#
    bpm: 63, spb: 12, div: 3, swing: null, sigma: 0.01, home: 'A',
    melStart: 74, melLo: 64, melHi: 83, leadMax: 84, heart: 98.0,
    bank: ['kal', 'frame', 'bass', 'mar', 'shaker', 'metal', 'birdsS', 'cicada'],
    chords: {
      'Gadd9':  { r: 7, v: [67, 69, 71, 74, 76], d: [55, 62], b: 43, pad: [57, 62, 67] },
      'Em7':    { r: 4, v: [64, 67, 71, 74, 76], d: [52, 59], b: 40, pad: [59, 62, 64] },
      'Cmaj7':  { r: 0, v: [64, 67, 71, 72, 76], d: [48, 55], b: 36, pad: [55, 60, 64] },
      'Dsus4':  { r: 2, v: [62, 67, 69, 74, 76], d: [50, 57], b: 38, pad: [57, 62, 67] },
      'D':      { r: 2, v: [62, 66, 69, 74, 78], d: [50, 57], b: 38, pad: [57, 62, 66], dom: true },
      'Em':     { r: 4, v: [64, 67, 71, 76, 79], d: [52, 59], b: 40, pad: [59, 64, 67] },
      'C':      { r: 0, v: [64, 67, 72, 76, 79], d: [48, 55], b: 36, pad: [55, 60, 64] },
      'Am7':    { r: 9, v: [64, 67, 69, 72, 76], d: [45, 52], b: 45, pad: [57, 60, 64] },
      'B7':     { r: 11, v: [63, 66, 69, 71, 75], d: [47, 54], b: 47, pad: [57, 59, 63], acc: [[2, 3]], dom: true },
      'G/B':    { r: 7, v: [62, 67, 71, 74, 79], d: [47, 55], b: 47, pad: [59, 62, 67] },
      'D7sus4': { r: 2, v: [62, 67, 69, 72, 74], d: [50, 57], b: 38, pad: [55, 60, 62], dom: true },
    },
    parts: {
      A:  [['Gadd9'], ['Em7'], ['Cmaj7'], ['Dsus4', 'D']],
      A2: [['Gadd9'], ['Em7'], ['Am7'], ['D7sus4']],
      B:  [['Em'], ['C'], ['Am7'], ['B7']],                                      // crux
      C:  [['C'], ['G/B'], ['Am7'], ['D7sus4']],
    },
    theme: [
      [[0, 74, 1], [1, 76, 1], [2, 79, 3], [5, 76, 1], [6, 74, 2], [8, 71, 4]],
      [[0, 71, 1], [1, 74, 1], [2, 76, 3], [5, 74, 1], [6, 71, 2], [8, 67, 4]],
      [[0, 76, 1], [1, 79, 1], [2, 81, 3], [5, 79, 1], [6, 76, 2], [8, 74, 4]],
      [[0, 69, 1], [1, 71, 1], [2, 74, 10]],
    ],
    themeAlt: { B: { 3: [[0, 66, 1], [1, 69, 1], [2, 71, 10]] } },               // over B7 the held D would grind on D#
    themeParts: ['A', 'A2', 'B', 'C'],
    tracks: [
      { id: 'lead', inst: 'kal', kind: 'lead', from: 1, pat: KALIMBA },
      { id: 'bass', inst: 'bass', kind: 'bass', from: 2, pat: BASS12, glide: 0.04 },     // fretless: 40 ms into every note
      { id: 'second', inst: 'mar', kind: 'dyad', from: 2, pat: MARIMBA },
      { id: 'drum', inst: 'frame', kind: 'drum', from: 3, pat: FRAME },
    ],
    cadence: [
      { at: 0, sc: [3, 5, 7, 9, 10, 0, 2], v: [51, 58, 63, 67, 70], b: 39, mel: [[0, 62], [0.2, 65], [0.4, 67]] },
      { at: 0.6, sc: [5, 7, 9, 10, 0, 2, 3], v: [53, 60, 65, 69, 72], b: 41, mel: [[0, 69], [0.3, 72]] },
      { at: 1.2, sc: [7, 9, 11, 0, 2, 4, 6], v: [55, 62, 67, 71, 74], b: 43, mel: [[0, 71], [0.2, 74], [0.4, 79]], last: true },
    ],
    sparkle: [74, 79, 83],
    drumLo: 'frame/frameLo', drumHi: 'frame/frameHi',
    mix: { music: 0.5, lead: [0.9, -0.2], second: [0.5, 0.25], bass: [0.6, 0], drum: [0.42, 0.08], shaker: [0.22, 0.3], cue: 0.72, pad: 0.1, wet: 0.16 },
    verb: { secs: 0.8, pre: 0.008, hi: 10000, lo: 3000, decay: 2.8, echoes: [[0.12, 0.3]], ret: 0.36 },
    amb: { wind: 0.04, birds: 'birdsS', birdEvery: 6, cicada: 0.014, sea: 0.05 },
  },

  // ---- Hub: "Trailhead" -------------------------------------------------------------------
  hub: {
    id: 'hub', title: 'Trailhead', tonic: 2, scale: [2, 4, 6, 7, 9, 11, 1],          // D E F# G A B C#
    bpm: 72, spb: 16, div: 4, swing: [0.5, 0.53], sigma: 0.008, home: 'A',
    melStart: 69, melLo: 66, melHi: 81, leadMax: 84, heart: 73.42,
    bank: ['gtr'],
    layerBank: { lumera: ['bass', 'shaker', 'harm'], sirena: ['kal'] },
    chords: {
      'D':      { r: 2, v: [50, 57, 66, 69, 74], b: 38, pad: [57, 62, 66] },
      'A/C#':   { r: 9, v: [49, 57, 64, 69, 73], b: 37, pad: [57, 61, 64] },
      'Bm7':    { r: 11, v: [47, 54, 62, 66, 69], b: 35, pad: [59, 62, 66] },
      'Gadd9':  { r: 7, v: [43, 50, 59, 62, 69], b: 43, pad: [57, 59, 62] },
      'Em7':    { r: 4, v: [40, 47, 62, 67, 71], b: 40, pad: [59, 62, 64] },
      'A7sus4': { r: 9, v: [45, 52, 62, 67, 69], b: 45, pad: [57, 62, 64], dom: true },
      'F#m7':   { r: 6, v: [42, 49, 61, 64, 69], b: 42, pad: [57, 61, 64] },
      'G':      { r: 7, v: [43, 50, 59, 62, 67], b: 43, pad: [59, 62, 67] },
      'A':      { r: 9, v: [45, 52, 61, 64, 69], b: 45, pad: [57, 61, 64], dom: true },
    },
    parts: {
      A:  [['D'], ['A/C#'], ['Bm7'], ['Gadd9']],
      Br: [['Em7'], ['A7sus4'], ['F#m7'], ['G', 'A']],
    },
    // free-running form: [part, theme?]; the tune is stated, left out, bridged, restated
    form: [['A', false], ['A', true], ['Br', false], ['A', true]],
    theme: [
      [[0, 69, 2], [2, 71, 2], [4, 74, 4], [8, 78, 2], [10, 76, 2], [12, 74, 4]],
      [[0, 76, 4], [4, 73, 4], [8, 69, 8]],
      [[0, 71, 2], [2, 74, 2], [4, 78, 4], [8, 81, 2], [10, 78, 2], [12, 74, 4]],
      [[0, 71, 16]],
    ],
    themeParts: ['A'],
    tracks: [
      { id: 'lead', inst: 'gtr', kind: 'lead', from: 1, pat: TRAVIS },
      { id: 'bass', inst: 'bass', kind: 'bass', from: 1, pat: BASS16, layer: 'lumera' },
      { id: 'shaker', inst: 'shaker', kind: 'drum', from: 1, pat: { v: [SHAKER.v[1], SHAKER.v[1], SHAKER.v[1], SHAKER.v[1]], eighths: [0] }, layer: 'lumera' },
      { id: 'second', inst: 'harm', kind: 'chime', from: 1, pat: CHIMES, layer: 'lumera' },
    ],
    themeLayer: { sirena: 'kal' },                                               // with Punta Sirena topped the kalimba takes the tune
    cadence: null, sparkle: null, drumLo: null, drumHi: null,
    mix: { music: 0.5, lead: [0.9, -0.12], second: [0.4, 0.3], bass: [0.6, 0], drum: [0.5, 0.1], shaker: [0.16, 0.35], cue: 0.72, pad: 0.1, wet: 0.2 },
    verb: { secs: 1.1, pre: 0.012, hi: 8000, lo: 2400, decay: 2.6, echoes: [], ret: 0.4 },
    amb: { wind: 0.05, birds: null, birdEvery: 0, cicada: 0, sea: 0 },
  },
};

for (const V of Object.values(VENUES)) for (const k in V.chords) V.chords[k].name = k;   // events carry the chord's name

// Rack screen: every pick plays its foley and one tone of a D add9 chord, so a full rack sounds the
// whole chord (shoes D, rope F#, draws A, chalk E, extra the D above).
export const GEAR_TONES = { shoes: 62, rope: 66, draws: 69, chalk: 76, extra: 74 };
export const GEAR_SLOT = {
  allround: 'shoes', flats: 'shoes', talons: 'shoes', workhorse: 'rope', feather: 'rope', draws: 'draws',
  block: 'chalk', liquid: 'chalk', fine: 'chalk', stickclip: 'extra', kneepad: 'extra', brush: 'extra', none: 'extra',
};

// ---------------------------------------------------------------------------------------------
// Tiny helpers shared by the conductor, the engine and the checks.
export const pc = (m) => ((m % 12) + 12) % 12;
// the scale a chord is heard in: the venue's, with the chord's borrowed tones swapped in
export function chordScale(venue, chord) {
  const s = venue.scale.slice();
  for (const [nat, alt] of chord.acc || []) { const i = s.indexOf(nat); if (i >= 0) s[i] = alt; }
  return s;
}
// pitch classes a melody may rest on over this chord
export const chordTones = (chord) => [...new Set(chord.v.map(pc))];
