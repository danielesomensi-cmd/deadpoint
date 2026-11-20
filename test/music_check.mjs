// Checks, without a browser, everything about the crag music that is not a level (levels, spectra
// and onsets are test/audio_check.mjs, in Chromium):
//   bank    every note the sampler synthesizes: tuning within 5 cents, T60 within 20% of its recipe,
//           no NaN, deterministic, golden checksum per instrument
//   scores  every written note inside its scale (or a declared borrowed tone) and inside the bank's range
//   calls   tic-tic-TAC ascending and inside a fifth for every chord and target
//   melody  the tune of each route: in the chord, in range, ends on the tonic, not a trill
//   conductor  240 s of output per venue: order, grid, the downbeat contract, polyphony, density, variation
// node test/music_check.mjs            exits 1 on any failure
// node test/music_check.mjs --update   prints the golden checksum table (after an intended DSP change)
// node test/music_check.mjs -v         also prints the per-note table
import { bankJobs, renderJob, pitchOf, t60Of, cents, checksum, peakOf, hashStr, mtof, mulberry32 } from '../src/audio/dsp.js';
import { BANK, VENUES, GEAR_TONES, pc, chordScale, chordTones } from '../src/audio/scores.js';
import { Conductor } from '../src/audio/conductor.js';
import { ROUTE_TABLE } from '../src/shapes.js';
import { fakeRoute } from '../dev/fake_route.js';

const UPDATE = process.argv.includes('--update'), VERBOSE = process.argv.includes('-v');
const fails = [], notes = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); return !!cond; };
const N = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = (m) => N[pc(m)] + (Math.floor(m / 12) - 1);
const head = (s) => console.log('\n== ' + s);

// golden checksums: all the notes of an instrument hashed together, at its own rate (or the context's)
const GOLD = {
  'gtr@24000': '123d2a0c', 'bass@24000': '0104ec3f', 'harm@24000': 'dbb14e8c', 'kal@24000': 'e13ae369', 'mar@24000': '65b0bb29',
  'birdsL@24000': '6a55aad2', 'birdsS@24000': '0d835a80', 'cicada@24000': 'b3d70ceb',
  'cajon@44100': 'a70daa7a', 'frame@44100': '03f6492f', 'shaker@44100': '55980620', 'metal@44100': '40796dd6',
  'cajon@48000': 'c394738b', 'frame@48000': '56bdc4f5', 'shaker@48000': '80af499b', 'metal@48000': '518ee368',
};

