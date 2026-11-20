// DEADPOINT: Open Air — the conductor: a score (src/audio/scores.js) plus the state of the climb
// in, note events out. Pure (no Web Audio, no DOM): the engine in src/audio-outdoor.js plays what
// next() returns, test/music_check.mjs reads 240 s of it.
//
// Time is the audio clock in seconds. The music is generated bar by bar:
//   - every bar draws a pattern variant per instrument from a Markov chain that never repeats within
//     two bars, a fill every fourth bar, one instrument resting one bar in eight, voicings that climb
//     with the route, human timing (Gaussian jitter, thumb early, fingers late, swing that drifts,
//     tempo that breathes): four minutes without an audible loop;
//   - the countdown of a move is on the game clock and cannot be quantised, so the music yields:
//     launch(t) freezes the cursor (ringing strings ring on, the tic-tic-TAC reads as a fill) and
//     downbeat(t) restarts the bar on the next chord. One catch = one chord: the player sets the
//     harmonic rhythm, and the first event after downbeat(t) is exactly at t;
//   - call(chord, target) writes the tic-tic-TAC in key; melody(route) writes the tune the catches play.
//
// Event: { t, g, kind, track, inst, midi | hit, vel, rr, cents, string, step, bar, dur?, glide?, from? }
//   t     when it sounds; g = its place on the grid (t - g is the humanisation)
//   kind  'pat' (pattern voice: on the pulse bus, may be stolen) | 'theme' (the written tune: cue bus)
//         | 'pad' ({ notes: [3], sus: [tension, resolution] }: the engine retunes the live pad)
//   string  notes sharing it choke each other (a guitar has six strings, a tine rings once)
import { mulberry32, gauss, hashStr } from './dsp.js';
import { pc, chordScale, chordTones } from './scores.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const BASS_LO = 32, BASS_HI = 49, CHIME_LO = 79, CHIME_HI = 96;

export class Conductor {
  constructor(venue, seed = 1) {
    this.V = venue;
    this.rnd = mulberry32((seed ^ hashStr(venue.id)) >>> 0);
    // what the engine tells us about the climb (setState); everything is optional
    this.st = { intensity: 1, part: venue.form ? venue.form[0][0] : venue.home, height: 0, pump: 0, rest: false, cruise: false, hang: false, theme: false, tier: 'high', layers: {} };
    this.bar = 0;            // index inside the part's cycle of the next bar to write
    this.count = 0;          // bars written since the start (fills, rests)
    this.t = 0;              // start time of the next bar
    this.frozen = false;
    this.q = [];             // written, not yet handed out (sorted by t)
    this.marks = [];         // { t, chord, part, bar }: which chord sounds when
    this.hist = {};          // per track: the last two variants
    this.mel = null;         // melody(route) result
    this.secPart = null;     // part per route section
    this.idleN = 0; this.formIdx = 0; this.themeFlag = false; this.restBar = -1; this.prevBass = null;
    this.ph = this.rnd() * TAU; this.ph2 = this.rnd() * TAU;
    this.vcache = new Map();
    this.flat = null;
  }

  setState(o) { Object.assign(this.st, o); }
  get home() { const V = this.V; return V.chords[V.parts[V.home][0][0]]; }
  // the chord sounding at time t (the engine asks at a tic, a clip, an "Allez!")
  chordAt(t) { const m = this.posAt(t); return m ? m.chord : this.home; }
  posAt(t) { let r = null; for (const m of this.marks) { if (m.t <= t + 1e-6) r = m; else break; } return r || this.marks[0] || null; }

