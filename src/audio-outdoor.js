// DEADPOINT: Open Air — the venue engine: music, ambience and foley of the crags and the hub, installed
// on the existing Sound (src/audio.js) by installOutdoor(sfx).
//
//   bank       src/audio/dsp.js renders every pitched one-shot ONCE into an AudioBuffer, one note per
//              task, off the climb. A voice is one AudioBufferSourceNode + one GainNode; pan, level and
//              reverb send live on five instrument buses.
//   conductor  src/audio/conductor.js writes the score bar by bar from the state of the climb; run()
//              plays what it hands out inside the Sound's own look-ahead (25 ms timer, 140 ms ahead).
//   hooks      src/audio.js calls `this.od.x(...)` at every cue. In the gym each hook answers
//              false / null and the gym plays exactly as it always did; this file builds nothing
//              (no node, no buffer) until the first venue that is not the gym.
//   never silent  a cue asked for before its buffers exist falls back to the gym's triangle tone at
//              the same pitch; a pattern only uses the notes that are ready.
//
// Signal flow (everything ends in the Sound's master: its mute, soft clip and compressor apply):
//   lead second bass drum shaker -> pulse -+
//   theme ---------------------------> free -+-> mus -> [Sound: musicLP (pump) -> duck -> tape] -> master
//   pad (6 triangles + the run-out voice) ---+    +-> wet -+
//   cue (tic, TAC, the catch's note; never ducked, never stolen) -> master, -> cueSend -+-> vin -> venue reverb -> master
//   foley (the Sound's own sfx bus) -------------------------------------> fxSend ------+
//   ambience (wind, birds, cicadas, sea; never ducked) -> amb -> master    birds -------+
import { BANK, VENUES, GEAR_TONES, GEAR_SLOT, pc, chordScale } from './audio/scores.js';
import { bankJobs, renderJob, mtof, mulberry32, METAL_F0 } from './audio/dsp.js';
import { Conductor } from './audio/conductor.js';

const VOICES = { high: 24, mid: 18, low: 10 };   // one-shot voices (TECH 6)
const FADE = 0.6;                                // venue cross-fade, seconds
const BANK_SEED = 1;                             // the bank is the same on every device (golden checksums)
const FLOW = 3;                                  // mirrors TUNE.flowCombo
const LAG = 0.0015;                              // a buffer starts at full level, the click of the cue ramps up in 2 ms: line them up
const SHAKE = 0.16;                              // mirrors TUNE.shakeGap: the rest guide ticks at 6.25 Hz
const GYM = { music: 0.3, mwet: 0.3, verbRet: 0.5, room: 0.014 };   // what Sound.init() sets, restored on the way back
// music level per intensity (x mix.music): the bands of test/audio_check.mjs, per venue
const LV = { lumera: [1, 1.2, 1.4, 1.65], sirena: [1, 1.6, 1.7, 2.2], hub: [1, 1.25, 1.25, 1.25] };
const PAD_I = [1.2, 0.8, 0.9, 1];                // idle: the pad carries the music
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const below = (m, n, scale) => { while (n-- > 0) { m--; while (!scale.includes(pc(m))) m--; } return m; };