// ------------------------------------------------------------------------------------------ bank
head('bank');
const BUDGET_MB = 6, bankSeed = 1;
const gold = {}, sizes = {};
let worstCents = 0, worstT60 = 0, msMax = 0;
for (const sr of [44100, 48000]) {
  for (const inst of Object.keys(BANK)) {
    const spec = BANK[inst];
    if (spec.sr && sr !== 44100) continue;               // fixed-rate instruments: once
    const jobs = bankJobs(BANK, sr, bankSeed, [inst]);
    let sums = '', bytes = 0, w = 0, wT = 0;
    for (const j of jobs) {
      const t0 = performance.now(), x = renderJob(j), ms = performance.now() - t0;
      msMax = Math.max(msMax, ms);
      bytes += x.length * 4;
      let bad = 0; for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) bad++;
      ok(!bad, `${j.key}: ${bad} non-finite samples`);
      const pk = peakOf(x);
      ok(pk > 0.05 && pk <= 0.95, `${j.key}: peak ${pk.toFixed(3)} outside 0.05..0.95`);
      if (spec.type !== 'cicada') ok(Math.abs(x[0]) < 0.02 && Math.abs(x[x.length - 1]) < 0.002, `${j.key}: does not start/end at zero (${x[0].toFixed(4)}, ${x[x.length - 1].toFixed(4)})`);
      ok(checksum(renderJob(j)) === checksum(x), `${j.key}: not deterministic`);
      sums += checksum(x);
      if (j.f) {
        const from = spec.type === 'kalimba' ? 0.2 : spec.type === 'marimba' ? 0.12 : 0.06;
        const c = cents(pitchOf(x, j.sr, j.f, from), j.f), t60 = t60Of(x, j.sr, j.f), dT = t60 / j.t60 - 1;
        w = Math.max(w, Math.abs(c)); wT = Math.max(wT, Math.abs(dT));
        ok(Math.abs(c) <= 5, `${j.key}: ${c.toFixed(2)} cents off`);
        ok(Math.abs(dT) <= 0.2, `${j.key}: T60 ${t60.toFixed(2)} s, recipe ${j.t60.toFixed(2)} s`);
        if (VERBOSE) console.log(`   ${j.key.padEnd(12)} ${nm(j.note).padEnd(4)} ${c.toFixed(2).padStart(6)} c  T60 ${t60.toFixed(2)} / ${j.t60.toFixed(2)} s  ${(x.length / j.sr).toFixed(2)} s  ${ms.toFixed(1)} ms`);
      }
    }
    worstCents = Math.max(worstCents, w); worstT60 = Math.max(worstT60, wT);
    const id = `${inst}@${spec.sr || sr}`;
    gold[id] = hashStr(sums).toString(16).padStart(8, '0');
    sizes[id] = bytes;
    console.log(`${id.padEnd(14)} ${String(jobs.length).padStart(3)} buffers ${(bytes / 1048576).toFixed(2).padStart(5)} MB${spec.f || jobs[0].f ? `  worst ${w.toFixed(2)} c, T60 ${(wT * 100).toFixed(1)}%` : ''}  ${gold[id]}`);
    // a different seed must give different samples (the round-robins are not copies)
    if (spec.type !== 'cicada') ok(checksum(renderJob(bankJobs(BANK, sr, bankSeed + 1, [inst])[0])) !== checksum(renderJob(jobs[0])), `${inst}: the seed does not reach the samples`);
  }
}
console.log(`worst tuning ${worstCents.toFixed(2)} cents (limit 5), worst T60 error ${(worstT60 * 100).toFixed(1)}% (limit 20), slowest note ${msMax.toFixed(1)} ms`);
// memory: the proposal's 6 MB is the venue's instruments; ambience and foley buffers (metal, birds,
// cicadas) come on top and are printed. The hub's layers reuse the banks of the crags they come from.
let allMb = 0; for (const inst of Object.keys(BANK)) allMb += sizes[`${inst}@${BANK[inst].sr || 48000}`] / 1048576;
for (const [id, V] of Object.entries(VENUES)) {
  const mb = (list) => list.reduce((a, i) => a + sizes[`${i}@${BANK[i].sr || 48000}`], 0) / 1048576;
  const music = mb(V.bank.filter((i) => !/^(metal|birds|cicada)/.test(i))), low = bankJobs(BANK, 48000, 1, V.bank.filter((i) => !/^(metal|birds|cicada)/.test(i)), 1);
  const lowMb = low.reduce((a, j) => a + Math.floor(j.sr * (j.secs || 0.25)) * 4, 0) / 1048576;
  console.log(`${id.padEnd(8)} instruments ${music.toFixed(1)} MB (budget ${BUDGET_MB}; low tier, one round-robin: ${lowMb.toFixed(1)}), with ambience and foley ${mb(V.bank).toFixed(1)} MB`);
  ok(music <= BUDGET_MB, `${id}: instrument bank ${music.toFixed(1)} MB over the ${BUDGET_MB} MB budget`);
  ok(lowMb <= 3.5, `${id}: low-tier bank ${lowMb.toFixed(1)} MB over 3.5 MB`);
}
console.log(`everything loaded at once: ${allMb.toFixed(1)} MB at 48 kHz`);
if (UPDATE) { console.log('\nconst GOLD = {\n' + Object.entries(gold).map(([k, v]) => `  '${k}': '${v}',`).join('\n') + '\n};'); }
else if (Object.keys(GOLD).length) for (const k of Object.keys(gold)) ok(GOLD[k] === gold[k], `${k}: checksum ${gold[k]} != golden ${GOLD[k]} (an intended DSP change? run with --update)`);
else notes.push('no golden checksums stored yet (run with --update)');