  // ---- transport ----
  // forget everything written from t on (the engine cancels what it had already scheduled)
  drop(t) {
    let i = this.q.length; while (i > 0 && this.q[i - 1].t >= t - 1e-4) i--;
    this.q.length = i;
    let j = this.marks.length; while (j > 1 && this.marks[j - 1].t >= t - 1e-4) j--;
    this.marks.length = j;
  }
  // (re)start writing at t; at = { part, bar } moves the cursor
  start(t, at) {
    this.drop(t); this.frozen = false; this.t = t;
    if (at && at.part && this.V.parts[at.part]) this.st.part = at.part;
    if (at && at.bar != null) this.bar = at.bar;
  }
  // the countdown of a move begins: stop writing; what rings, rings
  launch(t) { this.drop(t); this.frozen = true; }
  // the catch: the bar restarts at t on the next chord (or at = { part, bar }: the chord this move
  // owns in the form, so the tune and its harmony stay together after a fall; at = { same: true }
  // restarts the bar that was sounding, used when a countdown ends without a catch)
  downbeat(t, at) {
    const cur = this.posAt(t);
    this.drop(t); this.frozen = false; this.t = t;
    if (at && at.part && this.V.parts[at.part]) { this.st.part = at.part; this.bar = at.bar || 0; }
    else if (cur) this.bar = cur.bar + (at && at.same ? 0 : 1);
  }
  resume(t) { this.downbeat(t, { same: true }); }
  // everything that sounds before `until`, in order
  next(until) {
    let guard = 0;
    while (!this.frozen && this.t < until && guard++ < 64) this.writeBar();
    let i = 0; while (i < this.q.length && this.q[i].t < until) i++;
    return this.q.splice(0, i);
  }

  // ---- writing ----
  pick(id, n) {                       // any variant but the last two
    const h = this.hist[id] || (this.hist[id] = [-1, -1]), ok = [];
    for (let i = 0; i < n; i++) if (i !== h[0] && i !== h[1]) ok.push(i);
    const v = ok.length ? ok[Math.floor(this.rnd() * ok.length)] : Math.floor(this.rnd() * n);
    h[1] = h[0]; h[0] = v;
    return v;
  }
  on(tr) {
    const s = this.st;
    if (tr.layer && !(s.layers && s.layers[tr.layer])) return false;
    if (tr.from > s.intensity) return false;
    if (s.tier === 'low' && tr.id === 'second') return false;          // low tier: no second instrument
    if (tr.kind === 'bass' && s.height > 0.85) return false;           // up high the air thins: the bass leaves
    if (tr.id === 'drum' && s.pump >= 0.5) return false;               // pumped: the heartbeat is the drum
    if (tr.id === 'shaker' && s.rest) return false;                    // resting: the engine's shake guide plays instead
    return true;
  }
  // the voicing climbs with the route: the top note rises a chord tone every quarter of the height
  voicing(ch) {
    const k = Math.min(3, Math.floor(this.st.height * 4 + 1e-6));
    if (!k) return ch.v;
    const key = ch.v.join() + k;
    let v = this.vcache.get(key);
    if (v) return v;
    const tones = chordTones(ch), up = (m) => { let x = m + 1; while (!tones.includes(pc(x))) x++; return x; };
    v = ch.v.slice();
    for (let i = 0; i < k; i++) { const n = up(v[4]); if (n > this.V.leadMax) break; v[4] = n; }
    if (k >= 2) { const n = up(v[3]); if (n < v[4]) v[3] = n; }
    this.vcache.set(key, v);
    return v;
  }
  stepUp(m, ch) { const sc = chordScale(this.V, ch); let x = m + 1; while (!sc.includes(pc(x))) x++; return Math.min(x, this.V.leadMax); }
  bassNote(code, ch, nextCh) {
    const b = ch.b;
    if (code === 'r') return b;
    if (code === '8') return b + 12 <= BASS_HI ? b + 12 : b;
    const fifth = () => {            // the chord's fifth above the bass note (its root when the bass already has the fifth)
      const want = pc(b) === (ch.r + 7) % 12 ? ch.r : (ch.r + 7) % 12;
      let m = b + 1; while (pc(m) !== want) m++;
      return m > BASS_HI ? m - 12 : m;
    };
    if (code === '5' || !nextCh || nextCh.b === b) return fifth();
    const sc = chordScale(this.V, nextCh);                             // 'a': the scale step under the next root
    let m = nextCh.b - 1; while (!sc.includes(pc(m))) m--;
    return m < BASS_LO ? m + 12 : m;
  }
  // tension voice of the pad: the fourth over the root, and the third it resolves to on a clip
  sus(ch) {
    let s = 60 + ((ch.r + 5) % 12); if (s < 64) s += 12;
    const t = chordTones(ch);
    return [s, t.includes((ch.r + 3) % 12) ? s - 2 : s - 1];
  }
  mark(t, chord, part, bar) { this.marks.push({ t, chord, part, bar }); if (this.marks.length > 10) this.marks.shift(); }
  wrapForm() {
    const V = this.V, nb = V.parts[this.st.part].length;
    if (this.bar >= nb) { this.bar = 0; this.formIdx++; }
    const f = V.form[this.formIdx % V.form.length];
    this.st.part = f[0]; this.themeFlag = f[1];
  }

