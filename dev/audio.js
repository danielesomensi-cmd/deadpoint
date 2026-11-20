// DEV ONLY (never imported by src/): the listening page for the audio. It drives the Sound through the
// same calls the game makes (launch, tick, catchHold, setExposure, clipStart, clip, whip, ropeCatch,
// hang, backOn, anchor, lower...), so what you hear here is what the integration will play.
// Tests drive it through window.__AUDIO.
import { Sound } from '../src/audio.js';
import { installOutdoor } from '../src/audio-outdoor.js';
import { ROUTE_TABLE } from '../src/shapes.js';
import { fakeRoute } from './fake_route.js';

const $ = (id) => document.getElementById(id);
const P = new URLSearchParams(location.search);
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = (m) => NOTE[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

let generateRoute = fakeRoute;
try { ({ generateRoute } = await import('../src/route.js')); } catch (e) { /* the real generator is not there yet: the fake ladder will do */ }

const sfx = installOutdoor(new Sound({ tier: P.get('tier') || 'mid', seed: P.get('seed') ? +P.get('seed') : undefined }));
const st = { venue: P.get('venue') || 'lumera', layers: { lumera: true, sirena: false }, level: 1, crux: false, cruise: false, rest: false, hang: false,
  height: 0.2, runout: 0, pump: 0, move: 0, sec: 0, auto: false, climbing: false, fall: false, route: null, token: 0 };
let analyser = null, peakHold = 0;

const log = (s) => { const el = $('log'); el.textContent = `${new Date().toISOString().slice(14, 23)}  ${s}\n` + el.textContent.slice(0, 4000); };
const expose = () => { if (!st.climbing) sfx.setExposure({ height01: st.height, runout: st.runout, crux: st.crux, sec: st.sec, cruising: st.cruise, move: st.move }); };

function start() {
  if (sfx.ctx) { sfx.init(); return; }
  sfx.tier = $('tier').value;
  sfx.init();
  if (!sfx.ctx) { log('no Web Audio here'); return; }
  analyser = sfx.ctx.createAnalyser(); analyser.fftSize = 2048;
  (sfx.comp || sfx.out).connect(analyser);                    // what reaches the speaker: after the soft clip and the compressor
  sfx.setLevel(st.level);
  setVenue(st.venue);
  $('start').textContent = 'Audio on'; $('start').classList.remove('big');
  log('audio started at ' + sfx.ctx.sampleRate + ' Hz, tier ' + sfx.tier);
}
function setVenue(id) {
  st.venue = id;
  sfx.setVenue(id, P.get('seed') ? +P.get('seed') : undefined, { layers: st.layers });
  if (id !== 'gym' && id !== 'hub') pickRoute(ROUTE_TABLE.find((r) => r.crag === id && r.id === $('route').value) ? $('route').value : ROUTE_TABLE.find((r) => r.crag === id).id);
  for (const b of $('venues').children) b.classList.toggle('on', b.dataset.id === id);
  expose();
  log('venue ' + id);
}
function pickRoute(id) {
  $('route').value = id;
  st.route = generateRoute(id); st.move = 0;
  sfx.setRouteMelody(st.route);
  const mel = sfx.od.mel;
  $('tune').textContent = mel ? `${st.route.name}: ` + mel.map((m) => (m ? nm(m.midi) : '.')).join(' ').replace(/(\. )+/g, '| ') : '';
}

// ---- one timed action, as game.js scheduleBeats() does it: tic at 1/3, tic at 2/3, TAC at 1 ----
const wait = (sec, token) => new Promise((ok, no) => setTimeout(() => (token === st.token ? ok() : no(new Error('stopped'))), sec * 1000));
function countdown(T) { sfx.tick(false, T / 3); sfx.tick(false, 2 * T / 3); sfx.tick(true, T); }
async function move(q = 'perfect', T = 0.75, dyno = false, type = 'edge', token = st.token) {
  sfx.launch(dyno, T); countdown(T);
  await wait(T - 0.04, token); sfx.stopWhoosh();
  await wait(0.04 + (q === 'perfect' ? 0 : q === 'good' ? 0.03 : 0.07), token);
  sfx.catchHold(q, q === 'perfect' ? 3 : 0, type); st.move++;
}
async function clip(q = 'perfect', T = 0.8, token = st.token) {
  sfx.clipStart(T); countdown(T);
  await wait(T + 0.01, token);
  if (q === 'miss') sfx.clipMiss(); else sfx.clip(q);
}
async function ropeFall(dist = 6.5, token = st.token) {
  const T = Math.sqrt(2 * dist / 9.81);
  sfx.miss('late'); sfx.whip({ dist, T });
  await wait(T, token); sfx.ropeCatch(dist);
}

// ---- the bot: one go on the route, the way the director will call the Sound ----
async function climb() {
  if (!sfx.ctx) start();
  stop();
  const token = ++st.token, route = st.route, gym = st.venue === 'gym' || st.venue === 'hub' || !route;
  st.climbing = true; $('climb').classList.add('on');
  sfx.setLevel(1); sfx.setPump(0);
  try {
    if (gym) {                         // the board: eight moves and the top, for comparison
      for (let i = 0; i < 8; i++) { sfx.setIntensity({ progress: i / 8, crux: i >= 5, combo: i, pump: i / 12 }); await wait(0.9 + Math.random(), token); await move(Math.random() < 0.6 ? 'perfect' : 'good', 0.6 + 0.3 * Math.random(), false, 'edge', token); }
      await wait(0.5, token); sfx.top(true);
      return;
    }
    const hold = {}; for (const h of route.holds) hold[h.id] = h;
    const clipped = new Set(); let lastBolt = 0;
    sfx.setRouteMelody(route); st.move = 0;
    for (let i = 0; i < 8; i++) { sfx.ledBlip(i); await wait(0.065, token); }
    await wait(0.8, token);
    for (let k = 0; k < route.moves.length; k++) {
      const mv = route.moves[k], sec = route.secs[mv.sec], y = hold[mv.from].y, h = y / route.length;
      const pump = sec.crux ? 0.65 : h > 0.7 ? 0.35 : 0.1 * h;
      st.move = k;
      sfx.setExposure({ height01: h, runout: Math.max(0, y - lastBolt), crux: !!sec.crux, sec: mv.sec, cruising: !!sec.link, move: k, draws: route.bolts.length - clipped.size });
      sfx.setPump(pump);
      $('stat').dataset.go = `move ${k + 1}/${route.moves.length}  ${y.toFixed(1)} m  ${sec.crux ? 'CRUX ' : ''}${sec.link ? 'cruising ' : ''}`;
      if (mv.auto) { await wait(0.42, token); sfx.catchHold('good', 0, hold[mv.to].type); sfx.footstep(); continue; }
      await wait(0.9 + 1.2 * Math.random(), token);
      if (st.fall && clipped.size) {   // a held fall: whip, catch, hang, back on at the same move
        st.fall = false; $('fallNext').classList.remove('on');
        sfx.launch(false, 0.7); countdown(0.7); await wait(0.8, token);
        await ropeFall(Math.max(2, 2 * (y - lastBolt) + 1), token);
        await wait(4.5, token); sfx.backOn(k); await wait(0.8, token);
      }
      const u = Math.random();
      await move(u < 0.55 ? 'perfect' : u < 0.9 ? 'good' : 'ok', 0.55 + 0.4 * Math.random(), !!mv.dyno, hold[mv.to].type, token);
      for (const b of route.bolts) if (!clipped.has(b.i) && !b.auto && k + 1 >= Math.ceil((b.clipFirst + b.clipLast) / 2)) {
        clipped.add(b.i); await wait(0.6, token);
        await clip(Math.random() < 0.5 ? 'perfect' : 'good', 0.8, token); lastBolt = b.y;
        sfx.setExposure({ height01: h, runout: 0, crux: !!sec.crux, sec: mv.sec, cruising: false, move: k + 1, draws: route.bolts.length - clipped.size });
      }
      if (sec.rest && k === sec.i1) { await wait(0.3, token); sfx.startRest(); await wait(3, token); sfx.stopRest(); }
    }
    await wait(0.4, token); sfx.anchor('onsight');
    await wait(6, token); sfx.lower(8);
    await wait(9, token); sfx.setPump(0); sfx.setLevel(0);
  } catch (e) { if (e.message !== 'stopped') throw e; } finally {
    if (token === st.token) { st.climbing = false; $('climb').classList.remove('on'); $('stat').dataset.go = ''; }
  }
}
function stop() { st.token++; st.climbing = false; sfx.stopRest(); sfx.stopWhoosh(); sfx.hang(false); $('climb').classList.remove('on'); $('stat').dataset.go = ''; }

// ---- UI ----
const btn = (parent, label, fn) => { const b = document.createElement('button'); b.textContent = label; b.addEventListener('click', () => { if (!sfx.ctx) start(); fn(b); log(label); }); $(parent).appendChild(b); return b; };
for (const id of ['gym', 'lumera', 'sirena', 'hub']) { const b = btn('venues', { gym: 'Gym', lumera: 'Val Lumera', sirena: 'Punta Sirena', hub: 'Hub' }[id], () => setVenue(id)); b.dataset.id = id; }
for (const r of ROUTE_TABLE) { const o = document.createElement('option'); o.value = r.id; o.textContent = `${r.name} (${r.crag})`; $('route').appendChild(o); }
$('route').addEventListener('change', () => { const r = ROUTE_TABLE.find((x) => x.id === $('route').value); if (sfx.ctx && r.crag !== st.venue) setVenue(r.crag); pickRoute(r.id); });
$('start').addEventListener('click', start);
$('mute').addEventListener('click', () => { sfx.setMuted(!sfx.muted); $('mute').classList.toggle('on', sfx.muted); });
$('tier').value = sfx.tier || 'mid';
$('tier').addEventListener('change', () => { sfx.setTier($('tier').value); log('tier ' + sfx.tier + ' (voices and score now; reverb and panners from the next venue change)'); });
$('climb').addEventListener('click', () => climb());
$('stop').addEventListener('click', stop);
$('fallNext').addEventListener('click', () => { st.fall = !st.fall; $('fallNext').classList.toggle('on', st.fall); });
for (const [id, key] of [['layL', 'lumera'], ['layS', 'sirena']]) { $(id).classList.toggle('on', st.layers[key]); $(id).addEventListener('click', () => { st.layers[key] = !st.layers[key]; $(id).classList.toggle('on', st.layers[key]); sfx.setLayers(st.layers); }); }
for (const id of ['height', 'runout', 'pump']) {
  const el = $(id), show = () => { el.nextElementSibling.textContent = (+el.value).toFixed(2); };
  el.addEventListener('input', () => { st[id] = +el.value; show(); if (id === 'pump') sfx.setPump(st.pump); else expose(); }); show();
}
const toggle = (id, key, fn) => $(id).addEventListener('click', () => { if (!sfx.ctx) start(); st[key] = !st[key]; $(id).classList.toggle('on', !!st[key]); fn(st[key]); });
$('level').classList.add('on');
toggle('level', 'level', (on) => { st.level = on ? 1 : 0; sfx.setLevel(st.level); });
toggle('crux', 'crux', expose); toggle('cruise', 'cruise', expose);
toggle('rest', 'rest', (on) => (on ? sfx.startRest() : sfx.stopRest()));
toggle('hang', 'hang', (on) => sfx.hang(on));

btn('moves', 'Move: perfect', () => move('perfect')); btn('moves', 'Move: good', () => move('good')); btn('moves', 'Move: sloppy', () => move('ok'));
btn('moves', 'Dyno', () => move('perfect', 0.95, true));
btn('moves', 'Miss', async () => { sfx.launch(false, 0.7); countdown(0.7); await wait(0.85, st.token); sfx.miss('late'); });
btn('moves', 'Feet cut', async () => { countdown(0.6); await wait(0.6, st.token); sfx.feet('perfect'); });
btn('moves', 'Match cue', () => sfx.matchCue()); btn('moves', 'Footstep', () => sfx.footstep());
btn('moves', 'Tune preview', async () => { for (let i = 0; i < 8; i++) { sfx.ledBlip(i); await wait(0.065, st.token); } });
btn('moves', 'Allez!', () => { sfx.allez(); setTimeout(() => sfx.allezTap(), 700); });
btn('moves', 'Jump count', async () => { for (const n of [3, 2, 1]) { sfx.countTick(n); await wait(0.25, st.token); } });

btn('rope', 'Clip: perfect', () => clip('perfect')); btn('rope', 'Clip: good', () => clip('good')); btn('rope', 'Clip: miss', () => clip('miss', 0.7));
btn('rope', 'Rope zip', () => sfx.ropeZip());
btn('rope', 'Short fall (2 m)', () => ropeFall(2)); btn('rope', 'Whipper (7 m)', () => ropeFall(7));
btn('rope', 'Back on', () => { st.hang = false; $('hang').classList.remove('on'); sfx.backOn(st.move); });
btn('rope', 'Anchor: onsight', () => sfx.anchor('onsight')); btn('rope', 'Anchor: redpoint', () => sfx.anchor('redpoint')); btn('rope', 'Anchor: worked', () => sfx.anchor('worked'));
btn('rope', 'Lower (8 s)', () => sfx.lower(8));
btn('rope', 'Ground fall', () => { sfx.groundFall(); setTimeout(() => sfx.land(1), 700); });

for (const id of ['allround', 'flats', 'talons', 'workhorse', 'feather', 'draw', 'block', 'liquid', 'fine', 'stickclip', 'kneepad', 'brush', 'recommended']) btn('misc', 'Gear: ' + id, () => sfx.gear(id));
btn('misc', 'UI tap', () => sfx.ui()); btn('misc', 'Board top (flash)', () => sfx.top(true)); btn('misc', 'Visit over', () => sfx.over());
btn('misc', 'Pause 2 s', () => { sfx.pause(true); setTimeout(() => sfx.pause(false), 2000); });

// ---- meter (peak and RMS of the last 2048 samples, dBFS) and engine state ----
const buf = new Float32Array(2048);
const meter = () => {
  if (!analyser) return { peak: -99, rms: -99 };
  analyser.getFloatTimeDomainData(buf);
  let pk = 0, s = 0; for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; s += buf[i] * buf[i]; }
  return { peak: pk > 0 ? 20 * Math.log10(pk) : -99, rms: s > 0 ? 10 * Math.log10(s / buf.length) : -99 };
};
setInterval(() => {
  if (!sfx.ctx) return;
  const m = meter(), bp = sfx.bankProgress(), od = sfx.od;
  peakHold = Math.max(m.peak, peakHold - 0.6);
  const pct = (db) => Math.max(0, Math.min(100, (db + 60) / 60 * 100));
  $('meter').firstElementChild.style.width = pct(m.rms) + '%'; $('meter').lastElementChild.style.left = pct(peakHold) + '%';
  const ch = od.cond ? od.cond.chordAt(sfx.ctx.currentTime) : null;
  $('stat').textContent = `${st.venue}  ${sfx.ctx.state}  rms ${m.rms.toFixed(1)}  peak ${peakHold.toFixed(1)} dBFS\n`
    + `bank ${bp.done}/${bp.total}${bp.ready ? ' ready' : ' building'}   voices ${od.stat.maxLive} max, ${od.stat.steals} stolen, ${od.stat.dropped} dropped\n`
    + (ch ? `chord ${ch.name}   part ${od.cond.st.part}   intensity ${od.cond.st.intensity}${od.hanging ? '   hanging' : ''}\n` : '') + ($('stat').dataset.go || '');
}, 100);

window.__AUDIO = { sfx, st, start, setVenue, pickRoute, climb, stop, move, clip, ropeFall, meter };
if (P.get('route')) $('route').value = P.get('route');
if (P.get('auto') === '1') window.addEventListener('pointerdown', () => { start(); climb(); }, { once: true });