// ---------------------------------------------------------------------------------------- scores
head('scores');
const inBank = (inst, m) => { const s = BANK[inst]; return s && m >= s.lo - 1 && m <= s.hi + 1; };
for (const [id, V] of Object.entries(VENUES)) {
  const lead = V.tracks[0].inst, T = (c) => chordScale(V, c);
  let count = 0;
  ok(V.scale.length === 7 && V.scale[0] === V.tonic, `${id}: scale does not start on its tonic`);
  for (const [name, c] of Object.entries(V.chords)) {
    const sc = T(c);
    for (const m of [...c.v, ...c.pad, c.b, ...(c.d || [])]) { count++; ok(sc.includes(pc(m)), `${id} ${name}: ${nm(m)} is outside its scale`); }
    ok(c.v.length === 5 && c.v.every((m, i) => i === 0 || m > c.v[i - 1]), `${id} ${name}: voicing must be five ascending notes`);
    ok(pc(c.v[0]) === pc(c.b) || lead !== 'gtr', `${id} ${name}: the thumb and the bass disagree`);
    for (const m of c.v) ok(inBank(lead, m), `${id} ${name}: ${nm(m)} outside the ${lead} bank`);
    ok(inBank('bass', c.b), `${id} ${name}: bass ${nm(c.b)} outside the bank`);
    for (const m of c.d || []) ok(inBank('mar', m), `${id} ${name}: dyad ${nm(m)} outside the marimba bank`);
    for (const [nat, alt] of c.acc || []) ok(V.scale.includes(nat) && !V.scale.includes(alt), `${id} ${name}: accidental ${N[nat]}->${N[alt]} is not a borrowed tone`);
    ok((c.acc || []).length <= 1, `${id} ${name}: more than one borrowed tone`);
    ok(c.pad.length === 3 && c.pad.every((m) => m >= 55 && m <= 67), `${id} ${name}: pad voicing out of its register`);
  }
  for (const [pn, part] of Object.entries(V.parts)) {
    ok(part.length === 4, `${id} part ${pn}: ${part.length} bars`);
    for (const bar of part) for (const n of bar) ok(!!V.chords[n], `${id} part ${pn}: unknown chord ${n}`);
  }
  ok(V.theme.length === 4, `${id}: theme must be four bars`);
  for (const pn of V.themeParts) V.theme.forEach((bar, bi) => {
    const alt = V.themeAlt && V.themeAlt[pn] && V.themeAlt[pn][bi];
    for (const [step, m, len] of alt || bar) {
      count++;
      const names = V.parts[pn][bi], ch = V.chords[names.length > 1 && step >= V.spb / 2 ? names[1] : names[0]];
      ok(step >= 0 && step + len <= V.spb, `${id} theme bar ${bi}: note at step ${step} leaves the bar`);
      ok(T(ch).includes(pc(m)), `${id} theme over ${pn} bar ${bi}: ${nm(m)} clashes with ${ch.name}`);
      ok(inBank(lead, m), `${id} theme: ${nm(m)} outside the ${lead} bank`);
    }
  });
  // every theme opens like the countdown: two short rising notes into a long one
  const [a, b, c] = V.theme[0];
  ok(a[1] < b[1] && b[1] < c[1] && a[2] <= b[2] && c[2] > b[2], `${id}: the theme does not open with two short rising notes into a long one`);
  for (const tr of V.tracks) {
    ok(!!BANK[tr.inst], `${id}: track ${tr.id} uses unknown instrument ${tr.inst}`);
    const P = tr.pat, sets = [...P.v, ...(P.fill || []), ...(P.half ? [P.half] : []), ...(P.under ? [P.under] : [])];
    ok(P.v.length === 4, `${id} ${tr.id}: ${P.v.length} variants (the brief asks for four)`);
    for (const ents of sets) for (const [step, what, vel] of ents) {
      ok(Number.isInteger(step) && step >= 0 && step < V.spb, `${id} ${tr.id}: step ${step} outside the bar`);
      ok(vel > 0 && vel <= 1, `${id} ${tr.id}: velocity ${vel}`);
      if (tr.kind === 'drum') ok(BANK[tr.inst].hits.includes(what), `${id} ${tr.id}: unknown hit ${what}`);
      else if (tr.kind === 'bass') ok(['r', '5', '8', 'a'].includes(what), `${id} ${tr.id}: bass code ${what}`);
      else if (tr.kind === 'dyad') ok([0, 1, 2].includes(what), `${id} ${tr.id}: dyad code ${what}`);
      else ok(what === '4+' || (Number.isInteger(what) && what >= 0 && what < 5), `${id} ${tr.id}: voice ${what}`);
    }
  }
  if (V.cadence) {
    ok(V.cadence.length === 3 && V.cadence[2].last, `${id}: the send cadence is three chords`);
    const tonicMajor = [V.tonic, (V.tonic + 4) % 12, (V.tonic + 7) % 12];
    ok(V.cadence[2].v.every((m) => tonicMajor.includes(pc(m))), `${id}: the cadence does not land on the tonic major`);
    ok(pc(V.cadence[0].b) === (V.tonic + 8) % 12 && pc(V.cadence[1].b) === (V.tonic + 10) % 12, `${id}: the cadence is not bVI bVII I`);
    for (const c of V.cadence) for (const m of [...c.v, c.b, ...c.mel.map((e) => e[1])]) { count++; ok(c.sc.includes(pc(m)), `${id} cadence: ${nm(m)} outside its scale`); }
  }
  console.log(`${id.padEnd(8)} ${V.title.padEnd(10)} ${N[V.tonic]} ${Object.keys(V.chords).length} chords, ${Object.keys(V.parts).length} parts, ${count} written notes in scale`);
}
ok(VENUES.lumera.tonic === 2 && VENUES.sirena.tonic === 7 && VENUES.hub.tonic === 2, 'tonal map: D is home, Punta Sirena a fifth below');
for (const m of Object.values(GEAR_TONES)) ok(VENUES.hub.scale.includes(pc(m)), `gear tone ${nm(m)} outside the hub key`);