export function installOutdoor(sfx) {
  if (sfx.od) return sfx;
  const od = sfx.od = {
    id: 'gym', V: null, cond: null, seed: 1, pend: null, layers: {}, route: null, mel: null, melNotes: null,
    k: 0, fly: null,         // index of the move whose catch comes next (the route's tune); the move in flight
    exp: null,               // setExposure() input
    hanging: false, hangAt: 0, clipping: false, placed: 0,
    quietUntil: 0, resumeAt: 0, actT: -9, topT: -9, fallT: -9, lastNote: 0, call: null, callT: -9,
    mode: null, secSeen: -1, now: 0,
    hbNext: 0, breathNext: 0, shakeT: 0, gustT: 0, birdT: 0, swellT: 0, creakT: 0,
    rnd: mulberry32(0x0D0A1), G: null, gymOn: true, stat: { voices: 0, maxLive: 0, steals: 0, dropped: 0 },
    // bank
    buf: new Map(), jobs: [], left: {}, total: 0, done: 0, timer: null, waiters: [], noRate: false,
  };
  let G = null;
  const live = [], strings = new Map(), memo = new Map();
  const rnd = () => od.rnd();
  const T = () => sfx.now();
  const tier = () => sfx.tier || 'mid';

  // ================================================================================== bank
  const instsOf = (id) => {
    const V = VENUES[id]; if (!V) return [];
    let list = V.bank.slice();
    if (V.layerBank) for (const L in V.layerBank) if (od.layers[L]) list.push(...V.layerBank[L]);
    if (tier() === 'low') list = list.filter((i) => !/^(birds|cicada)/.test(i));   // dropped on the low tier
    return list;
  };
  function need(insts) {
    const c = sfx.ctx; if (!c) return;
    const fresh = [...new Set(insts)].filter((i) => BANK[i] && !(i in od.left));
    if (!fresh.length) return;
    const jobs = bankJobs(BANK, c.sampleRate, BANK_SEED, fresh, tier() === 'low' ? 1 : 9);
    for (const j of jobs) od.left[j.inst] = (od.left[j.inst] || 0) + 1;
    // first what the cues need: the soft stroke of every instrument in the order the venue lists them, then the rest
    jobs.sort((a, b) => a.rr - b.rr || fresh.indexOf(a.inst) - fresh.indexOf(b.inst));
    od.jobs.push(...jobs); od.total += jobs.length;
    pump();
  }
  function renderOne() {
    const c = sfx.ctx; let j = od.jobs.shift(); if (!j) return;
    try {
      if (od.noRate && j.sr !== c.sampleRate) j = { ...j, sr: c.sampleRate };
      let x = renderJob(j), b;
      try { b = c.createBuffer(1, x.length, j.sr); } catch (e) {     // a WebKit that refuses the bank's own rate: use the context's
        od.noRate = true; j = { ...j, sr: c.sampleRate }; x = renderJob(j); b = c.createBuffer(1, x.length, j.sr);
      }
      b.getChannelData(0).set(x);
      od.buf.set(j.key, b);
    } catch (e) { /* a note that fails to render is a note that is never ready */ }
    od.left[j.inst]--; od.done++;
    if (od.waiters.length) od.waiters = od.waiters.filter((w) => { if (!ready(w.id)) return true; w.ok(true); return false; });
  }
  // One note per task, off the climb: nothing is rendered during a flight or within 2.5 s of a timed
  // action (launch, tic, catch, clip, fall); in the 8 s after one the build only trickles (a note every
  // 120 ms: a hang, a rest, reading the next move); anywhere else (hub, rack, route card, result) the
  // notes follow each other with a 4 ms breath.
  function pump() {
    if (od.timer || !od.jobs.length || sfx.offline) return;
    const c = sfx.ctx, since = c ? c.currentTime - od.actT : 99;
    od.timer = setTimeout(() => {
      od.timer = null;
      if (sfx.ctx && !(sfx.flying || sfx.ctx.currentTime - od.actT < 2.5)) renderOne();
      pump();
    }, since < 8 ? 120 : 4);
  }
  function ready(id = od.id) {
    if (id === 'gym') return true;
    if (!sfx.ctx || !VENUES[id]) return false;
    return instsOf(id).every((i) => od.left[i] === 0);
  }
  const noteBuf = (inst, midi, rr) => {
    const s = BANK[inst]; if (!s) return null;
    const near = clamp(s.lo + s.step * Math.round((midi - s.lo) / s.step), s.lo, s.lo + s.step * Math.floor((s.hi - s.lo) / s.step));
    for (const n of [near, near - s.step, near + s.step]) for (const r of rr ? [rr, 0] : [0]) {
      const buf = od.buf.get(`${inst}/${n}/${r}`);
      if (buf) return { buf, note: n };
    }
    return null;
  };
  const hitBuf = (inst, hit, rr = 0) => od.buf.get(`${inst}/${hit}/${rr}`) || od.buf.get(`${inst}/${hit}/0`) || null;
  const pathBuf = (path, rr) => { if (!path) return null; const [inst, hit] = path.split('/'); return hitBuf(inst, hit, rr); };

  // ================================================================================== graph
  // smooth, de-duplicated parameter moves (run() calls these every 25 ms)
  const tgt = (key, param, v, t, tau, force) => {
    const last = memo.get(key);
    if (!force && last != null && Math.abs(v - last) <= 0.02 * Math.max(Math.abs(last), 1e-4)) return;
    memo.set(key, v); param.setTargetAtTime(v, Math.max(0, t), tau);
  };
  function ensureGraph() {
    if (G) return;
    const c = sfx.ctx, low = tier() === 'low';
    const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    const filt = (type, f, Q, to) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = Q; if (to) n.connect(to); return n; };
    const panTo = (p, to) => { if (low || !c.createStereoPanner) return to; const n = c.createStereoPanner(); n.pan.value = p; n.connect(to); return n; };
    const loop = (buf, to, rate = 1) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(0, rnd() * Math.max(0, buf.duration - 0.1)); return s; };
    G = od.G = { on: false, verbs: {}, bus: {}, pan: {} };
    G.mus = gain(0);
    G.pulse = gain(1, G.mus); G.free = gain(1, G.mus);
    for (const k of ['lead', 'second', 'bass', 'drum', 'shaker']) {
      const g = gain(0.5); let dst = G.pulse;
      if (!low && c.createStereoPanner) { const p = c.createStereoPanner(); p.connect(G.pulse); G.pan[k] = p; dst = p; }
      g.connect(dst); G.bus[k] = g;
    }
    G.theme = gain(0.85, G.free);
    G.riser = gain(0.3);
    G.vin = gain(1);
    G.wet = gain(0.2, G.vin); G.mus.connect(G.wet);
    G.cue = gain(1); G.cueSend = gain(0.22, G.vin); G.cue.connect(G.cueSend);
    G.fxSend = gain(0.14, G.vin);
    // air pad: the only oscillators that stay on (3 notes x 2 triangles + the run-out voice = 7; low tier 4).
    // The second triangle of a note sings an octave up: 220-390 Hz alone is under a phone's speaker.
    G.padLP = filt('lowpass', 900, 0.7); G.padG = gain(0, G.mus); G.padLP.connect(G.padG);
    const padMix = gain(low ? 0.24 : 0.17, G.padLP);
    G.padMul = low ? [2] : [1, 2];
    G.pad = [57, 62, 64].map((m) => G.padMul.map((mul, i) => { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = mtof(m) * mul; o.detune.value = low ? 0 : i ? 7 : -7; o.connect(padMix); o.start(); return o; }));
    G.kBus = !low && c.createStereoPanner ? 1 : 0.71;           // no panner: a mono voice would come out 3 dB hotter
    G.susG = gain(0, G.padLP);
    G.susO = c.createOscillator(); G.susO.type = 'triangle'; G.susO.frequency.value = mtof(67); G.susO.connect(G.susG); G.susO.start();
    // ambience
    G.amb = gain(0);
    G.windG = gain(0, G.amb); G.windA = filt('bandpass', 380, 0.8, G.windG); G.windB = filt('bandpass', 820, 0.9, G.windG);
    G.whG = gain(0, G.amb); G.wh = filt('bandpass', 2200, 14, G.whG);
    G.wind = loop(sfx.pink, G.windA); G.wind.connect(G.windB); G.wind.connect(G.wh);
    G.hush = gain(1, G.amb);                                   // birds and cicadas hold their breath on a whipper
    G.cicG = gain(0, G.hush); G.cic = null;
    G.birdLP = filt('lowpass', 8000, 0.5); G.birdDry = gain(0.3, G.hush); G.birdLP.connect(G.birdDry);
    G.birdWet = gain(1, G.vin); G.birdLP.connect(G.birdWet);
    G.birdPan = [-0.7, 0, 0.7].map((p) => panTo(p, G.birdLP));
    G.seaG = gain(0, G.amb); G.sea = null;
    G.gain = gain; G.filt = filt; G.panTo = panTo; G.loop = loop;
  }
  // the venue's outputs and the gym's music are never both wired: a graph nothing listens to is not
  // pulled, so the gym's 20-odd oscillators cost nothing at the crag and the crag costs nothing in the gym
  function plug(on) {
    if (!G || G.on === on) return; G.on = on;
    const f = on ? 'connect' : 'disconnect';
    try {
      G.mus[f](sfx.musicLP); G.riser[f](sfx.musicLP); G.cue[f](sfx.master); G.amb[f](sfx.master); sfx.sfx[f](G.fxSend);
      for (const v of Object.values(G.verbs)) v.ret[f](sfx.master);
    } catch (e) { /* already in that state */ }
  }
  function plugGym(on) {
    if (od.gymOn === on) return; od.gymOn = on;
    try {
      if (on) { sfx.music.connect(sfx.musicLP); sfx.mwet.connect(sfx.wetTape); }
      else { sfx.music.disconnect(sfx.musicLP); sfx.mwet.disconnect(sfx.wetTape); }
    } catch (e) { /* already in that state */ }
  }
  // open-air impulse: short pre-delay, a low-pass that closes along the tail, the slaps off the far wall
  function verbOf(id) {
    if (G.verbs[id] && G.verbs[id].tier === tier()) return G.verbs[id];
    if (G.verbs[id]) { try { G.verbs[id].in.disconnect(); G.verbs[id].ret.disconnect(); } catch (e) { /* gone */ } }
    const c = sfx.ctx, v = VENUES[id].verb, sr = c.sampleRate, tr = tier();
    const secs = tr === 'low' ? 0.6 : tr === 'mid' ? Math.min(v.secs, 1.0) : v.secs, n = Math.floor(sr * secs);
    const ir = c.createBuffer(tr === 'low' ? 1 : 2, n, sr), pre = Math.floor(sr * v.pre);
    for (let ch = 0; ch < ir.numberOfChannels; ch++) {
      const d = ir.getChannelData(ch); let y = 0;
      for (let i = pre; i < n; i++) {
        const x = (i - pre) / (n - pre), fc = v.hi * Math.pow(v.lo / v.hi, x), a = 1 - Math.exp(-2 * Math.PI * fc / sr);
        y += a * ((rnd() * 2 - 1) - y);
        d[i] = y * Math.sqrt((2 - a) / a) * Math.pow(1 - x, v.decay) * 0.5;
      }
      for (const [te, ge] of v.echoes) {
        const i0 = Math.floor(sr * (te + (ch ? -0.017 : 0.013)));
        for (let i = 0; i < 300 && i0 + i < n; i++) d[i0 + i] += ge * (rnd() * 2 - 1) * Math.exp(-i / 60);
      }
    }
    const inG = G.gain(0), conv = c.createConvolver(), ret = G.gain(v.ret);
    conv.buffer = ir; G.vin.connect(inG); inG.connect(conv); conv.connect(ret);
    if (G.on) ret.connect(sfx.master);
    return (G.verbs[id] = { in: inG, ret, tier: tr });
  }

  // ================================================================================== voices
  // kind: 'pat' (pattern: counted, may be stolen, cancelled by a launch) | 'theme' | 'cue' | 'fx' (never stolen)
  function voice(buf, t, gain, dest, o = {}) {
    const c = sfx.ctx, kind = o.kind || 'pat', rate = o.rate || 1;
    for (let i = live.length - 1; i >= 0; i--) if (live[i].end <= t) live.splice(i, 1);
    if (live.length >= (VOICES[tier()] || 18)) {
      // the budget is full: the oldest pattern voice gives way with a 5 ms fade. A cue or a foley hit is never
      // cut short: only its tail (a third of a second old) may go, and only to let another cue in.
      let i = live.findIndex((v) => v.kind === 'pat' && v.t < t - 0.05);
      if (i < 0 && kind !== 'pat') i = live.findIndex((v) => v.t < t - 0.3);
      if (i >= 0) { const v = live[i]; live.splice(i, 1); od.stat.steals++; v.g.gain.setTargetAtTime(0, t, v.kind === 'pat' ? 0.002 : 0.01); try { v.s.stop(t + 0.06); } catch (e) { /* ended */ } }
      else if (kind === 'pat' || kind === 'theme') { od.stat.dropped++; return null; }
    }
    const s = c.createBufferSource(); s.buffer = buf;
    if (o.from != null && o.glide) { s.playbackRate.setValueAtTime(o.from, t); s.playbackRate.exponentialRampToValueAtTime(rate, t + o.glide); }
    else s.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = gain;
    s.connect(g); g.connect(dest); s.start(t);
    let end = t + buf.duration / Math.min(rate, o.from || rate);
    if (o.dur != null && t + o.dur < end) {                    // a written length: the finger damps the string
      const r = t + o.dur; g.gain.setTargetAtTime(0, r, o.damp || 0.05); end = r + (o.damp || 0.05) * 6;
      try { s.stop(end); } catch (e) { /* no stop */ }
    }
    const v = { s, g, t, end, kind };
    od.stat.voices++; if (live.length + 1 > od.stat.maxLive) od.stat.maxLive = live.length + 1;
    if (o.key) {                                               // a string struck again: the old note stops under the finger
      const p = strings.get(o.key);
      if (p && p.end > t) { p.g.gain.setTargetAtTime(0, t, 0.012); p.end = t + 0.08; try { p.s.stop(t + 0.1); } catch (e) { /* ended */ } }
      strings.set(o.key, v);
    }
    live.push(v);
    return v;
  }
  // the launch of a move: what the pattern had already scheduled inside the look-ahead never sounds
  function cancelPats(t) {
    for (let i = live.length - 1; i >= 0; i--) {
      const v = live[i];
      if (v.kind === 'pat' && v.t >= t - 1e-4) { live.splice(i, 1); v.g.gain.value = 0; try { v.s.stop(0); } catch (e) { /* ended */ } }
    }
  }
  function killVoices(t, tau) {
    for (const v of live) { v.g.gain.setTargetAtTime(0, t, tau); try { v.s.stop(t + tau * 8); } catch (e) { /* ended */ } }
    live.length = 0; strings.clear();
  }
  const velGain = (v) => Math.pow(v, 1.4);
  // one pitched note of the bank; false when no buffer is ready for it
  function note(inst, midi, t, gain, dest, o = {}) {
    const r = noteBuf(inst, midi, o.rr || 0); if (!r) return false;
    const rate = Math.pow(2, (midi - r.note) / 12 + (o.cents || 0) / 1200);
    voice(r.buf, t, gain, dest, { ...o, rate, from: o.fromMidi != null ? Math.pow(2, (o.fromMidi - r.note) / 12) : null });
    return true;
  }
  // a cue note: the bank's instrument, or (bank not ready) the gym's triangle at the same pitch.
  // Under the lead's range (the low notes of Punta Sirena's cadence) the marimba takes it.
  function cueNote(inst, midi, t, gain, o = {}) {
    if (midi < BANK[inst].lo - 1 && od.V && od.V.bank.includes('mar') && midi >= BANK.mar.lo - 1) inst = 'mar';
    if (note(inst, midi, t, gain, G.cue, { kind: 'cue', rr: 1, ...o })) return;
    const k = Math.min(1, gain * 1.6);
    sfx.tone({ t, f: mtof(midi), dur: o.dur ? Math.max(0.08, o.dur) : 0.3, g: 0.13 * k, wave: 'triangle' });
    sfx.tone({ t, f: mtof(midi + 12), dur: 0.04, g: 0.04 * k, wave: 'triangle' });
  }
  function play(e) {
    if (e.kind === 'pad') { setPad(e.notes, e.sus, e.t); return; }
    const dest = e.kind === 'theme' ? G.theme : G.bus[e.track] || G.bus.lead;
    if (e.hit) { const b = hitBuf(e.inst, e.hit, e.rr); if (b) voice(b, e.t, velGain(e.vel), dest, { kind: 'pat' }); return; }
    note(e.inst, e.midi, e.t, velGain(e.vel), dest, { kind: e.kind === 'theme' ? 'theme' : 'pat', rr: e.rr, cents: e.cents,
      key: e.string ? e.inst + e.string : null, dur: e.dur, glide: e.glide, fromMidi: e.glide ? e.from : null });
  }
  function setPad(notes, sus, t) {
    od.sus = sus;
    notes.forEach((m, i) => G.pad[i].forEach((o, j) => o.frequency.setTargetAtTime(mtof(m) * G.padMul[j], t, 0.08)));
    G.susO.frequency.setTargetAtTime(mtof(sus[0]), t, 0.08);
  }
  // looped noise for anything longer than the Sound's 4 s buffers (air rush, rope through the anchor)
  function bed(o) {
    const c = sfx.ctx, t = o.t, dur = o.dur, a = Math.min(o.a ?? 0.1, dur * 0.4), rel = Math.min(o.rel ?? 0.25, dur * 0.4);
    const src = c.createBufferSource(); src.buffer = sfx[o.buf || 'pink']; src.loop = true;
    const f = c.createBiquadFilter(); f.type = o.type || 'bandpass'; f.Q.value = o.Q ?? 1;
    f.frequency.setValueAtTime(o.f, t); if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + (o.sweep ?? dur));
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.g, t + a);
    g.gain.exponentialRampToValueAtTime(o.g2 ?? o.g, t + dur - rel); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);   // g -> g2: it swells
    src.connect(f); f.connect(g); g.connect(o.dest || sfx.sfx);
    src.start(t, rnd() * 2); src.stop(t + dur + 0.05);
    return { src, f, g };
  }

  // ================================================================================== foley
  const metalRate = () => {            // the strongest partial of the gate sits on the fifth of the chord of the moment
    const ch = od.cond ? od.cond.chordAt(od.now) : null;
    let f = mtof(60 + ((ch ? ch.r : 2) + 7) % 12); while (f < 1500) f *= 2;
    return f / METAL_F0;
  };
  function metal(kind, t, gain, rate = metalRate()) {
    const b = hitBuf('metal', kind, Math.floor(rnd() * 3));
    if (b) { voice(b, t, gain, sfx.sfx, { kind: 'fx', rate }); return; }
    sfx.tone({ t, f: METAL_F0 * rate, dur: 0.05, g: 0.1 * gain, wave: 'triangle' });       // bank not ready: a plain click
    sfx.noise({ t, dur: 0.012, buf: 'white', type: 'highpass', f: 3000, g: 0.14 * gain });
  }
  // quickdraws knocking on the harness: at every move, quieter with each one she has placed
  function rattle(t, k = 1) {
    const x = od.exp, n = od.route && od.route.bolts ? od.route.bolts.length : 8;
    const share = x && x.draws != null ? clamp(x.draws / 8, 0, 1) : clamp(1 - od.placed / Math.max(1, n), 0, 1);
    const b = share > 0.05 && tier() !== 'low' && hitBuf('metal', 'draw', Math.floor(rnd() * 3));
    if (b) voice(b, t, 0.22 * k * (0.25 + 0.75 * share), sfx.sfx, { kind: 'fx', rate: 0.9 + 0.25 * rnd() });
  }
  const zip = (t, g = 0.5) => sfx.noise({ t, dur: 0.18, buf: 'pink', type: 'bandpass', f: 1200, f2: 2400, Q: 2.2, g, a: 0.035 });
  const shoe = (t, g = 0.1) => {       // rubber on rock: a 20 ms tick at 1.8 kHz
    sfx.noise({ t, dur: 0.02, buf: 'white', type: 'bandpass', f: 1800 + 300 * rnd(), Q: 1.6, g, a: 0.001 });
    sfx.tone({ t, f: 210, f2: 100, dur: 0.06, g: g * 0.9 });
  };
  // rope creak: 600 Hz noise under a tremolo that slides from 60 to 30 Hz
  function creak(t, g = 0.14, dur = 0.5, f = 600) {
    const c = sfx.ctx, n = sfx.noise({ t, dur, buf: 'pink', type: 'bandpass', f, Q: 5, g, a: 0.04 });
    if (!n) return;
    const am = c.createGain(); am.gain.value = 0.5; n.g.disconnect(); n.g.connect(am); am.connect(sfx.sfx);
    const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.setValueAtTime(60, t); lfo.frequency.exponentialRampToValueAtTime(30, t + dur);
    const lg = c.createGain(); lg.gain.value = 0.5; lfo.connect(lg); lg.connect(am.gain);
    lfo.start(t); lfo.stop(t + dur + 0.06);
  }
  // a whoop from the anchor: the far wall answers through the venue's reverb
  function whoop(t, g = 0.1) {
    const c = sfx.ctx, out = c.createGain(); sfx.env(out, t, g, 0.05, 0.55); out.connect(sfx.sfx);
    const send = c.createGain(); send.gain.value = 1.4; out.connect(send); send.connect(G.vin);
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(330, t); o.frequency.exponentialRampToValueAtTime(620, t + 0.3); o.frequency.exponentialRampToValueAtTime(520, t + 0.55);
    [[420, 6, 2.4], [980, 8, 1.2]].forEach(([f, Q, k]) => { const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = Q; const fg = c.createGain(); fg.gain.value = k; o.connect(bp); bp.connect(fg); fg.connect(out); });
    o.start(t); o.stop(t + 0.62);
  }
  function padBend(t, dur, back) {     // the tape stop of a fall, on the pad
    for (const o of [...G.pad.flat(), G.susO]) {
      const d = o.detune, base = o === G.susO ? 0 : d.value;
      d.cancelScheduledValues(t); d.setValueAtTime(base, t); d.linearRampToValueAtTime(base - 200, t + dur); d.setValueAtTime(base, t + back);
    }
  }
  function hush(t, secs) {             // the birds and the cicadas stop, then come back
    const g = G.hush.gain; g.cancelScheduledValues(t); g.setTargetAtTime(0, t, 0.04); g.setTargetAtTime(1, t + secs, 1.2);
    od.birdT = Math.max(od.birdT, t + secs + 1);
  }
  const freeze = (t) => { od.cond.launch(t); cancelPats(t); };
  const chimeInst = () => (od.V.bank.includes('harm') ? 'harm' : od.V.tracks[0].inst);
  function chime(midi, t, gain) {      // a high clear note: harmonics at Val Lumera, the top tines at Punta Sirena
    const inst = chimeInst(), s = BANK[inst];
    while (midi < (inst === 'harm' ? s.lo : 72)) midi += 12;
    while (midi > s.hi) midi -= 12;
    if (!note(inst, midi, t, gain, G.cue, { kind: 'cue', rr: 0 })) sfx.tone({ t, f: mtof(midi), dur: 0.5, g: 0.05 * gain, wave: 'sine' });
  }

  function groundFall(t) {
    if (t - od.fallT < 0.5) return; od.fallT = t; od.actT = t; od.fly = null;
    freeze(t);
    sfx.noise({ t, dur: 0.75, buf: 'pink', type: 'lowpass', f: 2600, f2: 380, Q: 0.6, g: 0.16, a: 0.08 });
    for (const tg of [sfx.tape.gain, G.wet.gain]) {
      const v = tg === G.wet.gain ? memo.get('wet') ?? 0.2 : 1;
      tg.cancelScheduledValues(t); tg.setValueAtTime(v, t); tg.linearRampToValueAtTime(0.0001, t + 0.5); tg.setValueAtTime(0.0001, t + 2.0); tg.linearRampToValueAtTime(v, t + 3.2);
    }
    padBend(t, 0.5, 1.9);
    hush(t, 4);
    od.quietUntil = t + 3.4; od.hanging = false; od.hangAt = 0;
  }
  function anchor(style, t) {
    const V = od.V; if (!V || !V.cadence) return false;
    if (t - od.topT < 1) return true; od.topT = t; od.actT = t;
    const lead = V.tracks[0].inst, hasBass = V.bank.includes('bass');
    freeze(t); od.quietUntil = t + 9; od.resumeAt = t + 5; od.mode = 0; od.hanging = false; od.hangAt = 0; od.clipping = false;
    sfx.duckMusic(t, 0.5);
    tgt('pulse', G.pulse.gain, 1, t, 0.05, true);
    metal('gate', t, 0.45); metal('snap', t + 0.035, 0.52); metal('chain', t + 0.16, 0.45, 1);   // two clicks and the chain
    const t0 = t + 0.3;
    for (const ch of V.cadence) {
      const tc = t0 + ch.at, hold = ch.last ? null : 0.62;
      ch.v.slice(tier() === 'low' ? 2 : tier() === 'mid' ? 1 : 0).forEach((m, i) => cueNote(lead, m, tc + i * 0.014, ch.last ? 0.5 : 0.42, { key: 'cad' + i, dur: hold, rr: 1 }));   // strummed
      if (hasBass) note('bass', ch.b, tc, 0.8, G.cue, { kind: 'cue', key: 'cadb', dur: hold });
      const lo = pathBuf(V.drumLo, 1); if (lo) voice(lo, tc, ch.last ? 0.9 : 0.6, G.cue, { kind: 'cue' });
      for (const [dt, m] of ch.mel) cueNote(lead, m, tc + dt, 0.62, { key: 'cadm', rr: 1 });        // the summit motif
    }
    const last = V.cadence[V.cadence.length - 1], tl = t0 + last.at;
    const tones = [...new Set(last.v.map(pc))];
    setPad([0, 1, 2].map((i) => { let m = 48 + tones[i % tones.length]; while (m < 55) m += 12; while (m > 67) m -= 12; return m; }), od.sus || [67, 66], tl);
    tgt('sus', G.susG.gain, 0, t, 0.1, true);
    if (style === 'onsight' && V.sparkle) V.sparkle.forEach((m, i) => chime(m, tl + 0.55 + i * 0.12, 0.5));   // harmonics up the tonic chord
    whoop(tl + 0.75, style === 'worked' ? 0.07 : 0.1);
    sfx.allez(tl + 1.7);                                       // from below
    return true;
  }

  // ================================================================================== run()
  function intensity(now) {
    if (od.id === 'hub') return 1;
    if (sfx.level === 0 || sfx.level === 3 || now < od.quietUntil) return 0;
    const x = od.exp, e = sfx.ext;
    if (x) return x.crux ? 3 : (x.height01 || 0) >= 1 / 3 || (e && (e.combo || 0) >= FLOW) ? 2 : 1;
    if (e) return e.crux ? 3 : (e.progress || 0) >= 1 / 3 || (e.combo || 0) >= FLOW ? 2 : 1;
    return sfx.catches >= 6 ? 3 : sfx.catches >= 2 || sfx.level >= 2 ? 2 : 1;
  }
  function run(ahead, now) {
    const V = od.V; if (!V) return false;
    od.now = now;
    const c = od.cond, x = od.exp, mix = V.mix, h = x && od.id !== 'hub' ? clamp(x.height01 || 0, 0, 1) : 0, low = tier() === 'low';
    if (od.hangAt && now >= od.hangAt) { od.hangAt = 0; od.hanging = true; }
    const I = intensity(now), mode = od.hanging ? 2 : I === 0 ? 0 : 1;
    c.setState({ intensity: I, height: h, pump: sfx.pumpLevel, rest: !!sfx.restNode, cruise: !!(x && x.cruising), hang: od.hanging, tier: tier(), layers: od.layers });
    if (x && x.sec != null && x.sec !== od.secSeen && c.secPart && c.secPart[x.sec]) { od.secSeen = x.sec; if (x.cruising) c.setState({ part: c.secPart[x.sec] }); }
    if (mode !== od.mode) {
      // idle bars are long (7-11 s): a change of mode starts writing afresh instead of waiting for the bar to end
      if (od.mode != null && !(c.frozen && mode === 1)) { cancelPats(now); c.start(now + 0.06); od.resumeAt = 0; }
      if (mode === 1 && !sfx.flying) tgt('pulse', G.pulse.gain, 1, now, 0.1, true);        // whatever cut the pulse (a fall, a hang) is over
      od.mode = mode;
    }
    if (c.frozen && od.resumeAt && now >= od.resumeAt) { c.resume(now + 0.03); od.resumeAt = 0; }   // a countdown that ended without a catch
    for (const e of c.next(ahead)) play(e);

    // mix follows the climb
    tgt('mus', G.mus.gain, mix.music * LV[od.id][I] * (od.hanging ? 0.5 : 1), now, 0.25);
    tgt('wet', G.wet.gain, mix.wet * (1 + h), now, 0.5);                                  // +6 dB of air at the top
    tgt('pad', G.padG.gain, mix.pad * PAD_I[I], now, 0.5);
    tgt('padLP', G.padLP.frequency, 600 * Math.pow(4, h), now, 0.6);                      // 600 -> 2400 Hz with the height
    const ro = x && !od.hanging && I > 0 ? clamp(((x.runout || 0) - 1.5) / 2, 0, 1) : 0;   // run-out: the fourth fades in from 1.5 m above the bolt
    if (now > (od.resolveT || 0)) tgt('sus', G.susG.gain, 0.5 * ro, now, 0.5);

    // ambience
    const A = V.amb, ambK = od.hanging ? 1.41 : 1;
    tgt('amb', G.amb.gain, ambK, now, 0.4);
    if (now >= od.gustT) {             // gusts every 2-6 s; the wind grows 9 dB with the height and whistles above 70%
      const gust = 0.55 + 0.9 * rnd();
      G.windG.gain.setTargetAtTime(A.wind * (1 + 1.8 * h) * gust, now, 0.9);
      G.windA.frequency.setTargetAtTime(300 + 250 * rnd(), now, 1.2); G.windB.frequency.setTargetAtTime(600 + 300 * rnd(), now, 1.2);
      G.whG.gain.setTargetAtTime(h > 0.7 ? A.wind * 2.2 * ((h - 0.7) / 0.3) * gust : 0, now, 0.8);
      od.gustT = now + 2 + 4 * rnd();
    }
    const cicOn = A.cicada > 0 && !low;
    if (cicOn && !G.cic) { const b = od.buf.get('cicada/loop/0'); if (b) G.cic = [G.loop(b, G.cicG, 1), G.loop(b, G.cicG, 0.93)]; }
    tgt('cic', G.cicG.gain, cicOn ? A.cicada * (1 - 0.8 * h) : 0, now, 0.8);              // cicadas at the base
    if (A.birds && !low) {
      tgt('birdLP', G.birdLP.frequency, 8000 - 4500 * h, now, 1);
      if (od.birdT < now - 30) od.birdT = now + 1 + 3 * rnd();
      if (now >= od.birdT) {           // Poisson, panned, mostly reverb
        const n = BANK[A.birds].calls.length, i = Math.floor(rnd() * n), b = od.buf.get(`${A.birds}/${BANK[A.birds].calls[i][0]}${i}/0`);
        if (b) voice(b, now + 0.05, (0.28 + 0.32 * rnd()) * (1 - 0.6 * h), G.birdPan[Math.floor(rnd() * 3)], { kind: 'fx', rate: 0.97 + 0.06 * rnd() });
        od.birdT = now + clamp(-Math.log(1 - rnd() * 0.999) * A.birdEvery, 1.2, 3 * A.birdEvery);
      }
    }
    if (A.sea > 0) {
      if (!G.sea) {                    // two decorrelated loops under a slow swell
        G.sea = [[sfx.brown, -0.45, 1.6], [sfx.pink, 0.45, 0.7]].map(([buf, p, k]) => { const g = G.gain(0.3 * k, G.panTo(p, G.seaG)); const lp = G.filt('lowpass', 400, 0.5, g); G.loop(buf, lp); return { g, lp, k }; });
      }
      const top = Math.pow(10, -9 * h / 20);                                              // darker and 9 dB quieter at the top
      tgt('sea', G.seaG.gain, A.sea * top, now, 0.8);
      if (now >= od.swellT) {          // a break every 6-9 s: the low-pass opens 400 -> 2500 Hz, then the water draws back
        G.sea.forEach((s, i) => {
          const t = now + 0.05 + i * (0.5 + rnd()), open = 2500 - 1300 * h;
          s.lp.frequency.setTargetAtTime(open, t, 0.5); s.lp.frequency.setTargetAtTime(400, t + 1.6, 1.3);
          s.g.gain.setTargetAtTime(s.k, t, 0.5); s.g.gain.setTargetAtTime(0.3 * s.k, t + 1.6, 1.5);
        });
        od.swellT = now + 6 + 3 * rnd();
      }
    } else if (G.sea) tgt('sea', G.seaG.gain, 0, now, 0.4);

    // pumped: the heartbeat (on the venue's tonic) is the drum; breathing as in the gym
    const p = sfx.pumpLevel;
    if (p > 0.05) {
      if (od.hbNext < now) od.hbNext = now + 0.05;
      while (od.hbNext < ahead) {
        const t = od.hbNext, f = V.heart;
        sfx.tone({ t, f, f2: f * 0.75, dur: 0.16, g: 0.45 * p, glide: 0.12 });
        sfx.tone({ t, f: 2 * f, f2: 1.5 * f, dur: 0.11, g: 0.2 * p, glide: 0.09 });
        sfx.noise({ t, dur: 0.09, buf: 'brown', type: 'bandpass', f: 190, Q: 1.2, g: 0.22 * p, a: 0.006 });
        sfx.tone({ t: t + 0.2, f: 2 * f, f2: 1.5 * f, dur: 0.1, g: 0.14 * p, glide: 0.08 });
        od.hbNext += 60 / (68 + 80 * p);
      }
      if (od.breathNext < now) {
        sfx.noise({ t: now + 0.05, dur: 0.42, buf: 'pink', type: 'bandpass', f: 750, f2: 520, Q: 1.2, g: 0.07 * p, a: 0.12 });
        od.breathNext = now + 1.4 - 0.6 * p;
      }
    }
    // resting: a shaker at exactly the rate that pays the most (tap with it)
    if (sfx.restNode && od.id !== 'hub') {
      if (od.shakeT < now) od.shakeT = now + 0.02;
      const b = hitBuf('shaker', 'shaker', 0);
      while (od.shakeT < ahead) { if (b) voice(b, od.shakeT, 0.4, G.bus.shaker, { kind: 'pat' }); od.shakeT += SHAKE; }
    }
    // hanging on the rope: the harness creaks now and then
    if (od.hanging && now >= od.creakT) { creak(now + 0.05, 0.05, 0.3, 450); od.creakT = now + 3 + 4 * rnd(); }
    return true;
  }

  // ================================================================================== venue switch
  function apply() {
    const c = sfx.ctx, P = od.pend; if (!c || !P) return;
    od.pend = null;
    const { id, seed } = P, V = VENUES[id] || null;
    if (P.layers) od.layers = { ...P.layers };
    if (id === od.id) {
      if (V) { need(instsOf(id)); if (seed != null && seed !== od.seed) { od.seed = seed; newConductor(T()); } }
      return;
    }
    const t = T(), first = sfx.offline || P.instant, tau = first ? 0.004 : FADE / 3, tIn = first ? t : t + FADE * 0.6;
    const from = od.id;
    od.id = id; od.V = V; od.seed = seed != null ? seed : (Math.random() * 4294967296) >>> 0;
    if (V) ensureGraph();
    // out
    if (from === 'gym') {
      sfx.music.gain.setTargetAtTime(0, t, tau); sfx.mwet.gain.setTargetAtTime(0, t, tau);
      sfx.verbRet.gain.setTargetAtTime(0, t, tau); sfx.roomG.gain.setTargetAtTime(0, t, tau);
    } else {
      tgt('mus', G.mus.gain, 0, t, tau, true); killVoices(t, tau);
      const v = G.verbs[from]; if (v) v.in.gain.setTargetAtTime(0, t, tau);
    }
    // in
    if (!V) {
      sfx.riserBus = null; od.cond = null; od.mode = null; od.exp = null; od.hanging = false; od.hangAt = 0; od.clipping = false;
      tgt('amb', G.amb.gain, 0, t, tau, true);
      plugGym(true);
      sfx.music.gain.setTargetAtTime(GYM.music, tIn, tau); sfx.mwet.gain.setTargetAtTime(GYM.mwet, tIn, tau);
      sfx.verbRet.gain.setTargetAtTime(GYM.verbRet, tIn, tau); sfx.roomG.gain.setTargetAtTime(GYM.room, tIn, tau);
      sfx.nextT = tIn; sfx.I = -1;
      if (first) plug(false); else setTimeout(() => { if (od.id === 'gym') plug(false); }, (FADE * 2 + 0.2) * 1000);
      return;
    }
    plug(true);
    need(instsOf(id));
    const m = V.mix;
    for (const k in G.bus) {
      const [g, p] = m[k] || [0.5, 0];
      G.bus[k].gain.setTargetAtTime(g * G.kBus, tIn, 0.01); if (G.pan[k]) G.pan[k].pan.setTargetAtTime(p, tIn, 0.01);
    }
    G.cue.gain.setTargetAtTime(m.cue, tIn, 0.01);
    verbOf(id).in.gain.setTargetAtTime(1, tIn, tau);
    memo.clear();
    sfx.riserBus = G.riser;
    od.exp = null; od.hanging = false; od.hangAt = 0; od.clipping = false; od.quietUntil = 0; od.mode = null; od.secSeen = -1;
    od.gustT = 0; od.swellT = 0; od.birdT = tIn + 1.5;
    newConductor(tIn);
    if (from === 'gym') { if (first) plugGym(false); else setTimeout(() => { if (od.id !== 'gym') plugGym(false); }, (FADE * 2 + 0.2) * 1000); }
  }
  function newConductor(t) {
    const c = od.cond = new Conductor(od.V, od.seed);
    c.setState({ layers: od.layers, tier: tier() });
    od.k = 0; od.fly = null; od.lastNote = 0; od.call = null; od.resumeAt = 0;
    if (od.route && od.route.crag === od.id) setMelody(od.route); else { od.mel = null; od.melNotes = null; }
    c.start(t);
  }
  function setMelody(route) {
    od.mel = od.cond.melody(route); od.melNotes = od.mel.filter(Boolean).map((m) => m.midi);
    od.k = 0; od.fly = null; od.placed = 0; od.secSeen = -1;
  }

  // ================================================================================== hooks (src/audio.js)
  Object.assign(od, {
    init() { if (od.pend) apply(); },
    run,
    // the launch of a timed move. Its note is fixed here, where the move index cannot be misread: cruised
    // moves (no launch, no note) are skipped, and the catch plays what the countdown announced.
    flight(T_, t) {
      if (!od.V) return;
      od.actT = t; od.resumeAt = 0; freeze(t); tgt('pulse', G.pulse.gain, 0.316, t, 0.013, true);
      if (od.mel) while (od.k < od.mel.length && od.mel[od.k] === null) od.k++;
      od.fly = { k: od.k, m: od.cond.target(od.k) };
    },
    unflight(t) { if (!od.V) return; tgt('pulse', G.pulse.gain, 1, t + 0.03, 0.1, true); if (od.cond.frozen && !od.resumeAt) od.resumeAt = t + 0.6; },
    // tic, tic, TAC: the same clicks as the gym (the latency the player has learned transfers), the call in the venue's key
    tick(accent, t) {
      const V = od.V; if (!V) return false;
      const c = od.cond, lead = V.tracks[0].inst;
      od.actT = t;
      if (!sfx.flying && !c.frozen) freeze(Math.max(od.now, t - 0.05));       // feet, match and clip countdowns: the music yields too
      if (!sfx.flying) od.resumeAt = t + (accent ? 0.35 : 0.9);
      if (!od.call || t - od.callT > 2.5 || (!accent && sfx.tickN === 0)) {
        const m = od.fly ? od.fly.m : null;
        const ch = m && m.part ? V.chords[V.parts[m.part][m.bar][0]] : c.chordAt(t);
        let target = m ? m.midi : od.lastNote || V.melStart;
        if (od.clipping) { target = 60 + (ch.r + 7) % 12; while (target < V.melLo + 3) target += 12; }   // the clip lands on the fifth
        od.call = { n: c.call(ch, target), ch };
      }
      od.callT = t;
      if (!accent) {
        cueNote(lead, od.call.n[sfx.tickN++ === 0 ? 0 : 1], t + LAG, 0.36, { key: 'call', dur: 0.14, rr: 0 });
        sfx.noise({ t, dur: 0.02, buf: 'white', type: 'bandpass', f: 2400, Q: 2.2, g: 0.16 });
        return true;
      }
      sfx.tickN = 0;
      if (sfx.whooshNode) {            // the riser: hard cut on the deadpoint
        const g = sfx.whooshNode.cut.gain; g.cancelScheduledValues(t); g.setValueAtTime(1, t); g.setTargetAtTime(0, t, 0.006); sfx.whooshNode = null;
      }
      const soft = od.clipping ? 0.6 : 1, lo = pathBuf(V.drumLo, 0);
      if (lo) voice(lo, t + LAG, 0.7 * soft, sfx.hits, { kind: 'cue' }); else sfx.taiko(t, 'low', 0.9 * soft, sfx.hits, true);
      const v = od.call.ch.v;          // the chord, strummed tight (4 ms) under the target
      (tier() === 'low' ? [v[0], v[2]] : [v[0], v[1], v[2]]).forEach((m, i) => cueNote(lead, m, t + LAG + i * 0.004, 0.36 * soft, { key: 'tac' + i, dur: 0.22, rr: 1 }));
      cueNote(lead, od.call.n[2], t + LAG + 0.012, 0.72 * soft, { key: 'call', dur: 0.3, rr: 1 });
      sfx.noise({ t, dur: 0.03, buf: 'white', type: 'bandpass', f: 3400, Q: 2.2, g: 0.16 });
      sfx.duckMusic(t);
      od.call = null;
      return true;
    },
    // the catch plays the next note of the route's tune and restarts the bar on that note's chord
    catchHold(t, q, combo, holdType) {
      const V = od.V; if (!V) return false;
      const c = od.cond, lead = V.tracks[0].inst, m = od.fly ? od.fly.m : c.target(od.k), auto = !m;
      od.k = (od.fly ? od.fly.k : od.k) + 1; od.fly = null;
      od.actT = t; od.resumeAt = 0;
      const k = (q === 'perfect' ? 1 : q === 'good' ? 0.85 : 0.78) * (auto ? 0.55 : 1), bright = holdType === 'jug' ? 0.85 : holdType === 'sloper' ? 0.7 : 1.15;
      // hands on rock: a dry slap and a 120 Hz thud (not the gym's 430 Hz plastic), chalk dust, the draws on the harness
      sfx.noise({ t, dur: 0.05, buf: 'white', type: 'bandpass', f: (1700 + rnd() * 400) * bright, Q: 0.9, g: 0.36 * k, a: 0.001 });
      sfx.tone({ t, f: 124, f2: 84, dur: 0.09, g: 0.3 * k });
      sfx.noise({ t: t + 0.015, dur: 0.25, buf: 'pink', type: 'highpass', f: 2600, Q: 0.5, g: 0.06 * k, a: 0.03 });
      rattle(t + 0.03, auto ? 0.6 : 1);
      if (auto) return true;           // a cruised move: the music runs on
      if (q === 'ok') {                // sloppy: the note is choked, she grunts
        cueNote(lead, m.midi, t, 0.55, { key: 'call', dur: 0.08, damp: 0.02 });
        sfx.tone({ t, f: 150, f2: 60, dur: 0.17, g: 0.45, glide: 0.1 });
        sfx.grunt(t + 0.03, 0.9, 0.13, 0.22);
      } else {
        cueNote(lead, m.midi, t, q === 'perfect' ? 0.7 : 0.6, { key: 'call', rr: 1 });
        const lo = pathBuf(V.drumLo, 2);
        if (lo) voice(lo, t, q === 'perfect' ? 0.55 : 0.45, sfx.hits, { kind: 'cue' }); else sfx.taiko(t, 'low', 0.7, sfx.hits, true);
        sfx.duckMusic(t);
      }
      if (q === 'perfect') {           // the diatonic third above, on harmonics; in flow, the octave too
        const ch = m.part ? V.chords[V.parts[m.part][m.bar][0]] : c.chordAt(t), sc = chordScale(V, ch);
        let third = m.midi; for (let i = 0; i < 2; i++) { third++; while (!sc.includes(pc(third))) third++; }
        chime(third + 12, t + 0.01, 0.45);
        if (combo >= FLOW && tier() === 'high') chime(m.midi + 12, t + 0.05, 0.38);   // the doubling is the first thing a phone drops
      }
      c.downbeat(t, m.part ? { part: m.part, bar: m.bar } : undefined);
      cancelPats(t);
      od.lastNote = m.midi;
      return true;
    },
    miss(t) {                          // the string slips: the chord's root, bent down a semitone and damped
      const V = od.V; if (!V) return false;
      od.fly = null;
      const ch = od.cond.chordAt(t), r = noteBuf(V.tracks[0].inst, ch.v[0], 0);
      if (r) { const rate = Math.pow(2, (ch.v[0] - r.note) / 12); voice(r.buf, t, 0.7, G.cue, { kind: 'cue', key: 'call', from: rate, rate: rate * 0.944, glide: 0.3, dur: 0.4 }); }
      return true;
    },
    fall(t) { if (!od.V) return false; groundFall(t); return true; },
    land(t, hard) {                    // dirt and gravel, not a crash pad
      if (!od.V) return false;
      sfx.tone({ t, f: 74, f2: 38, dur: 0.3, g: 0.7 * hard, glide: 0.22 });
      sfx.tone({ t, f: 160, f2: 85, dur: 0.14, g: 0.4 * hard, glide: 0.1 });
      sfx.noise({ t, dur: 0.22, buf: 'brown', type: 'lowpass', f: 520, g: 0.5 * hard, a: 0.003 });
      for (let i = 0; i < 5; i++) sfx.noise({ t: t + 0.03 + 0.05 * i + 0.03 * rnd(), dur: 0.03 + 0.03 * rnd(), buf: 'white', type: 'bandpass', f: 2200 + 2600 * rnd(), Q: 1.4, g: 0.07 * hard * (1 - i / 6) });
      sfx.duckMusic(t, 0.5);
      return true;
    },
    feet(t, q) {
      const V = od.V; if (!V) return false;
      shoe(t, q ? 0.14 : 0.1);
      if (q === 'perfect') { const hi = pathBuf(V.drumHi, 0); if (hi) voice(hi, t, 0.6, sfx.hits, { kind: 'cue' }); }
      if (od.cond.frozen && !sfx.flying) { od.cond.resume(t); od.resumeAt = 0; }
      return true;
    },
    footstep(t) { if (!od.V) return false; shoe(t, 0.05 + 0.03 * rnd()); return true; },
    lift(t) { if (!od.V) return null; const p = od.cond.chordAt(t).pad; return [p[0] + 12, p[1] + 12, p[2] + 12]; },   // "Allez!": the chord of the moment, rising
    countNote(n) { const V = od.V; if (!V) return null; let m = 72 + V.tonic; if (m < 84) m += 12; return below(m, n, V.scale); },
    blip(t, i) {                       // the intro sweep previews the tune she is about to climb
      const V = od.V; if (!V) return false;
      const notes = od.melNotes && od.melNotes.length ? od.melNotes : V.theme.flat().map((e) => e[1]);
      if (i < notes.length) cueNote(V.tracks[0].inst, notes[i], t, 0.1, { key: 'blip', dur: 0.2, rr: 0 });
      return true;
    },
    fifth() { if (!od.V) return null; let m = 72 + (od.cond.chordAt(od.now).r + 7) % 12; if (m < 76) m += 12; return m; },
    top(t, flash) { return od.V ? anchor(flash ? 'onsight' : 'redpoint', t) : false; },
    over(t) {                          // the visit is over: the home chord, falling
      const V = od.V; if (!V) return false;
      const v = od.cond.home.v, lead = V.tracks[0].inst;
      [v[4], v[3], v[2], v[0]].forEach((m, i) => cueNote(lead, m, t + i * 0.42, 0.4 - 0.04 * i, { key: 'over' + i, rr: 0 }));
      return true;
    },
  });

  // ================================================================================== public API (TECH 2.11)
  const on = () => !!(sfx.ctx && od.V);
  // id: 'gym' | 'lumera' | 'sirena' | 'hub'. Cross-fades music, ambience and reverb (0.6 s) and starts building
  // the venue's bank. Before init() it is remembered and applied by init(). opts: { layers: { lumera, sirena }
  // (hub: the crags topped at), instant: true (no fade) }.
  sfx.setVenue = (id, seed, opts = {}) => {
    if (id !== 'gym' && !VENUES[id]) id = 'gym';
    od.pend = { id, seed: seed == null ? null : seed >>> 0, layers: opts.layers || null, instant: !!opts.instant };
    apply();
  };
  // hub: which crags have been topped at (their instruments join the theme)
  sfx.setLayers = (layers) => { od.layers = { ...layers }; if (on()) need(instsOf(od.id)); };
  // the tune of this route (one note per timed move) and the form its sections own; resets the move counter
  sfx.setRouteMelody = (route) => { od.route = route || null; if (od.cond && route && route.crag === od.id) setMelody(route); else if (!route) { od.mel = null; od.melNotes = null; } };
  // every HUD tick on a route. Optional: move (index of the next move to catch: keeps the tune in step after a
  // fall), draws (quickdraws left on the harness)
  sfx.setExposure = (x) => { od.exp = x || null; if (x && x.move != null && !od.fly) od.k = x.move; return on() || undefined; };
  sfx.clipStart = (T_) => {            // she pulls up rope: two zips across the clip time
    if (!on()) return; const t = T(); od.actT = t; od.clipping = true; od.call = null;
    zip(t + 0.02); zip(t + Math.max(0.2, (T_ || 0.7) * 0.5), 0.4);
  };
  sfx.clip = (q) => {                  // gate click and snap 35 ms apart; the run-out chord resolves; perfect chimes
    if (!on()) return; const t = T(), c = od.cond; od.actT = t; od.clipping = false; od.placed++;
    metal('gate', t, q === 'perfect' ? 0.5 : 0.42); metal('snap', t + 0.035, q === 'perfect' ? 0.58 : 0.48);
    if (od.sus) G.susO.frequency.setTargetAtTime(mtof(od.sus[1]), t, 0.04);
    od.resolveT = t + 1.2; tgt('sus', G.susG.gain, 0, t + 0.5, 0.3, true);
    if (q === 'perfect') { let m = 72 + (c.chordAt(t).r + 7) % 12; chime(m + 12, t + 0.03, 0.45); }
    if (c.frozen && !sfx.flying) { c.resume(t + 0.035); od.resumeAt = 0; }
  };
  sfx.clipMiss = () => {               // fumbled: the gate bounces off the rope
    if (!on()) return; const t = T(); od.actT = t; od.clipping = false;
    metal('gate', t, 0.4, metalRate() * 0.75);
    sfx.noise({ t: t + 0.02, dur: 0.12, buf: 'pink', type: 'bandpass', f: 900, f2: 500, Q: 1.2, g: 0.12, a: 0.01 });
    if (od.cond.frozen && !sfx.flying) od.resumeAt = t + 0.3;
  };
  sfx.ropeZip = () => { if (on()) zip(T()); };
  // the rope fall begins (event ropeFall): pulse cut, the pad bends down, one harmonic rings, air for T seconds
  sfx.whip = ({ dist = 3, T: T_ = 0.8 } = {}) => {
    if (!on()) return; const t = T(), dur = clamp(T_, 0.25, 4); od.actT = t;
    sfx.stopWhoosh(t); freeze(t); od.clipping = false; od.resumeAt = 0; od.fly = null;
    tgt('pulse', G.pulse.gain, 0.0001, t, 0.03, true);
    padBend(t, dur, dur + 1.4);
    tgt('sus', G.susG.gain, 0, t, 0.05, true);
    chime(72 + (od.cond.chordAt(t).r + 7) % 12 + 12, t, 0.5);
    bed({ t, dur: dur + 0.12, buf: 'pink', type: 'bandpass', f: 500, f2: 1900, Q: 0.9, g: 0.03, g2: clamp(0.06 + 0.02 * dist, 0.06, 0.22), a: 0.05, rel: 0.1 });
    if (dist >= 3) sfx.grunt(t + 0.04, 1.25, 0.1, 0.2);
    hush(t, dist >= 6 ? dur + 4 : dur + 1.5);                  // a whipper: the cicadas stop for four seconds
    od.hangAt = t + dur + 0.25;
  };
  // the rope comes tight (RopeClimber.onCatch): soft thud, creak, the draws, her breath. Implies hang(true).
  sfx.ropeCatch = (dist = 3) => {
    if (!on()) return; const t = T(), k = clamp(dist / 6, 0.35, 1.2); od.actT = t;
    sfx.tone({ t, f: 55, f2: 45, dur: 0.5, g: 0.5 * k, a: 0.06, glide: 0.4 });
    sfx.tone({ t, f: 112, f2: 88, dur: 0.3, g: 0.3 * k, a: 0.04, glide: 0.25 });           // what a phone plays of that thud
    sfx.noise({ t, dur: 0.22, buf: 'brown', type: 'lowpass', f: 380, g: 0.35 * k, a: 0.03 });
    creak(t + 0.06, 0.16 * k);
    rattle(t + 0.05, 1.6); rattle(t + 0.19, 1);
    sfx.grunt(t + 0.1, 0.9, 0.12 * k, 0.24);
    sfx.duckMusic(t, 0.6);
    sfx.hang(true);
  };
  // hanging on the rope (after a fall, or a take): sparse harmonics, music -6 dB, the place +3 dB
  sfx.hang = (b) => {
    if (!on()) return; od.hangAt = 0;
    if (!!b === od.hanging) return;
    od.hanging = !!b; od.creakT = od.now + 2 + 2 * rnd();
    if (!b) tgt('pulse', G.pulse.gain, 1, T(), 0.1, true);
  };
  // she pulls back on (event backOn). move = index of the next move to catch, when known.
  sfx.backOn = (move) => {
    if (!on()) return; const t = T(); od.actT = t;
    sfx.hang(false); od.hanging = false; od.quietUntil = 0;
    od.fly = null; if (move != null) od.k = move;
    tgt('pulse', G.pulse.gain, 1, t, 0.1, true);
    sfx.noise({ t, dur: 0.05, buf: 'white', type: 'bandpass', f: 1900, Q: 0.9, g: 0.2, a: 0.001 }); shoe(t + 0.12, 0.09); rattle(t + 0.05);
  };
  // the anchor (event top). style: 'onsight' | 'redpoint' | 'worked'. Sound.top(flash) does the same when the
  // board handles the event; a second call within a second is ignored.
  sfx.anchor = (style) => (on() && anchor(style, T())) || undefined;
  // lowering (after the anchor or from a hang): the route's tune backwards, the rope through the anchor, feet on the wall
  sfx.lower = (secs = 6) => {
    if (!on()) return; const t = T(), V = od.V, lead = V.tracks[0].inst; secs = clamp(secs, 1, 30);
    od.hanging = false; od.hangAt = 0; od.quietUntil = Math.max(od.quietUntil, t + secs + 1);
    freeze(t); od.mode = 0; od.resumeAt = t + secs + 0.5;        // the coda has the floor: no idle phrase over it
    const src = od.melNotes && od.melNotes.length ? od.melNotes : V.theme.flat().map((e) => e[1]);
    const lead0 = t - od.topT < 4 ? 1.5 : 0.3;                    // straight after the anchor: let the cadence land first
    const n = Math.min(src.length, Math.max(3, Math.floor((secs - lead0) / 0.5))), gap = ((secs - lead0) * 0.9) / n;
    for (let i = 0; i < n; i++) {      // the coda: from the top of the tune back down, each note a little further away
      const m = src[src.length - 1 - Math.floor(i * (src.length - 1) / Math.max(1, n - 1))];
      if (!note(lead, m, t + lead0 + i * gap, 0.6 - 0.35 * (i / n), G.theme, { kind: 'theme', key: lead + 'mel', rr: 0 })) sfx.tone({ t: t + lead0 + i * gap, f: mtof(m), dur: 0.3, g: 0.03, wave: 'triangle' });
    }
    bed({ t, dur: secs, buf: 'pink', type: 'bandpass', f: 1800, f2: 900, sweep: secs, Q: 1.3, g: 0.045, a: 0.3, rel: 0.4 });
    for (let x = 0.5 + 0.3 * rnd(); x < secs - 0.3; x += 0.6 + 0.5 * rnd()) shoe(t + x, 0.05);
  };
  // the rack: each pick plays its foley and one tone of D add9, so a full rack sounds the whole chord.
  // itemId: a GEAR_SLOTS id, 'draw' / 'draws', null / 'none' (extra slot emptied), 'recommended' (the whole chord)
  sfx.gear = (itemId) => {
    if (!sfx.ctx) return; const t = T();
    need(['gtr', 'metal']);
    const id = itemId == null ? 'none' : itemId === 'draw' ? 'draws' : itemId, slot = GEAR_SLOT[id];
    const tone = (m, tt, g) => { const r = noteBuf('gtr', m, 1); if (r) voice(r.buf, tt, g, G && G.on ? G.cue : sfx.sfx, { kind: 'cue', rate: Math.pow(2, (m - r.note) / 12) }); else sfx.tone({ t: tt, f: mtof(m), dur: 0.3, g: 0.07 * g, wave: 'triangle' }); };
    if (id === 'recommended') { Object.values(GEAR_TONES).sort((a, b) => a - b).forEach((m, i) => tone(m, t + i * 0.03, 0.36)); metal('draw', t, 0.3, 1); return; }
    if (slot === 'shoes') { sfx.noise({ t, dur: 0.16, buf: 'white', type: 'highpass', f: 3200, f2: 5200, Q: 0.7, g: 0.1, a: 0.01 }); sfx.tone({ t: t + 0.15, f: 180, f2: 90, dur: 0.06, g: 0.12 }); }   // velcro, heel down
    else if (slot === 'rope') { sfx.noise({ t, dur: 0.1, buf: 'brown', type: 'lowpass', f: 600, g: 0.4, a: 0.004 }); sfx.noise({ t: t + 0.09, dur: 0.14, buf: 'pink', type: 'bandpass', f: 1300, f2: 2200, Q: 2, g: 0.08, a: 0.03 }); }   // a coil flaked on the ground
    else if (slot === 'draws') metal('draw', t, 0.5, 0.95 + 0.15 * rnd());
    else if (slot === 'chalk') { sfx.noise({ t, dur: 0.08, buf: 'pink', type: 'bandpass', f: 900, Q: 0.9, g: 0.16 }); sfx.noise({ t: t + 0.1, dur: 0.3, buf: 'white', type: 'bandpass', f: 2600, f2: 1200, Q: 0.7, g: 0.06, a: 0.02 }); }
    else sfx.noise({ t, dur: 0.09, buf: 'pink', type: 'bandpass', f: 1000, Q: 0.8, g: 0.12, a: 0.008 });
    tone(GEAR_TONES[slot || 'extra'], t + 0.04, 0.5);
  };
  // the ground fall (event fall { ground: true }). Sound.fallWhoosh() does the same when the board handles the event.
  sfx.groundFall = () => { if (on()) { const t = T(); sfx.stopWhoosh(t); sfx.catches = 0; groundFall(t); } };
  // quality tier from the perf guard: voice budget, bank round-robins (for buffers not built yet), second
  // instrument, birds and cicadas, reverb length (from the next venue change)
  sfx.setTier = (tr) => { if (tr === 'high' || tr === 'mid' || tr === 'low') sfx.tier = tr; };

  // Every cue answers true when this engine played it and undefined when it did not (no audio yet, or the
  // venue is the gym), so a caller can fall back on a board sound with `=== undefined`.
  for (const k of ['clipStart', 'clip', 'clipMiss', 'ropeZip', 'whip', 'ropeCatch', 'hang', 'backOn', 'lower', 'groundFall']) {
    const f = sfx[k]; sfx[k] = (...a) => { if (!on()) return undefined; f(...a); return true; };
  }
  { const f = sfx.gear; sfx.gear = (id) => { if (!sfx.ctx) return undefined; f(id); return true; }; }

  // ---- the bank, for the caller that wants to know (not in TECH 2.11) ----
  // true when every buffer of the venue (default: the current one) is built
  sfx.bankReady = (id) => ready(id);
  sfx.bankProgress = () => ({ done: od.done, total: od.total, ready: ready() });
  // start building a venue's bank without switching to it; resolves true when it is ready. opts.sync renders
  // everything before returning (tests; it blocks for a few hundred ms).
  sfx.prepareVenue = (id, opts = {}) => {
    if (id === 'gym' || !VENUES[id]) return Promise.resolve(true);
    if (!sfx.ctx) return Promise.resolve(false);
    need(instsOf(id));
    if (opts.sync || sfx.offline) { while (od.jobs.length) renderOne(); }
    if (ready(id)) return Promise.resolve(true);
    return new Promise((ok) => od.waiters.push({ id, ok }));
  };

  if (sfx.ctx) od.init();
  return sfx;
}
