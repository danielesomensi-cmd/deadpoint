// Renders the procedural score and every sound offline (OfflineAudioContext) in Chromium and prints
// peak/RMS in dBFS, then checks loudness bands. Loads src/audio.js directly (no build needed).
// Deterministic: Sound takes a seed. Exits 1 on NaN, clipping or a level outside its band.
//   gym     the board's score and foley, exactly as before Open Air (and bit-identical with the venue
//           engine installed but idle)
//   venues  Val Lumera, Punta Sirena and the hub (src/audio-outdoor.js): music per intensity and tier,
//           ambience alone, every cue, tic-tic-TAC onsets against the gym's, a cue before the bank is
//           built, the way back to the gym, and a 240 s route (loudness, spectrum, voice and node budgets)
// ONLY=gym|music|cues|route node test/audio_check.mjs   runs one part
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
import { Sound } from '/src/audio.js'; import { installOutdoor } from '/src/audio-outdoor.js';
import * as dsp from '/src/audio/dsp.js'; import { generateRoute } from '/src/route.js';
Object.assign(window, { Sound, installOutdoor, dsp, generateRoute }); window.ready = true;</script>`;
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/') { r.writeHead(200, { 'content-type': 'text/html' }); r.end(PAGE); return; }
  const f = path.join(ROOT, u);
  if (!f.startsWith(path.join(ROOT, 'src')) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': 'text/javascript' }); fs.createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));

const JS = async (ONLY) => {
  const part = (k) => !ONLY || ONLY === k;
  const SR = 44100;
  const db = (x) => (x > 0 ? 20 * Math.log10(x) : -999);
  function stats(buf, t0, t1) {
    let peak = 0, sum = 0, n = 0, bad = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = Math.floor(t0 * SR); i < Math.min(d.length, Math.floor(t1 * SR)); i++) {
        const v = d[i]; if (!Number.isFinite(v)) { bad++; continue; }
        const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; n++;
      }
    }
    return { peak: db(peak), rms: db(Math.sqrt(sum / Math.max(1, n))), bad };
  }
  const make = (secs, tier = 'high') => {
    const ctx = new OfflineAudioContext(2, SR * secs, SR);
    const S = new window.Sound({ seed: 7, tier }); S.init(ctx);
    return { ctx, S };
  };
  // drive the look-ahead scheduler offline, calling `events` at their times
  const play = (S, secs, events = []) => {
    const ev = events.slice().sort((a, b) => a[0] - b[0]);
    for (let now = 0; now < secs; now += 0.025) {
      while (ev.length && ev[0][0] <= now + 0.14) { const [t, fn] = ev.shift(); S.now = () => t; fn(t, now); }
      S.run(now + 0.14, now);
    }
  };
  const out = {}, info = [], fails = [];
  if (part('gym')) {
  // ---- foley, music muted ----
  {
    const { ctx, S } = make(26);
    S.music.gain.value = 0; S.mwet.gain.value = 0;
    S.setLevel(1, true);
    // flight 0.3 -> deadpoint 1.1: tic 0.57, tic 0.83, TAC 1.1 (tick() schedules relative to currentTime = 0)
    const plan = [
      ['launch', 0.3, () => S.launch(true, 0.8)],
      ['tic', 0.56, () => { S.tick(false, 0.567); S.tick(false, 0.833); }],
      ['TAC', 1.08, () => S.tick(true, 1.1)],
      ['catch perfect', 2.0, () => S.catchHold('perfect', 3, 'edge')],
      ['catch good', 3.0, () => S.catchHold('good', 0, 'jug')],
      ['catch ok', 4.0, () => S.catchHold('ok', 0, 'sloper')],
      ['feet', 5.0, () => S.feet('perfect')], ['footstep', 5.5, () => S.footstep()], ['miss', 6.0, () => S.miss('late')],
      ['fall', 7.0, () => S.fallWhoosh()], ['land', 8.0, () => S.land(1)], ['top flash', 9.0, () => S.top(true)],
      ['game over', 13.5, () => { S.setLevel(3); S.over(); }],
      ['led blips', 17.0, () => { for (let i = 0; i < 8; i++) { S.now = () => 17 + i * 0.065; S.ledBlip(i); } }],
      ['match cue', 18.0, () => S.matchCue()], ['ui', 18.6, () => S.ui()], ['grunt', 19.2, () => S.grunt(19.2, 1, 0.16, 0.26)],
      ['allez', 19.8, () => S.allez(19.8)], ['allez tap', 20.6, () => S.allezTap()], ['bubble', 21.3, () => S.bubble('chalk')],
      ['pop chalk', 21.7, () => S.pop('chalk')], ['pop jump', 22.4, () => S.pop('jump')], ['count tick', 23.0, () => S.countTick(2)],
    ];
    for (const [, t, fn] of plan) { S.now = () => t; fn(); }
    const buf = await ctx.startRendering();
    plan.forEach(([name, t0], i) => { out[name] = stats(buf, t0, i + 1 < plan.length ? plan[i + 1][1] : 23.5); });
    out['room tone'] = stats(buf, 24.4, 25.9);
  }
  // ---- score at each intensity ----
  const setups = [
    ['music I0', (S) => S.setLevel(0, true)],
    ['music I1', (S) => { S.setLevel(1, true); S.setIntensity({ progress: 0.1, crux: false, combo: 0 }); }],
    ['music I2', (S) => { S.setLevel(1, true); S.setIntensity({ progress: 0.5, crux: false, combo: 0 }); }],
    ['music I3', (S) => { S.setLevel(1, true); S.setIntensity({ progress: 0.9, crux: true, combo: 0 }); }],
  ];
  for (const [name, setup] of setups) {
    const { ctx, S } = make(14); setup(S); play(S, 14);
    out[name] = stats(await ctx.startRendering(), 2.5, 13.5);
  }
  {
    const { ctx, S } = make(10, 'low'); S.setLevel(1, true); S.setIntensity({ progress: 0.9, crux: true }); play(S, 10);
    out['music I3 low tier'] = stats(await ctx.startRendering(), 2, 9.5);
  }
  // ---- flight over the score: riser, countdown, TAC, catch -> downbeat ----
  {
    const { ctx, S } = make(10); S.setLevel(1, true); S.setIntensity({ progress: 0.5 });
    play(S, 10, [
      [4.0, () => S.launch(false, 0.9)],
      [4.25, () => { S.ctx = ctx; S.tick(false, 4.3); S.tick(false, 4.6); S.tick(true, 4.9); }],
      [4.92, () => S.catchHold('perfect', 4, 'crimp')],
    ]);
    const buf = await ctx.startRendering();
    out['flight riser'] = stats(buf, 4.0, 4.88);
    out['flight TAC+catch'] = stats(buf, 4.88, 5.3);
    out['after catch'] = stats(buf, 5.3, 8);
  }
  // ---- top stinger and fall over the score ----
  {
    const { ctx, S } = make(12); S.setLevel(1, true); S.setIntensity({ progress: 0.9, crux: true });
    play(S, 12, [[3, () => S.top(false)], [8, () => S.setIntensity({ progress: 0.1 })]]);
    const buf = await ctx.startRendering();
    out['top stinger'] = stats(buf, 3, 6);
  }
  {
    const { ctx, S } = make(10); S.setLevel(1, true); S.setIntensity({ progress: 0.5 });
    play(S, 10, [[3, () => S.fallWhoosh()]]);
    const buf = await ctx.startRendering();
    out['fall silence'] = stats(buf, 4.4, 5.0);
    out['fall drone back'] = stats(buf, 7, 9.5);
  }
  }
  // =================================================================== venues (src/audio-outdoor.js)
  const dsp = window.dsp;
  const mono = (buf, t0, t1) => {
    const a = Math.max(0, Math.floor(t0 * SR)), b = Math.min(buf.length, Math.floor(t1 * SR)), L = buf.getChannelData(0), R = buf.getChannelData(1), m = new Float32Array(b - a);
    for (let i = a; i < b; i++) m[i - a] = 0.5 * (L[i] + R[i]);
    return m;
  };
  const rmsArr = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); };
  // share of the energy under 150 Hz, what a phone speaker (300 Hz - 8 kHz) loses, what mono loses
  const spectrum = (buf, t0, t1) => {
    const m = mono(buf, t0, t1), tot = rmsArr(m), a = Math.floor(t0 * SR), b = Math.min(buf.length, Math.floor(t1 * SR));
    const band = (lo, hi) => { const x = Float32Array.from(m); if (lo) { dsp.biquad(x, SR, 'hp', lo, 0.707); dsp.biquad(x, SR, 'hp', lo, 0.707); } if (hi) { dsp.biquad(x, SR, 'lp', hi, 0.707); dsp.biquad(x, SR, 'lp', hi, 0.707); } return rmsArr(x); };
    const st = Math.sqrt((rmsArr(buf.getChannelData(0).subarray(a, b)) ** 2 + rmsArr(buf.getChannelData(1).subarray(a, b)) ** 2) / 2);
    return { low: 100 * (band(0, 150) / tot) ** 2, phone: db(tot) - db(band(300, 8000)), monoDrop: db(st) - db(tot) };
  };
  // integrated loudness, BS.1770: K-weighting (shelf + high-pass, RBJ forms), 400 ms blocks, -70 and -10 LU gates
  const lufs = (buf) => {
    const chans = [0, 1].map((ch) => { const x = Float32Array.from(buf.getChannelData(ch)); dsp.biquad(x, SR, 'hs', 1681.97, 0.7072, 4.0); dsp.biquad(x, SR, 'hp', 38.135, 0.5003); return x; });
    const blk = Math.floor(0.4 * SR), hop = Math.floor(0.1 * SR), z = [];
    for (let i = 0; i + blk <= chans[0].length; i += hop) { let s = 0; for (const x of chans) { let e = 0; for (let j = i; j < i + blk; j++) e += x[j] * x[j]; s += e / blk; } z.push(s); }
    const L = (p) => -0.691 + 10 * Math.log10(p + 1e-12), mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    let g = z.filter((p) => L(p) > -70); const rel = L(mean(g)) - 10; g = g.filter((p) => L(p) > rel);
    return L(mean(g));
  };
  const counted = (ctx) => {
    const n = { total: 0, osc: 0 };
    for (const k of ['createOscillator', 'createBufferSource', 'createBiquadFilter', 'createGain', 'createStereoPanner', 'createWaveShaper', 'createConvolver', 'createDynamicsCompressor', 'createConstantSource']) {
      const orig = ctx[k].bind(ctx); ctx[k] = (...a) => { n.total++; if (k === 'createOscillator') n.osc++; return orig(...a); };
    }
    return n;
  };
  const makeV = async (secs, venue, tier = 'high', o = {}) => {
    const ctx = new OfflineAudioContext(2, SR * secs, SR), n = counted(ctx);
    const S = new window.Sound({ seed: 7, tier }); S.init(ctx); window.installOutdoor(S);
    const before = n.total, osc0 = n.osc;
    if (o.layers) S.setLayers(o.layers);
    const t0 = performance.now();
    if (!o.noBank) await S.prepareVenue(venue);
    const bankMs = performance.now() - t0, notes = S.bankProgress().total;
    S.now = () => 0;
    S.setVenue(venue, 11);
    return { ctx, S, n, graph: n.total - before, oscs: n.osc - osc0, bankMs, notes };
  };
  const expo = (I) => ({ height01: [0, 0.1, 0.5, 0.6][I], runout: 0, crux: I === 3, sec: 0, cruising: false });
  const mute = (S) => { S.od.G.mus.disconnect(); S.od.G.riser.disconnect(); };

  if (part('gym')) {
    // the venue engine installed and never used: the gym must come out sample for sample as without it
    const bufs = [];
    for (const withOd of [false, false, true]) {
      const { ctx, S } = make(8); if (withOd) window.installOutdoor(S);
      S.setLevel(1, true); S.setIntensity({ progress: 0.5, crux: false, combo: 0 });
      play(S, 8, [[3, () => S.launch(false, 0.8)], [3.2, () => { S.tick(false, 3.27); S.tick(false, 3.53); S.tick(true, 3.8); }], [3.82, () => S.catchHold('perfect', 3, 'edge')], [5, () => S.allezTap()], [5.5, () => S.countTick(2)], [6, () => S.top(true)]]);
      bufs.push(await ctx.startRendering());
    }
    const maxDiff = (a, b) => { let m = 0; for (let ch = 0; ch < 2; ch++) { const x = a.getChannelData(ch), y = b.getChannelData(ch); for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); } return m; };
    const noise = maxDiff(bufs[0], bufs[1]), d = maxDiff(bufs[0], bufs[2]);
    info.push(`gym with the venue engine installed and idle: largest sample difference ${d.toExponential(1)} (two plain renders differ by ${noise.toExponential(1)})`);
    if (d > Math.max(noise, 1e-7)) fails.push(`the gym changes when installOutdoor() is installed (${d.toExponential(2)})`);
  }

  if (part('music')) {
    const both = { lumera: true, sirena: true }, speed = [];
    { const { ctx, S } = make(24); S.setLevel(1, true); S.setIntensity({ progress: 0.9, crux: true, combo: 0 }); play(S, 24); const t0 = performance.now(); await ctx.startRendering(); speed.push(`gym ${Math.round(24000 / (performance.now() - t0))}x`); }
    for (const venue of ['lumera', 'sirena', 'hub']) for (const tier of ['high', 'mid', 'low']) {
      for (const I of venue === 'hub' ? [1] : tier === 'high' ? [0, 1, 2, 3] : [1, 3]) {
        const { ctx, S, graph, oscs, bankMs, notes } = await makeV(24, venue, tier, { layers: both });
        S.setLevel(I ? 1 : 0, true); S.setExposure(expo(I)); play(S, 24);
        const t0 = performance.now(), buf = await ctx.startRendering(), ms = performance.now() - t0;
        out[`${venue} I${I} ${tier}`] = { ...stats(buf, 2.5, 23.5), ...spectrum(buf, 2.5, 23.5), graph, oscs, bankMs, notes, ...S.od.stat };
        if (I === 3 && tier === 'high') speed.push(`${venue} ${Math.round(24000 / ms)}x`);
        if (tier !== 'low' && I === 1) info.push(`${venue} ${tier}: bank of ${notes} buffers rendered in ${Math.round(bankMs)} ms (${(bankMs / notes).toFixed(1)} ms a note on this machine)`);
      }
    }
    {
      const { ctx, S } = await makeV(24, 'hub', 'high', { layers: {} }); S.setLevel(0, true); play(S, 24);
      const buf = await ctx.startRendering(); out['hub I1 solo guitar'] = { ...stats(buf, 2.5, 23.5), ...spectrum(buf, 2.5, 23.5) };
    }
    for (const venue of ['lumera', 'sirena', 'hub']) {
      const { ctx, S } = await makeV(30, venue, 'high'); S.setLevel(0, true); mute(S); play(S, 30);
      out[`${venue} ambience alone`] = stats(await ctx.startRendering(), 6, 29.5);
    }
    info.push('render speed of 24 s at intensity 3, same harness (everything scheduled up front): ' + speed.join(', ') + ' realtime');
    // top of the route: wind up, cicadas and sea down, the air brighter
    for (const venue of ['lumera', 'sirena']) {
      const { ctx, S } = await makeV(24, venue, 'high'); S.setLevel(1, true); S.setExposure({ height01: 0.95, runout: 3, crux: false, sec: 0, cruising: false }); play(S, 24);
      const buf = await ctx.startRendering(); out[`${venue} I2 at the top, run-out`] = { ...stats(buf, 2.5, 23.5), ...spectrum(buf, 2.5, 23.5) };
    }
    // pumped and resting
    {
      const { ctx, S } = await makeV(16, 'lumera', 'high'); S.setLevel(1, true); S.setExposure(expo(3)); S.setPump(0.8); play(S, 16, [[8, () => { S.restNode = {}; }]]);
      const buf = await ctx.startRendering(); out['lumera I3 pumped'] = stats(buf, 2.5, 8); out['lumera resting (shake guide)'] = stats(buf, 9, 15.5);
    }
    // back to the gym: its score returns inside its own band
    {
      const { ctx, S } = await makeV(18, 'lumera', 'high'); S.setLevel(1, true); S.setExposure(expo(2));
      play(S, 18, [[4, () => { S.setVenue('gym'); S.setIntensity({ progress: 0.5, crux: false, combo: 0 }); }]]);
      out['gym I2 after a crag'] = stats(await ctx.startRendering(), 7, 17.5);
    }
  }

  if (part('cues')) {
    // first sample of the click band (> 1.5 kHz) above 20% of its local peak, in ms after t
    let chain = 0;
    const onsetOf = (buf, t) => {
      const pre = 0.03, m = mono(buf, t - pre, t + 0.03); dsp.biquad(m, SR, 'hp', 1500, 0.707);
      const a = Math.floor((pre - 0.004) * SR); let pk = 0, ip = a;
      for (let i = a; i < m.length; i++) if (Math.abs(m[i]) > pk) { pk = Math.abs(m[i]); ip = i; }
      for (let i = a; i < m.length; i++) if (Math.abs(m[i]) > 0.2 * pk) return { on: (i / SR - pre) * 1000 - (chain || 0), pk: (ip / SR - pre) * 1000 - (chain || 0) };
      return { on: NaN, pk: NaN };
    };
    const TICS = [['tic 1', 0.571], ['tic 2', 0.837], ['TAC', 1.104]];
    const count = (S) => { S.now = () => 0.3; S.launch(true, 0.8); S.tick(false, 0.567); S.tick(false, 0.833); S.now = () => 1.08; S.tick(true, 1.1); };
    // the master chain has a latency of its own (the compressor's look-ahead): measured with one click, then taken out
    { const { ctx, S } = make(1); const b = ctx.createBuffer(1, 64, SR); b.getChannelData(0).fill(0.5); const s = ctx.createBufferSource(); s.buffer = b; s.connect(S.master); s.start(0.5); chain = onsetOf(await ctx.startRendering(), 0.5).on; }
    info.push(`latency of the master chain: ${chain.toFixed(2)} ms (taken out of the onsets below)`);
    let ref;
    { const { ctx, S } = make(3); S.music.gain.value = 0; S.mwet.gain.value = 0; S.setLevel(1, true); count(S); const buf = await ctx.startRendering(); ref = TICS.map(([, t]) => onsetOf(buf, t)); }
    info.push('tic-tic-TAC onset after schedule, ms (gym): ' + ref.map((r) => r.on.toFixed(2)).join(' / '));
    {  // in the gym the outdoor cues do nothing and say so
      const { S } = make(1); window.installOutdoor(S);
      const r = [S.clipStart(0.7), S.clip('good'), S.clipMiss(), S.whip({ dist: 3, T: 0.8 }), S.ropeCatch(3), S.hang(true), S.backOn(), S.anchor('onsight'), S.lower(4), S.groundFall()];
      if (r.some((v) => v !== undefined) || S.od.G) fails.push('in the gym an outdoor cue answered or built the venue graph: ' + JSON.stringify(r));
    }
    for (const [venue, noBank] of [['lumera', false], ['sirena', false], ['lumera', true]]) {
      const tag = venue + (noBank ? ' (bank not built)' : ''), SECS = 40;
      const { ctx, S } = await makeV(SECS, venue, 'high', { noBank });
      mute(S); S.setLevel(1, true); S.setRouteMelody(window.generateRoute(venue === 'lumera' ? 'dorico' : 'risacca'));
      S.setExposure({ height01: 0.4, runout: 2.5, crux: false, sec: 0, cruising: false, move: 0 });
      count(S);
      const plan = [
        ['catch perfect', 2.0, () => S.catchHold('perfect', 3, 'edge')], ['catch good', 3.0, () => S.catchHold('good', 0, 'jug')],
        ['catch ok', 4.0, () => S.catchHold('ok', 0, 'sloper')], ['feet', 5.0, () => S.feet('perfect')], ['footstep', 5.5, () => S.footstep()],
        ['miss', 6.0, () => S.miss('late')],
        ['clip start', 7.0, () => { S.clipStart(0.75); S.tick(false, 7.25); S.tick(false, 7.5); S.tick(true, 7.75); }],
        ['clip perfect', 7.77, () => S.clip('perfect')], ['clip miss', 9.0, () => { S.clipStart(0.6); S.now = () => 9.6; S.clipMiss(); }],
        ['rope zip', 10.4, () => S.ropeZip()], ['whip', 11.0, () => S.whip({ dist: 6.5, T: 1.0 })], ['rope catch', 12.05, () => S.ropeCatch(6.5)],
        ['back on', 14.0, () => S.backOn(3)], ['land', 15.0, () => S.land(1)],
        ['anchor onsight', 16.0, () => S.anchor('onsight')], ['lower', 22.0, () => S.lower(4)],
        ['gear', 27.0, () => { ['talons', 'feather', 'draw', 'fine', 'kneepad', 'recommended'].forEach((id, i) => { S.now = () => 27 + i * 0.4; S.gear(id); }); }],
        ['ground fall', 30.0, () => S.groundFall()], ['tune blips', 34.0, () => { for (let i = 0; i < 8; i++) { S.now = () => 34 + i * 0.065; S.ledBlip(i); } }],
        ['over', 35.0, () => S.over()], ['allez tap', 37.0, () => S.allezTap()], ['count tick', 37.8, () => S.countTick(2)], ['match cue', 38.3, () => S.matchCue()],
      ];
      const mel = S.od.mel.filter(Boolean).map((m) => m.midi), handled = {};
      for (const [name, t, fn] of plan) { S.now = () => t; S.od.now = t; handled[name] = fn(); }
      const buf = await ctx.startRendering();
      // the catch plays the route's tune: the second catch of the plan is the second note of the melody
      // (measured on the ring, after the slap, the thud and the drum have gone)
      if (!noBank) {
        const want = dsp.mtof(mel[1]), got = dsp.pitchOf(mono(buf, 3.3, 3.8), SR, want, 0), off = dsp.cents(got, want);
        info.push(`${tag}: the catch sings note 2 of the tune, ${off.toFixed(1)} cents from it`);
        if (!(Math.abs(off) <= 10)) fails.push(`${tag}: the catch is ${off.toFixed(1)} cents from the tune's note (midi ${mel[1]})`);
      }
      // a cue the engine played answers true (the integration falls back on a board sound only on undefined)
      for (const k of ['clip perfect', 'rope zip', 'whip', 'rope catch', 'back on', 'anchor onsight', 'lower', 'ground fall']) if (handled[k] !== true) fails.push(`${tag}: ${k} answered ${handled[k]}, not true`);
      out[`${tag}: tic`] = stats(buf, 0.56, 1.08); out[`${tag}: TAC`] = stats(buf, 1.08, 2.0);
      plan.forEach(([name, t0], i) => { out[`${tag}: ${name}`] = stats(buf, t0, i + 1 < plan.length ? plan[i + 1][1] : 38.8); });
      out[`${tag}: anchor onsight`] = stats(buf, 16.2, 19.2);                    // the stinger: three seconds, as the gym's
      const on = TICS.map(([, t]) => onsetOf(buf, t));
      info.push(`tic-tic-TAC onset after schedule, ms (${tag}): ` + on.map((r) => r.on.toFixed(2)).join(' / '));
      on.forEach((r, i) => {
        if (!(r.on >= -0.1 && r.on <= 2)) fails.push(`${tag}: ${TICS[i][0]} starts ${r.on.toFixed(2)} ms after its time (limit 2)`);
        if (!(Math.abs(r.on - ref[i].on) <= 1)) fails.push(`${tag}: ${TICS[i][0]} onset ${r.on.toFixed(2)} ms, the gym's ${ref[i].on.toFixed(2)} (they must feel the same)`);
      });
    }
  }

  // As the live scheduler does it: the context is suspended every quarter of a second and only the next
  // look-ahead is scheduled, so the graph holds what a phone would hold (and the render speed means something).
  const playLive = (ctx, S, secs, events, chunk = 0.25) => {
    const ev = events.slice().sort((a, b) => a[0] - b[0]);
    const step = (from, to) => { for (let now = from; now < to - 1e-9; now += 0.025) { while (ev.length && ev[0][0] <= now + 0.14) { const [t, fn] = ev.shift(); S.now = () => t; fn(t, now); } S.run(now + 0.14, now); } };
    step(0, chunk);
    for (let t = chunk; t < secs - 1e-6; t += chunk) ctx.suspend(t).then(() => { step(ctx.currentTime, ctx.currentTime + chunk); ctx.resume(); });
    return ctx.startRendering();
  };
  if (part('route')) {
    for (const [routeId, venue, tier] of [['dorico', 'lumera', 'high'], ['tramontana', 'sirena', 'mid'], ['risacca', 'sirena', 'low']]) {
      const SECS = 240, { ctx, S, n, graph, oscs } = await makeV(SECS, venue, tier);
      const route = window.generateRoute(routeId), rnd = dsp.mulberry32(5), ev = [], hold = {};
      for (const h of route.holds) hold[h.id] = h;
      S.setRouteMelody(route);
      const created0 = n.total;
      let t = 2.5, go = 0, catches = 0, clips = 0;
      ev.push([0.1, () => S.setLevel(1, true)]);
      while (t < SECS - 32) {
        let lastBolt = 0, fell = false; const clipped = new Set();
        for (let k = 0; k < route.moves.length && t < SECS - 32; k++) {
          const mv = route.moves[k], sec = route.secs[mv.sec], y = hold[mv.from].y;
          const x = { height01: y / route.length, runout: Math.max(0, y - lastBolt), crux: !!sec.crux, sec: mv.sec, cruising: !!sec.link, move: k };
          ev.push([t, () => { S.setExposure(x); S.setPump(x.crux ? 0.6 : x.height01 > 0.7 ? 0.3 : 0); }]);
          if (mv.auto) { t += 0.42; ev.push([t, () => S.catchHold('good', 0, 'jug')]); continue; }
          t += 1.0 + 1.3 * rnd();
          const T = 0.55 + 0.4 * rnd(), tl = t, tc = t + T + (rnd() - 0.5) * 0.06, u = rnd(), q = u < 0.55 ? 'perfect' : u < 0.9 ? 'good' : 'ok';
          ev.push([tl, () => { const c0 = ctx.currentTime; S.launch(!!mv.dyno, T); S.tick(false, tl + T / 3 - c0); S.tick(false, tl + 2 * T / 3 - c0); S.tick(true, tl + T - c0); }]);
          if (sec.crux && !fell && go === 0 && k > sec.i0) {       // one whipper at the crux, held; she hangs, then pulls back on
            fell = true;
            ev.push([tl + T + 0.1, () => { S.miss('late'); S.whip({ dist: 6.5, T: 1.0 }); }], [tl + T + 1.15, () => S.ropeCatch(6.5)], [tl + T + 6.5, () => S.backOn(k)]);
            t = tl + T + 7; k--; continue;
          }
          ev.push([tc, () => S.catchHold(q, q === 'perfect' ? 3 : 0, hold[mv.to].type)]); catches++;
          t = tc;
          for (const b of route.bolts) if (!clipped.has(b.i) && !b.auto && k + 1 >= Math.ceil((b.clipFirst + b.clipLast) / 2)) {
            clipped.add(b.i); clips++; t += 0.7; const t0 = t, Tc = 0.8, cq = rnd() < 0.5 ? 'perfect' : 'good';
            ev.push([t0, () => { const c0 = ctx.currentTime; S.clipStart(Tc); S.tick(false, t0 + Tc / 3 - c0); S.tick(false, t0 + 2 * Tc / 3 - c0); S.tick(true, t0 + Tc - c0); }], [t0 + Tc + 0.02, () => S.clip(cq)]);
            t = t0 + Tc + 0.3; lastBolt = b.y;
          }
          if (sec.rest && k === sec.i1) { const t0 = t + 0.3; ev.push([t0, () => { S.restNode = S.restNode || {}; }], [t0 + 3, () => { S.restNode = null; }]); t = t0 + 3.2; }
        }
        ev.push([t + 0.3, () => S.anchor(go ? 'redpoint' : 'worked')], [t + 6, () => S.lower(8)],
          [t + 14.5, () => { S.setPump(0); S.setExposure({ height01: 0, runout: 0, crux: false, sec: 0, cruising: false, move: 0 }); }]);
        t += 18; go++;
      }
      const r0 = performance.now(), buf = await playLive(ctx, S, SECS, ev), xRt = SECS * 1000 / (performance.now() - r0);
      info.push(`route ${routeId} ${tier}: rendered at ${Math.round(xRt)}x realtime, scheduled as live`);
      out[`route ${routeId} ${tier} 240 s`] = { ...stats(buf, 0, SECS), ...spectrum(buf, 2, SECS), lufs: lufs(buf), graph, oscs, perSec: (n.total - created0) / SECS, ...S.od.stat, catches, clips, goes: go };
    }
  }
  return { out, info, fails };
};