  writeBar() {
    const V = this.V, s = this.st;
    if (s.intensity <= 0 || s.hang) return this.writeIdle();
    if (V.form) this.wrapForm();
    const part = V.parts[s.part] || V.parts[V.home], nb = part.length, bi = ((this.bar % nb) + nb) % nb;
    const chords = part[bi].map((n) => V.chords[n]), split = chords.length > 1;
    const nextCh = V.chords[part[(bi + 1) % nb][0]];
    const t0 = this.t, spb = V.spb, half = spb / 2;
    // tempo breathes 2% over 30 s; pumped, it drags 3%
    const sd = (60 / V.bpm / V.div) * (1 + 0.02 * Math.sin(TAU * t0 / 30 + this.ph)) * (1 + 0.03 * s.pump);
    const sw = V.swing ? V.swing[0] + (V.swing[1] - V.swing[0]) * (0.5 + 0.5 * Math.sin(TAU * t0 / 23 + this.ph2)) : 0.5;
    const grid = (st) => t0 + (V.swing ? (st >> 1) * 2 + (st & 1 ? 2 * sw : 0) : st) * sd;
    const sig = V.sigma, rnd = this.rnd, out = [], count = this.count;
    const vary = (v) => clamp(v * (1 + 0.12 * (rnd() * 2 - 1)), 0.05, 1);
    // role: 'anchor' (the downbeat itself: on the grid to the sample), 'thumb' 4 ms early, 'finger' 5 ms late
    const chordOf = (step) => (split && step >= half ? chords[1] : chords[0]);
    const note = (tr, step, midi, vel, role, string, extra) => {
      const g = grid(step);
      let t = role === 'anchor' ? g : g + clamp(gauss(rnd) * sig, -2 * sig, 2 * sig) + (role === 'thumb' ? -0.004 : role === 'finger' ? 0.005 : 0);
      if (t < t0) t = t0;                                              // nothing sounds before its bar
      const v = vary(vel);
      const e = { t, g, kind: 'pat', track: tr.id, inst: tr.inst, midi, vel: v, rr: rnd() < (v - 0.45) * 2.2 ? 1 : 0,
        cents: (rnd() - 0.5) * 6 - 8 * s.pump, string, step, bar: count, chord: chordOf(step).name };   // 3 cents of drift; pumped, the strings sag 8
      if (extra) Object.assign(e, extra);
      out.push(e);
    };

    const themeOn = !!V.theme && V.themeParts.includes(s.part) && (V.form ? this.themeFlag : (s.cruise || s.rest || s.theme));
    const fillBar = count % 4 === 3 && !s.rest && !themeOn;
    if (count % 8 === 0) this.restBar = count + 1 + Math.floor(rnd() * 7);
    const active = V.tracks.filter((tr) => this.on(tr));
    let restId = null;
    if (count === this.restBar && !s.rest) { const el = active.filter((tr) => tr.kind !== 'lead'); restId = el.length ? el[Math.floor(rnd() * el.length)].id : 'lead'; }

    for (const tr of active) {
      const P = tr.pat;
      let ents;
      if (s.rest) ents = P.half || [];                                 // half-time while she shakes out
      else if (tr.kind === 'lead' && themeOn) ents = P.under || P.half || P.v[0];
      else if (tr.id === restId) { if (tr.kind !== 'lead') continue; ents = P.half || P.v[0]; }   // a solo instrument thins out instead
      else {
        const pool = s.tier === 'low' && P.eighths ? P.eighths : null;
        ents = P.v[pool ? pool[this.pick(tr.id, pool.length)] : this.pick(tr.id, P.v.length)];
        if (fillBar && P.fill) { const f = P.fill[Math.floor(rnd() * P.fill.length)], cut = spb * 0.75; ents = ents.filter((e) => e[0] < cut).concat(f); }
      }
      if (tr.kind === 'lead') {
        const gtr = tr.inst === 'gtr';
        for (const [step, what, vel] of ents) {
          const ch = chordOf(step), v = this.voicing(ch), idx = what === '4+' ? 4 : what;
          const midi = what === '4+' ? this.stepUp(v[4], ch) : v[idx];
          note(tr, step, midi, vel, step === 0 && idx === 0 ? 'anchor' : gtr && idx < 2 ? 'thumb' : 'finger', gtr ? 's' + idx : 'n' + midi);
        }
      } else if (tr.kind === 'bass') {
        // a split bar: the bass states the second root on the half bar, whatever the variant says
        if (split && !s.rest) ents = ents.filter((e) => e[0] < half || e[0] > half + 2).concat([[half, 'r', 0.75]]).sort((a, b) => a[0] - b[0]);
        for (const [step, code, vel] of ents) {
          const second = split && step >= half, ch = second ? chords[1] : chords[0];
          const midi = this.bassNote(code, ch, split && !second ? chords[1] : nextCh);
          note(tr, step, midi, vel, 'bass', 'b', tr.glide ? { glide: tr.glide, from: this.prevBass == null ? midi : this.prevBass } : null);
          this.prevBass = midi;
        }
      } else if (tr.kind === 'drum') {
        for (const [step, hit, vel] of ents) note(tr, step, null, vel, 'drum', null, { hit, rr: Math.floor(rnd() * 3) });
      } else if (tr.kind === 'dyad') {
        for (const [step, which, vel] of ents) {
          const d = chordOf(step).d;
          if (which !== 1) note(tr, step, d[0], vel, 'bar', 'n' + d[0]);
          if (which !== 0) note(tr, step, d[1], which === 2 ? vel * 0.9 : vel, 'finger', 'n' + d[1]);
        }
      } else if (tr.kind === 'chime') {
        for (const [step, idx, vel] of ents) {
          let m = this.voicing(chordOf(step))[idx] + 12;
          while (m < CHIME_LO) m += 12; while (m > CHIME_HI) m -= 12;
          note(tr, step, m, vel, 'finger', 'n' + m);
        }
      }
    }
    if (themeOn) {
      const k = bi % V.theme.length, alt = V.themeAlt && V.themeAlt[s.part] && V.themeAlt[s.part][k];
      let inst = V.tracks[0].inst;
      if (V.themeLayer) for (const L in V.themeLayer) if (s.layers && s.layers[L]) inst = V.themeLayer[L];
      for (const [step, midi, len] of alt || V.theme[k]) {
        const g = grid(step);
        out.push({ t: Math.max(t0, g + 0.004 + clamp(gauss(rnd) * sig, -sig, 2 * sig)), g, kind: 'theme', track: 'theme', inst, midi, vel: clamp(0.8 * (1 + 0.08 * (rnd() * 2 - 1)), 0, 1),
          rr: 1, cents: (rnd() - 0.5) * 4, string: 'mel', step, bar: count, dur: len * sd, chord: chordOf(step).name });
      }
    }
    out.push({ t: t0, g: t0, kind: 'pad', track: 'pad', notes: chords[0].pad, sus: this.sus(chords[0]), step: 0, bar: count, chord: chords[0].name });
    if (split) out.push({ t: grid(half), g: grid(half), kind: 'pad', track: 'pad', notes: chords[1].pad, sus: this.sus(chords[1]), step: half, bar: count, chord: chords[1].name });
    out.sort((a, b) => a.t - b.t || (a.kind === 'pad' ? 1 : 0) - (b.kind === 'pad' ? 1 : 0));
    for (const e of out) this.q.push(e);
    this.mark(t0, chords[0], s.part, bi);
    if (split) this.mark(grid(half), chords[1], s.part, bi);
    this.t = t0 + spb * sd; this.bar = bi + 1; this.count++;
  }