// ----------------------------------------------------------------------------------------- calls
head('calls');
for (const [id, V] of Object.entries(VENUES)) {
  const c = new Conductor(V, 1);
  let n = 0, widest = 0;
  for (const [name, ch] of Object.entries(V.chords)) {
    const sc = chordScale(V, ch), tones = chordTones(ch);
    for (let target = V.melLo; target <= V.melHi + 5; target++) {
      const [t1, t2, tac] = c.call(ch, target);
      n++; widest = Math.max(widest, tac - t1);
      ok(tac === target, `${id} ${name}: the TAC is not the target`);
      ok(t1 < t2 && t2 < tac, `${id} ${name} -> ${nm(target)}: ${nm(t1)} ${nm(t2)} ${nm(tac)} does not rise`);
      ok(tac - t1 <= 7, `${id} ${name} -> ${nm(target)}: ${nm(t1)} ${nm(t2)} ${nm(tac)} is wider than a fifth`);
      ok(tones.includes(pc(t1)), `${id} ${name}: tic 1 ${nm(t1)} is not a chord tone`);
      ok(sc.includes(pc(t2)) || (ch.dom && pc(t2) === (ch.r + 4) % 12), `${id} ${name}: tic 2 ${nm(t2)} is out of key`);
    }
  }
  console.log(`${id.padEnd(8)} ${n} calls, all rising, widest ${widest} semitones`);
}
{
  const L = new Conductor(VENUES.lumera, 1), S = new Conductor(VENUES.sirena, 1), LC = VENUES.lumera.chords, SC = VENUES.sirena.chords;
  const eq = (got, want, what) => ok(got.join() === want.join(), `${what}: ${got.map(nm).join(' ')} (expected ${want.map(nm).join(' ')})`);
  eq(L.call(LC.Dm9, 74), [69, 72, 74], 'D over Dm must be the gym countdown A C D');
  eq(L.call(LC.Dm9, 77), [74, 76, 77], 'F over Dm');
  eq(L.call(LC.G, 71), [67, 69, 71], 'B over G');
  eq(L.call(LC.A7, 74), [69, 73, 74], 'D over A7 takes the leading tone');
  eq(S.call(SC.B7, 76), [71, 75, 76], 'E over B7 takes the leading tone');
}