// [rmsMin, rmsMax, peakTarget] (dBFS); peaks must stay <= -1 everywhere
const BANDS = {
  'music I0': [-32, -28], 'music I1': [-27, -23], 'music I2': [-24, -20], 'music I3': [-22, -18],
  'TAC': [null, null, -6], 'catch perfect': [null, null, -6], 'top stinger': [-19, -13],
};
// venues: the same bands per intensity on every tier, plus what only exists outdoors
const VBANDS = [
  [/^(lumera|sirena|hub) I0 /, [-32, -28]], [/^(lumera|sirena|hub) I1 /, [-27, -23]], [/^(lumera|sirena|hub) I2 /, [-24, -20]], [/^(lumera|sirena|hub) I3 /, [-22, -18]], [/^gym I2 after/, [-24, -20]],
  [/ambience alone/, [-40, -34]], [/^\w+: TAC$/, [null, null, -6]], [/^\w+: catch perfect$/, [null, null, -6]], [/^\w+: anchor/, [-19, -13]],
];
const VOICES = { high: 24, mid: 18, low: 10 };
const bandOf = (k) => BANDS[k] || (VBANDS.find(([re]) => re.test(k)) || [])[1];
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.ready, null, { timeout: 30000 });
  const { out: res, info, fails } = await page.evaluate(JS, process.env.ONLY || '');
  errors.push(...fails);
  const f1 = (x) => x.toFixed(1);
  console.log('sound                                  peak /  rms (dBFS)');
  for (const [k, v] of Object.entries(res)) {
    const b = bandOf(k), bad = [], more = [];
    if (v.bad) bad.push(`NaN:${v.bad}`);
    if (v.peak > -1) bad.push('peak > -1');
    if (b && b[0] != null && (v.rms < b[0] || v.rms > b[1])) bad.push(`rms outside ${b[0]}..${b[1]}`);
    if (b && b[2] != null && Math.abs(v.peak - b[2]) > 3) bad.push(`peak not ~${b[2]}`);
    if (v.peak < -60 && !/silence|room/.test(k)) bad.push('silent');
    if (v.low != null) {                // the music: where its energy is, what a phone and mono keep of it
      more.push(`<150 Hz ${f1(v.low)}%  phone -${f1(v.phone)} dB  mono -${f1(v.monoDrop)} dB`);
      if (v.low > 15) bad.push('over 15% of the energy below 150 Hz');
      if (v.phone > 3) bad.push('a phone speaker loses over 3 dB');
      if (v.monoDrop > 1) bad.push('mono loses over 1 dB');
    }
    if (v.maxLive != null) {
      const tier = (/ (high|mid|low)/.exec(k) || [])[1] || 'high';
      more.push(`voices ${v.maxLive}/${VOICES[tier]} (${v.steals} stolen, ${v.dropped} dropped)  graph ${v.graph} nodes, ${v.oscs} osc`);
      if (v.maxLive > VOICES[tier]) bad.push(`${v.maxLive} voices over the ${tier} budget`);
      if (v.oscs > 8) bad.push(`${v.oscs} oscillators always on (budget 8)`);
    }
    if (v.lufs != null) {
      more.push(`${f1(v.lufs)} LUFS  ${f1(v.perSec)} nodes/s  ${v.catches} catches ${v.clips} clips ${v.goes} goes`);
      if (Math.abs(v.lufs + 18) > 2) bad.push('not -18 LUFS +-2');
      if (v.perSec > 40) bad.push('over 40 nodes a second');
    }
    if (bad.length) errors.push(`${k}: ${bad.join(', ')}`);
    console.log(k.padEnd(38), v.peak.toFixed(1).padStart(6), '/', v.rms.toFixed(1).padStart(6), more.length ? '  ' + more.join('  ') : '', bad.length ? '  <- ' + bad.join(', ') : '');
  }
  // the TAC and a perfect catch stand at least 12 dB over the music under them
  for (const venue of ['lumera', 'sirena']) for (const cue of ['TAC', 'catch perfect']) {
    const c = res[`${venue}: ${cue}`], m = res[`${venue} I3 high`];
    if (c && m && c.peak - m.rms < 12) errors.push(`${venue}: ${cue} only ${f1(c.peak - m.rms)} dB over the full band`);
  }
  for (const line of info) console.log(line);
} finally {
  if (errors.length) { console.log('FAIL:', errors); process.exitCode = 1; } else console.log('OK');
  await browser.close();
  server.close();
}