  // Intensity 0: the place has the floor. A fragment of the theme in free time on the solo
  // instrument every 7-11 s; hanging on the rope, only a high chime now and then.
  writeIdle() {
    const V = this.V, s = this.st, rnd = this.rnd, t0 = this.t, home = this.home, lead = V.tracks[0].inst;
    this.q.push({ t: t0, g: t0, kind: 'pad', track: 'pad', notes: home.pad, sus: this.sus(home), step: 0, bar: this.count, chord: home.name });
    this.mark(t0, home, V.home, 0);
    if (s.hang) {
      const chime = V.tracks.find((tr) => tr.kind === 'chime' && this.on({ ...tr, from: 0 }));
      let t = t0 + 0.5 + rnd() * 0.9;
      for (let i = 0, n = rnd() < 0.4 ? 2 : 1; i < n; i++) {
        let m = home.v[2 + Math.floor(rnd() * 3)] + 12;
        if (chime) { while (m < CHIME_LO) m += 12; while (m > CHIME_HI) m -= 12; } else while (m > V.leadMax) m -= 12;
        this.q.push({ t, g: t, kind: 'theme', track: 'theme', inst: chime ? chime.inst : lead, midi: m, vel: 0.4 + 0.1 * rnd(), rr: 0, cents: 0, string: 'idle' + i, step: 0, bar: this.count, chord: home.name, free: true });
        t += 0.45 + rnd() * 0.5;
      }
      this.t = t0 + 3.2 + rnd() * 2.8;
    } else {
      const bar = V.theme[this.idleN++ % V.theme.length], notes = rnd() < 0.3 ? bar : bar.slice(0, 3);
      const sd = (60 / V.bpm / V.div) * 1.5;                           // half as slow again, and slowing
      let last = 0;
      for (const [step, midi, len] of notes) {
        const t = t0 + 0.6 + step * sd * (1 + 0.012 * step) + rnd() * 0.02;
        this.q.push({ t, g: t, kind: 'theme', track: 'theme', inst: lead, midi, vel: 0.48 + 0.14 * rnd(), rr: 0, cents: (rnd() - 0.5) * 4, string: 'mel', step, bar: this.count, dur: len * sd * 1.3, chord: home.name, free: true });
        last = t - t0;
      }
      this.t = t0 + Math.max(last + 3, 7 + rnd() * 4);
    }
    this.count++;
  }