// ---------------------------------------------------------------------------------------- melody
head('melody');
let generateRoute = null;
try { ({ generateRoute } = await import('../src/route.js')); } catch (e) { notes.push('src/route.js not importable: melodies checked on dev/fake_route.js only'); }
const routeSets = [['fake', fakeRoute]];
if (generateRoute) routeSets.push(['real', generateRoute]);
for (const [src, gen] of routeSets) for (const row of ROUTE_TABLE) {
  let route;
  try { route = gen(row.id); } catch (e) { notes.push(`${src} route ${row.id} failed to generate (${e.message}): skipped`); continue; }
  if (!route || !route.moves) { notes.push(`${src} route ${row.id}: no moves, skipped`); continue; }
  const V = VENUES[row.crag], c = new Conductor(V, 5), mel = c.melody(route), tag = `${src} ${row.id}`;
  ok(mel.length === route.moves.length, `${tag}: ${mel.length} notes for ${route.moves.length} moves`);
  ok(JSON.stringify(new Conductor(V, 99).melody(route)) === JSON.stringify(mel), `${tag}: the melody depends on the seed`);
  const line = mel.filter(Boolean), pitches = line.map((m) => m.midi);
  ok(route.moves.every((mv, i) => !!mel[i] === !mv.auto), `${tag}: a note per timed move, none on a cruised one`);
  let run = 1, maxRun = 1, leap = 0, trill = 0;
  line.forEach((m, i) => {
    const ch = V.chords[V.parts[m.part][m.bar][0]];
    ok(m.midi >= V.melLo && m.midi <= V.melHi, `${tag}: ${nm(m.midi)} outside the melody range`);
    ok(chordTones(ch).includes(pc(m.midi)) || (i === line.length - 1 && pc(m.midi) === V.tonic), `${tag}: note ${i} ${nm(m.midi)} is not in ${ch.name}`);
    ok(inBank(V.tracks[0].inst, m.midi), `${tag}: ${nm(m.midi)} outside the bank`);
    if (i) { run = m.midi === pitches[i - 1] ? run + 1 : 1; maxRun = Math.max(maxRun, run); leap += Math.abs(m.midi - pitches[i - 1]); }
    if (i > 2 && m.midi === pitches[i - 2] && pitches[i - 1] === pitches[i - 3] && m.midi !== pitches[i - 1]) trill++;
  });
  const lastTimed = mel.length - 1 - [...mel].reverse().findIndex(Boolean);
  ok(pc(mel[lastTimed].midi) === V.tonic, `${tag}: does not end on the tonic`);
  const distinct = new Set(pitches).size;
  ok(distinct >= 4, `${tag}: only ${distinct} different notes`);
  ok(maxRun <= 2, `${tag}: a note ${maxRun} times in a row`);
  ok(trill <= line.length / 4, `${tag}: ${trill} trills in ${line.length} notes`);
  ok(leap / Math.max(1, line.length - 1) <= 5, `${tag}: mean interval ${(leap / (line.length - 1)).toFixed(1)} semitones (a tune moves by step)`);
  console.log(`${tag.padEnd(20)} ${String(line.length).padStart(2)} notes, ${distinct} pitches, mean step ${(leap / Math.max(1, line.length - 1)).toFixed(1)} st  ${mel.map((m) => (m ? nm(m.midi) : '.')).join(' ').replace(/(\. )+/g, '| ')}`);
}

// ------------------------------------------------------------------------------------- conductor
head('conductor (240 s per scenario)');
const SECS = 240, AHEAD = 0.14, SLICE = 0.025;
const RING = { cajonBass: 0.42, cajonSlap: 0.22, cajonTip: 0.09, shaker: 0.11, frameLo: 0.5, frameHi: 0.2 };
const ring = (e) => {
  if (e.hit) return RING[e.hit] || 0.2;
  const s = BANK[e.inst], u = Math.min(1, Math.max(0, (e.midi - s.lo) / (s.hi - s.lo)));
  const secs = Array.isArray(s.secs) ? s.secs[0] + (s.secs[1] - s.secs[0]) * u : s.secs;
  return e.dur ? Math.min(secs, e.dur + 0.15) : secs;
};
const VOICES = { high: 24, mid: 18, low: 10 };
function analyse(tag, V, ev, o = {}) {
  const st = { tag };
  // order, sanity, scale
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    ok(Number.isFinite(e.t) && (i === 0 || e.t >= ev[i - 1].t - 1e-9), `${tag}: events out of order at ${e.t}`);
    if (e.kind === 'pad') { ok(e.notes.length === 3 && e.sus.length === 2, `${tag}: bad pad event`); continue; }
    ok(e.vel > 0 && e.vel <= 1, `${tag}: velocity ${e.vel}`);
    if (e.hit) { ok(BANK[e.inst].hits.includes(e.hit), `${tag}: hit ${e.hit}`); continue; }
    ok(inBank(e.inst, e.midi), `${tag}: ${e.inst} ${nm(e.midi)} outside its bank`);
    const sc = e.free ? V.scale : chordScale(V, V.chords[e.chord]);
    ok(sc.includes(pc(e.midi)), `${tag}: ${e.inst} ${nm(e.midi)} over ${e.chord} is out of key (bar ${e.bar} step ${e.step})`);
  }
  // grid: humanisation stays inside two sigma + the role offsets; nothing before its bar's downbeat
  let worst = 0;
  for (const e of ev) if (e.kind === 'pat') worst = Math.max(worst, Math.abs(e.t - e.g));
  st.jitter = worst;
  ok(worst <= 2 * V.sigma + 0.0051, `${tag}: an event ${(worst * 1000).toFixed(1)} ms off the grid`);
  // polyphony: every note rings for its buffer unless its string is struck again
  const pts = [], open = {};
  for (const e of ev) {
    if (e.kind === 'pad') continue;
    let end = e.t + ring(e);
    if (e.string) { const k = e.inst + e.string, prev = open[k]; if (prev && prev.end > e.t) prev.end = e.t + 0.005; open[k] = { end }; pts.push([e.t, 1, open[k]]); } else pts.push([e.t, 1, { end }]);
  }
  const edges = [];
  for (const [t, , v] of pts) { edges.push([t, 1]); edges.push([v.end, -1]); }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, max = 0; for (const [, d] of edges) { cur += d; if (cur > max) max = cur; }
  st.poly = max;
  ok(max <= VOICES.high, `${tag}: ${max} voices at once (budget ${VOICES.high})`);
  // the engine's stealing on this tier: when the budget is full the oldest pattern voice goes.
  // It must only ever take tails: nothing younger than a quarter of a second, and rarely.
  const cap = VOICES[o.tier || 'high'], live = [];
  let steals = 0, youngest = Infinity;
  for (const [t, , v] of pts.slice().sort((a, b) => a[0] - b[0])) {
    for (let i = live.length - 1; i >= 0; i--) if (live[i].v.end <= t) live.splice(i, 1);
    if (live.length >= cap) { const old = live.shift(); steals++; youngest = Math.min(youngest, t - old.t); old.v.end = t; }
    live.push({ t, v });
  }
  st.steals = steals;
  ok(steals === 0 || youngest >= 0.25, `${tag}: voice stealing would cut a note ${(youngest * 1000).toFixed(0)} ms old (budget ${cap})`);
  ok(steals / SECS <= 2, `${tag}: ${(steals / SECS).toFixed(1)} steals a second at ${cap} voices`);
  // density: two nodes a note, 40 nodes a second
  const nNotes = ev.filter((e) => e.kind !== 'pad').length;
  st.rate = nNotes / SECS;
  let peak = 0; for (let i = 0, j = 0; i < ev.length; i++) { while (ev[i].t - ev[j].t > 1) j++; peak = Math.max(peak, i - j + 1); }
  st.peakRate = peak;
  ok(st.rate <= 20, `${tag}: ${st.rate.toFixed(1)} notes a second on average (40 nodes a second = 20 notes)`);
  // variation: fingerprint of each bar, then of each pair of bars
  const bars = new Map();
  for (const e of ev) if (e.kind === 'pat') { if (!bars.has(e.bar)) bars.set(e.bar, []); bars.get(e.bar).push(`${e.track}:${e.step}:${e.hit || e.midi}`); }
  const fp = [...bars.keys()].sort((a, b) => a - b).map((b) => hashStr(bars.get(b).sort().join('|')));
  const pairs = []; for (let i = 0; i + 1 < fp.length; i++) pairs.push(fp[i] + ':' + fp[i + 1]);
  let rep = 0; for (let i = 0; i + 4 < pairs.length; i++) if (pairs[i] === pairs[i + 2] && pairs[i] === pairs[i + 4]) rep++;
  const freq = {}; let top = 0; for (const p of pairs) { freq[p] = (freq[p] || 0) + 1; top = Math.max(top, freq[p]); }
  st.bars = fp.length; st.distinct = new Set(pairs).size; st.top = pairs.length ? top / pairs.length : 0;
  if (!o.sparse) {
    ok(fp.length >= 20, `${tag}: only ${fp.length} bars with pattern notes`);
    ok(rep === 0, `${tag}: a two-bar pattern three times in a row`);
    ok(st.top <= 0.2, `${tag}: one two-bar pattern fills ${(st.top * 100).toFixed(0)}% of the bars`);
  }
  console.log(`${tag.padEnd(26)} ${String(nNotes).padStart(5)} notes ${st.rate.toFixed(1).padStart(5)}/s (peak ${String(peak).padStart(2)}/s)  poly ${String(max).padStart(2)}${steals ? ` (cap ${cap}: ${steals} tails stolen, youngest ${(youngest * 1000).toFixed(0)} ms)` : ''}  grid ±${(worst * 1000).toFixed(0)} ms  bars ${String(fp.length).padStart(3)}  distinct 2-bar ${String(st.distinct).padStart(3)}  commonest ${(st.top * 100).toFixed(0)}%`);
  return st;
}
const run = (V, seed, state, secs = SECS) => { const c = new Conductor(V, seed); c.setState(state); c.start(0); const ev = []; for (let now = 0; now < secs; now += SLICE) ev.push(...c.next(now + AHEAD)); return { c, ev }; };
const hash = (ev) => hashStr(ev.map((e) => `${e.t.toFixed(5)}${e.track}${e.midi || e.hit || ''}`).join());