  // ---- the call and the tune ----
  // tic, tic, TAC in key, out of tempo: TAC is the target (the next note of the route's melody);
  // tic 2 is the scale step below it, or the leading tone over a dominant (C# over A7 into D, D#
  // over B7 into E); tic 1 is the chord tone below that. Target D over Dm gives the gym's A C D.
  call(chord, target) {
    const sc = chordScale(this.V, chord), tones = chordTones(chord);
    let t2 = target - 1; while (!sc.includes(pc(t2))) t2--;
    const lead = (chord.r + 4) % 12;
    if (chord.dom && pc(target - 1) === lead && tones.includes(lead)) t2 = target - 1;
    let t1 = t2 - 1; while (!tones.includes(pc(t1))) t1--;
    return [t1, t2, target];
  }
  // Which part and bar each move of a route owns: sequences alternate A and A2, a crux is B, the last
  // sequence (the headwall) is C. Links are cruised without input: they own nothing (null).
  formOf(route) {
    const V = this.V, n = route.moves.length, out = new Array(n).fill(null);
    const secs = route.secs && route.secs.length ? route.secs : [{ i0: 0, i1: n - 1, crux: false, link: false }];
    const seqs = secs.filter((s) => !s.link);
    this.secPart = [];
    let k = 0;
    secs.forEach((s, si) => {
      if (s.link) { this.secPart[si] = V.home; return; }
      const last = k === seqs.length - 1;
      let part = s.crux ? 'B' : last && seqs.length > 1 ? 'C' : k % 2 ? 'A2' : 'A';
      if (!V.parts[part]) part = V.home;
      this.secPart[si] = part;
      for (let i = s.i0, j = 0; i <= s.i1 && i < n; i++) if (!route.moves[i].auto) out[i] = { part, bar: j++ % V.parts[part].length, sec: si };
      k++;
    });
    return out;
  }
  // The route's own tune, one note per timed move: a scale step up when the hold is to the right,
  // down to the left, a fourth up on a dyno, then snapped to the chord its catch will start; the
  // move that arrives where she clips lands on root or fifth, the last one on the tonic.
  // Two things keep it a tune and not a trill: at the edge of the range the contour turns round
  // and keeps going (a traverse to the left is a scale down, then an arc back up), and a note is
  // not welcome back right after the one that followed it.
  melody(route) {
    const V = this.V, mv = route.moves, n = mv.length, hold = {};
    for (const h of route.holds) hold[h.id] = h;
    const form = this.formOf(route), clipAt = new Set();
    for (const b of route.bolts || []) if (!b.auto) clipAt.add(Math.ceil((b.clipFirst + b.clipLast) / 2) - 1);
    const inScale = (m) => V.scale.includes(pc(m));
    const step = (m, k) => { const d = k > 0 ? 1 : -1; for (let i = 0; i < Math.abs(k); i++) { m += d; while (!inScale(m)) m += d; } return m; };
    let cur = V.melStart, prev = -1, dir = 1, flip = 1;
    const out = [];
    for (let k = 0; k < n; k++) {
      const f = form[k];
      if (!f) { out.push(null); continue; }
      const a = hold[mv[k].from], b = hold[mv[k].to], dx = a && b ? b.x - a.x : 0;
      if (Math.abs(dx) > 0.03) dir = dx > 0 ? 1 : -1;
      let steps = mv[k].dyno ? 3 : dir * flip, want = step(cur, steps);
      if (want > V.melHi || want < V.melLo) { if (!mv[k].dyno) flip = -flip; steps = -steps; want = step(cur, steps); }
      const ch = V.chords[V.parts[f.part][f.bar][0]];
      const fixed = k === n - 1 || clipAt.has(k);
      const tones = k === n - 1 ? [V.tonic] : clipAt.has(k) ? [ch.r, (ch.r + 7) % 12] : chordTones(ch);
      const triad = [ch.r, (ch.r + 3) % 12, (ch.r + 4) % 12, (ch.r + 7) % 12];
      let best = cur, score = 1e9;
      for (let p = V.melLo; p <= V.melHi; p++) {
        if (!tones.includes(pc(p))) continue;
        const sc = Math.abs(p - want) + (p === cur ? (fixed ? 7 : 4) : 0) + (p === prev ? 1.2 : 0)
          + (p !== cur && Math.sign(p - cur) !== Math.sign(steps) ? 0.6 : 0) + (triad.includes(pc(p)) ? 0 : 0.3);
        if (sc < score) { score = sc; best = p; }
      }
      out.push({ midi: best, part: f.part, bar: f.bar, sec: f.sec });
      prev = cur; cur = best;
    }
    this.mel = out;
    return out;
  }
  // the note the catch of move k plays: from the route's tune, or (no route set) the theme's own
  // notes in order; null on a cruised move; past the last move, the tonic (the anchor)
  target(k) {
    const V = this.V;
    if (this.mel) {
      if (k < this.mel.length) return this.mel[k];
      let m = 60 + V.tonic; while (m < V.melLo + 5) m += 12;
      return { midi: m, part: null, bar: null };
    }
    const flat = this.flat || (this.flat = V.theme.flat());
    return { midi: flat[((k % flat.length) + flat.length) % flat.length][1], part: null, bar: null };
  }
}