for (const [id, V] of Object.entries(VENUES)) {
  const layers = { lumera: true, sirena: true };
  // free-running, full band: the hardest case for variation (nothing from the player to break the loop)
  const full = run(V, 11, { intensity: 3, layers });
  analyse(`${id} full band`, V, full.ev);
  ok(hash(run(V, 11, { intensity: 3, layers }).ev) === hash(full.ev), `${id}: the same seed gives different music`);
  ok(hash(run(V, 12, { intensity: 3, layers }).ev) !== hash(full.ev), `${id}: the seed does not change the music`);
  // tempo breathes: bar length within 2.5% of the written tempo
  const starts = full.ev.filter((e, i, a) => e.kind === 'pat' && e.step === 0 && e.track === 'lead' && e.t === e.g && a.findIndex((x) => x.kind === 'pat' && x.bar === e.bar) === i).map((e) => e.t), nominal = V.spb * 60 / V.bpm / V.div;
  for (let i = 1; i < starts.length; i++) ok(Math.abs((starts[i] - starts[i - 1]) / nominal - 1) <= 0.025, `${id}: bar ${i} lasts ${(starts[i] - starts[i - 1]).toFixed(3)} s (written ${nominal.toFixed(3)})`);
  if (V.swing) {
    // swing: where the off-beat 16th sits inside its pair, measured on the grid of every bar
    let lo = 1, hi = 0;
    const byBar = new Map();
    for (const e of full.ev) if (e.kind === 'pat') { if (!byBar.has(e.bar)) byBar.set(e.bar, {}); byBar.get(e.bar)[e.step] = e.g; }
    for (const g of byBar.values()) for (let s = 1; s + 1 < V.spb; s += 2) if (g[s - 1] != null && g[s] != null && g[s + 1] != null) { const r = (g[s] - g[s - 1]) / (g[s + 1] - g[s - 1]); lo = Math.min(lo, r); hi = Math.max(hi, r); }
    ok(lo >= V.swing[0] - 0.002 && hi <= V.swing[1] + 0.002 && hi - lo > 0.01, `${id}: swing ${lo.toFixed(3)}..${hi.toFixed(3)} outside ${V.swing} or not drifting`);
    console.log(`   swing drifts ${(lo * 100).toFixed(1)}% .. ${(hi * 100).toFixed(1)}%`);
  }
  analyse(`${id} solo (intensity 1)`, V, run(V, 13, { intensity: 1 }).ev);
  analyse(`${id} low tier, full`, V, run(V, 14, { intensity: 3, tier: 'low', layers }).ev, { tier: 'low' });
  analyse(`${id} top of the route`, V, run(V, 15, { intensity: 3, height: 0.95, layers }).ev);
  const idle = run(V, 16, { intensity: 0 });
  const idleSt = analyse(`${id} idle (intensity 0)`, V, idle.ev, { sparse: true });
  ok(idleSt.rate < 1 && idle.ev.some((e) => e.kind === 'pad') && idle.ev.some((e) => e.kind === 'theme'), `${id} idle: must be sparse, with a pad and a phrase`);
  const hang = run(V, 17, { intensity: 0, hang: true });
  ok(analyse(`${id} hanging`, V, hang.ev, { sparse: true }).rate < 0.7, `${id} hanging: too busy`);
  ok(run(V, 18, { intensity: 2, rest: true }).ev.filter((e) => e.kind === 'pat').length < full.ev.filter((e) => e.kind === 'pat').length * 0.45, `${id}: a rest is not half-time`);
  ok(run(V, 19, { intensity: 3, pump: 0.8 }).ev.every((e) => e.track !== 'drum'), `${id}: pumped, the drums should give way to the heartbeat`);
  ok(run(V, 20, { intensity: 3, height: 0.9 }).ev.every((e) => e.track !== 'bass'), `${id}: the bass should leave above 85% of the height`);
  if (id !== 'hub') {
    const th = run(V, 21, { intensity: 2, cruise: true }, 30).ev.filter((e) => e.kind === 'theme');
    ok(th.length >= 12, `${id}: cruising, the theme should sing (${th.length} notes in 30 s)`);
  } else {
    const solo = run(V, 22, { intensity: 1, layers: {} }).ev, both = full.ev;
    ok(solo.every((e) => e.kind === 'pad' || e.inst === 'gtr'), 'hub: with no crag topped it is one guitar');
    ok(both.some((e) => e.inst === 'kal') && both.some((e) => e.inst === 'bass') && both.some((e) => e.inst === 'harm'), 'hub: each topped crag adds its instruments');
    ok(solo.some((e) => e.kind === 'theme'), 'hub: the theme is stated');
  }
}

// a climb: the player launches and catches; the music yields and restarts on the next chord
for (const row of ROUTE_TABLE.filter((r) => ['dorico', 'risacca', 'tramontana', 'prima-luce'].includes(r.id))) {
  const V = VENUES[row.crag], route = fakeRoute(row.id), c = new Conductor(V, 31), mel = c.melody(route), rnd = mulberry32(77), tag = `${row.id} climbed`;
  const ev = [];
  let now = 0, frozenFrom = -1, beats = 0, k = 0, sinceLaunch = [];
  const pump = (until) => { for (; now < until; now += SLICE) { const got = c.next(now + AHEAD); if (frozenFrom >= 0) sinceLaunch.push(...got.filter((e) => e.kind === 'pat')); ev.push(...got); } };
  c.setState({ intensity: 1, part: 'A' }); c.start(0);
  while (now < SECS) {
    const m = mel[k % mel.length];
    const sec = route.secs[route.moves[k % mel.length].sec];
    c.setState({ intensity: sec.crux ? 3 : (k % mel.length) / mel.length > 0.33 ? 2 : 1, height: (k % mel.length) / mel.length, cruise: !!sec.link, part: c.secPart[route.moves[k % mel.length].sec] });
    if (!m) { pump(now + 0.38); k++; continue; }                       // a cruised move: the music runs on
    pump(now + 0.9 + rnd() * 1.6);                                     // she reads the next move
    const tL = now; c.launch(tL);
    for (let i = ev.length - 1; i >= 0 && ev[i].t >= tL; i--) if (ev[i].kind === 'pat') ev.splice(i, 1);   // the engine cancels what it had scheduled
    frozenFrom = tL; sinceLaunch = [];
    pump(now + 0.45 + rnd() * 0.6);                                    // tic, tic, TAC
    ok(sinceLaunch.length === 0, `${tag}: ${sinceLaunch.length} pattern notes written during a countdown`);
    frozenFrom = -1;
    const tC = now + 0.004; c.downbeat(tC, { part: m.part, bar: m.bar });
    for (let i = ev.length - 1; i >= 0 && ev[i].t >= tC; i--) if (ev[i].kind === 'pat') ev.splice(i, 1);
    const got = c.next(tC + AHEAD); ev.push(...got);
    const first = got.find((e) => e.kind === 'pat');
    ok(first && first.t === tC && first.step === 0 && first.track === 'lead', `${tag}: first note after downbeat(${tC.toFixed(3)}) is ${first ? `${first.track} step ${first.step} at ${first.t.toFixed(4)}` : 'missing'}`);
    ok(first && first.chord === V.parts[m.part][m.bar][0], `${tag}: the catch of move ${k} starts ${first && first.chord}, the tune expects ${V.parts[m.part][m.bar][0]}`);
    ok(got.some((e) => e.kind === 'pad' && e.t === tC), `${tag}: no pad change on the downbeat`);
    beats++; k++;
  }
  ev.sort((a, b) => a.t - b.t);
  const st = analyse(tag, V, ev);
  ok(beats > 50, `${tag}: only ${beats} catches in ${SECS} s`);
  console.log(`   ${beats} catches, each restarting the bar on its own chord`);
  void st;
}
// downbeat without a target = the next bar of the cycle; resume = the same bar
{
  const V = VENUES.lumera, c = new Conductor(V, 3); c.setState({ intensity: 1 }); c.start(0);
  c.next(1); c.downbeat(1.0); const a = c.next(1.2).find((e) => e.kind === 'pat' && e.t >= 1);
  c.downbeat(2.0); const b = c.next(2.2).find((e) => e.kind === 'pat' && e.t >= 2);
  c.launch(2.5); ok(c.next(9).filter((e) => e.kind === 'pat' && e.t >= 2.5).length === 0, 'launch: the cursor is not frozen');
  c.resume(3.0); const r = c.next(3.2).find((e) => e.kind === 'pat' && e.t >= 3);
  ok(a && a.chord === 'G/D' && b && b.chord === 'Dm9' && a.t === 1 && b.t === 2, `downbeat(): ${a && a.chord} then ${b && b.chord} (expected G/D then Dm9)`);
  ok(r && r.chord === 'Dm9' && r.t === 3, `resume(): restarts ${r && r.chord} (expected the same bar, Dm9)`);
}

console.log('');
for (const n of notes) console.log('note: ' + n);
if (fails.length) { console.log(`FAIL (${fails.length})`); for (const f of fails.slice(0, 60)) console.log('  ' + f); if (fails.length > 60) console.log(`  ... and ${fails.length - 60} more`); process.exitCode = 1; } else console.log('OK');
