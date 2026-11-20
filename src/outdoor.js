// DEADPOINT: Open Air — the integration (TECH §1 "Director", §3). Everything that only exists
// outdoors and needs the game around it: the save, the hub (BOARD | CRAG, topo, rack, result), the
// crag venue and its director (clip choreography, rope, whip, anchor, lowering, cameras, the route
// HUD). game.js talks to it through installOutdoor(host); on the board nothing here runs per frame.
import * as THREE from 'three';
import { gradeLabel, dailyKey, clamp } from './logic.js';
import { t } from './i18n.js';
import { mountHub, createRouteHud } from './hub.js';
import { CRAGS, routeRow } from './shapes.js';
import { generateRoute, RouteSession } from './route.js';
import { loadoutMods, readouts, recommend, GEAR } from './gear.js';
import { loadSave, storeSave, derive, applyBoardSession, applyRouteVisit, applyReplicaSend, routeCtx, firstEver, setLoadout, setLast } from './meta.js';
import { cruxReplica } from './replica.js';
import { createCrag } from './crag.js';
import { createRope, createBelayer, ropeSpec } from './rope.js';
import { KIT } from './climber.js';
// the outdoor audio engine is optional at build time: without the file the gym score plays everywhere
const _aud = Object.values(import.meta.glob('./audio-outdoor.js', { eager: true }))[0];
const installOutdoorAudio = _aud && _aud.installOutdoor;

const V3 = THREE.Vector3;
const SUN = '#ffcf9a', WHITE = '#ffffff', BAD = '#ff5a3c';
const deg = (d) => (d * Math.PI) / 180;
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const LOWER_SPEED = 3.2;          // m/s on the way down
const LOWER_SHOW = 2.6;           // seconds of lowering shown before the go ends
const ROPE_LOOK = { workhorse: { color: '#e2553d', color2: '#f5d76e', radius: 0.0055 }, feather: { color: '#35b8a6', color2: '#f2f2ea', radius: 0.0048 } };

/**
 * @param {Object} host what game.js hands over:
 *   world, sfx, climber, BOARD_HOLDS, root (element for the hub DOM), fx (the director fx facade),
 *   tier() -> 'high'|'mid'|'low', today() -> Date, bestG() -> legacy board best, latency() -> s,
 *   enterVenue(venue), beginRoute(venue, session), beginProject(problem), showBoardTitle()
 */
export function installOutdoor(host) {
  const { world, sfx, climber, fx } = host;
  const storage = (() => { try { return window.localStorage; } catch (e) { return null; } })();
  const dayKey = () => dailyKey(host.today());
  const routeOf = (id) => generateRoute(id);
  let save = loadSave(storage, { bestG: host.bestG() });
  const store = () => { try { storeSave(storage, save); } catch (e) { /* storage unavailable */ } };
  const D = () => derive(save, dayKey(), routeOf);

  try { if (installOutdoorAudio) installOutdoorAudio(sfx); } catch (e) { console.warn('[outdoor] audio engine not installed: ' + e.message); }
  const snd = (name, ...a) => { try { if (typeof sfx[name] === 'function') return sfx[name](...a); } catch (e) { /* sound is optional */ } return undefined; };

  // ---------------------------------------------------------------- crag, rope, belayer (lazy)
  let crag = null, rope = null, belayer = null;
  let cur = null;        // the visit in progress: { route, row, lo, session, introT0, introDur }
  const st = {           // per-go staging state of the director
    lowering: false, lowerLeft: 0, topT: -1, hungAt: -1, cut: false, lastMode: '', cruise: false,
    hName: -1, clipHold: null, clipPull: 0, clipKey: -1, clipWasHung: false, clipTook: false, clipHung: false,
  };
  function ensureCrag() {
    if (crag) return crag;
    crag = createCrag(world, { tier: host.tier() });
    crag.director = director;
    try {
      rope = createRope(crag.wall, KIT);
      belayer = createBelayer(crag.wall, KIT);
      rope.attach(climber); rope.attachBelayer(belayer); // update() reads the tie-in, the tension and the belay end itself
      rope.setVisible(false); belayer.setVisible(false);
      climber.onCatch = (d) => { if (!cur) return; belayer.brace(); snd('ropeCatch', d); fx.shake(0.05); fx.vibrate(25); };
    } catch (e) { console.warn('[outdoor] rope not available: ' + e.message); rope = null; belayer = null; }
    return crag;
  }
  const toppedAt = (id) => CRAGS.find((c) => c.id === id).routes.some((r) => save.routes[r] && save.routes[r].tops > 0);
  const hubMusic = () => { snd('setVenue', 'hub'); snd('setLayers', { lumera: toppedAt('lumera'), sirena: toppedAt('sirena') }); };
  const cragOfSave = () => { const d = D(); return d.crags.has(save.lastCrag) ? save.lastCrag : CRAGS[0].id; };
  const hasRope = () => !!rope && typeof climber.hangOn === 'function';
  function gearOff() {
    if (typeof climber.setGear === 'function') climber.setGear(null);
    if (belayer) belayer.setVisible(false);
    if (rope) rope.setVisible(false);
  }

  // ---------------------------------------------------------------- hub
  const hub = mountHub(host.root, {
    getSave: () => save,
    derive: (s) => derive(s, dayKey(), routeOf),
    gearMods: (lo, routeId) => readouts(lo, routeRow(routeId), routeCtx(save, routeId, dayKey()), routeOf(routeId)),
    recommend: (routeId) => recommend(routeRow(routeId), D().gear),
    setLoadout: (lo) => { save = setLoadout(save, lo); store(); },
    onTab: (tab) => {
      sfx.init();
      // the crag is built on the first visit: if this device cannot, the board must stay playable
      try { showHub(tab, true); } catch (e) { console.error('[outdoor] ' + tab + ' tab failed:', e); if (tab !== 'board') { hub.setTab('board'); showHub('board', true); } }
    },
    onCrag: (id) => { ensureCrag().setCrag(id); save = setLast(save, 'crag', id); store(); },
    onScreen: (screen, data) => {
      if (!crag) return;
      // the rack looks at the route it is for; the topo at the bare prow of the crag
      if (screen === 'rack' && data && data.routeId) { const r = routeOf(data.routeId); crag.setCrag(r.crag); crag.setRoute(r, { beta: routeCtx(save, r.id, dayKey()).beta }); }
    },
    onStartRoute: (routeId, lo) => startRoute(routeId, lo),
    onReplica: (routeId, sec) => startProject(routeId, sec),
    onStartProject: (routeId, sec) => startProject(routeId, sec),
    sfx: { ui: () => { sfx.init(); sfx.ui(); }, gear: (id) => { sfx.init(); if (snd('gear', id) === undefined) sfx.ui(); } },
  });
  const rhud = createRouteHud(host.root);
  rhud.onClip((ts) => {
    const A = fx.attempt;
    if (!A || fx.paused || fx.mode !== 'climb' || fx.busy || !A.clipPress) return;
    A.clipPress(fx.evTime(ts));
  });
  rhud.onLower((ts) => { const A = fx.attempt; if (A && !fx.paused && fx.mode === 'climb' && A.lower) A.lower(fx.evTime(ts)); });
  rhud.onBrush((ts) => { const A = fx.attempt; if (A && !fx.paused && fx.mode === 'climb' && A.brush) A.brush(fx.evTime(ts)); });

  // tab: 'board' | 'crag'. told = the hub already switched its own tab (a tap on the dock)
  function showHub(tab, told) {
    rhud.show(false);
    cur = null;
    gearOff();
    if (tab === 'crag') {
      const c = ensureCrag();
      c.setCrag(cragOfSave());
      host.enterVenue(c);
      save = setLast(save, 'crag'); store();
      if (!told) hub.show('crag', { crag: cragOfSave() });
      hubMusic();
    } else {
      host.showBoardTitle();
      save = setLast(save, 'board'); store();
      if (!told) hub.setTab('board');
      snd('setVenue', 'gym');
    }
  }

  // ---------------------------------------------------------------- flows
  function startRoute(routeId, loadout) {
    const row = routeRow(routeId);
    if (!row) return;
    sfx.init();
    const route = routeOf(routeId), ctx = routeCtx(save, routeId, dayKey());
    const mods = loadoutMods(loadout, row, ctx);
    const c = ensureCrag();
    c.setCrag(row.crag);
    c.setRoute(route, { beta: ctx.beta });
    const session = new RouteSession({ route, mods, latency: host.latency(), firstEver: firstEver(save, routeId) });
    cur = { route, row, lo: { ...loadout }, session, introT0: fx.simT, introDur: 0.6 + Object.keys(route.roles).length * 0.065 };
    resetGo();
    hub.show(null);
    rhud.setRoute(route); rhud.show(true);
    if (typeof climber.setGear === 'function') climber.setGear({ ...loadout, helmet: true });
    if (rope) {
      rope.setRoute(route);
      rope.setLook(ROPE_LOOK[loadout.rope] || ROPE_LOOK.workhorse);
      rope.setState({ hung: session.hung, clipped: route.bolts.map(() => false) });
      rope.reset(); rope.setHand(null); rope.pull(0);
      rope.setVisible(true);
    }
    if (belayer) {
      belayer.place(c.groundPoint(clamp(route.holds[route.start.L].x - 1.1, -1.6, 1.6), 1.7, _v1));
      belayer.setVisible(true);
    }
    snd('setVenue', row.crag, route.seed);
    snd('setRouteMelody', route);
    host.beginRoute(c, session);
    cur.introT0 = fx.simT;
  }
  function startProject(routeId, sec) {
    const route = routeOf(routeId);
    let problem = null;
    try { problem = cruxReplica(host.BOARD_HOLDS, route, sec); } catch (e) { console.warn('[outdoor] no replica: ' + e.message); }
    if (!problem) return;
    rhud.show(false); cur = null; gearOff();
    hub.show(null);
    snd('setVenue', 'gym');
    host.beginProject(problem);
  }
  // a board session ended (pyramid, daily or a crux replica): fitness, warm-up, beta pips
  function boardOver(session) {
    try {
      const sends = session.log.map((l) => l.g), flashes = session.log.filter((l) => l.attempts === 1).length;
      let r = applyBoardSession(save, { sends, flashes, dayKey: dayKey() }), news = r.news;
      const rep = session.replica;
      if (rep && session.log.length) { r = applyReplicaSend(r.save, rep.routeId, rep.sec, session.problem.grade, routeOf); news = [...news, ...r.news]; }
      save = r.save; store();
      return news;
    } catch (e) { console.warn('[outdoor] board session not saved: ' + e.message); return []; }
  }

  // ---------------------------------------------------------------- director
  const _v1 = new V3(), _v2 = new V3(), _v3 = new V3(), _bolt = new V3(), _focus = new V3();
  const NRM = new V3(0, 0, 1);
  const tsrc = { kind: 'clip', key: -1, t0: 0, dp: 0, w: null, hand: 'R', pos: new V3(), label: '', sub: '' };
  const hudState = { height: 0, clipped: null, skipped: null, hung: null, fall: null, clippable: null, state: 'ready', goes: 3, go: 1, drawsLeft: 0, brush: false };
  const hudOut = { hint: null, next: null };
  const expo = { height01: 0, runout: 0, crux: false, sec: 0, cruising: false, move: 0, draws: 0 };

  function resetGo() {
    st.lowering = false; st.lowerLeft = 0; st.topT = -1; st.hungAt = -1; st.cruise = false; st.hName = -1;
    st.clipHold = null; st.clipPull = 0; st.clipKey = -1;
    st.cut = true;
    if (rope) { rope.reset(); rope.setHand(null); rope.pull(0); }
  }
  // where the rope runs through a bolt's quickdraw (wall-local): the gate of the draw, or a guess without the rope module
  const boltPos = (i, out) => { if (rope) return rope.gate(i, out); const b = cur.route.bolts[i]; return out.set(b.x, b.y - 0.16, 0.07); };
  const anchorPos = (out) => (rope ? rope.anchorGate(out) : out.set(cur.route.anchor.x, cur.route.anchor.y - 0.1, 0.08));
  const ropeState = { hung: null, clipped: null, top: false };
  let hungTmp = [];
  function syncRope(A, top) {
    if (rope && A) { ropeState.hung = A.hung; ropeState.clipped = A.clipped; ropeState.top = !!top; rope.setState(ropeState); }
    if (A && typeof climber.setDraws === 'function') climber.setDraws(A.drawsLeft);
  }
  function startLowering(fx_, secs) {
    st.lowering = true; st.lowerLeft = secs;
    snd('lower', secs);
  }

  const director = {
    timing(A) {
      if (!cur) return undefined;
      if (A.state === 'clip' && A.clip) {
        const c = A.clip;
        if (c.auto) return null;                       // clipped on the way in a link: nothing to time
        if (tsrc.key !== c.t0) {
          tsrc.key = c.t0; tsrc.t0 = c.t0; tsrc.dp = c.dp; tsrc.w = c.w; tsrc.hand = c.hand;
          boltPos(c.bolt, tsrc.pos);
          tsrc.label = c.high ? t('odHighClip') : t('rhClip'); tsrc.sub = '';
        }
        return tsrc;
      }
      if (A.state === 'flight' && A.flight && A.flight.mv.auto) return null; // links catch themselves
      return undefined;
    },

    choreo(A, CT, cl, simT) {
      if (!cur) return;
      st.clipHold = null; st.clipPull = 0;
      if (cl.mode !== 'climb') return;                 // on the rope: RopeClimber owns the pose
      if (A.state === 'clip' && A.clip) {
        // a draw from the harness onto the hanger, the rope pulled up and into the gate on the click
        const c = A.clip, p = (simT - c.t0) / c.T, i = c.bolt, b = cur.route.bolts[i];
        if (st.clipKey !== c.t0) { st.clipKey = c.t0; st.clipWasHung = !!A.hung[i]; st.clipTook = st.clipHung = false; }
        if (typeof cl.clipPose === 'function' && rope) {
          const r = cl.clipPose(p, { hand: c.hand, bolt: _bolt.set(b.x, b.y, 0.016), gate: rope.gate(i, _v2), hung: st.clipWasHung });
          if (r.took && !st.clipTook) { st.clipTook = true; if (!st.clipWasHung) cl.setDraws(Math.max(0, A.drawsLeft - 1), c.hand); }
          if (r.hung && !st.clipHung) {
            st.clipHung = true;
            if (!st.clipWasHung) { hungTmp.length = 0; for (let k = 0; k < A.hung.length; k++) hungTmp[k] = A.hung[k] || k === i; ropeState.hung = hungTmp; ropeState.clipped = A.clipped; ropeState.top = false; rope.setState(ropeState); }
          }
          if (r.hold) { st.clipHold = c.hand; st.clipPull = r.pull; }
        }
        if (!c.auto) {
          const cueK = simT < c.dp - c.w.good ? 0 : simT <= c.dp ? smooth((simT - c.dp + c.w.good) / c.w.good) : Math.exp(-(simT - c.dp) / 0.12);
          if (c.hand === 'L') CT.flashL = cueK; else CT.flashR = cueK;
        }
        cl.setExpr('focus');
      } else if (A.cruising && A.state !== 'flight') cl.setExpr('calm');
    },

    onEvent(e, f) {
      if (!cur) return false;
      const A = f.attempt;
      switch (e.type) {
        case 'catch':
          if (!e.auto) { snd('setExposure', exposure(A)); return false; }
          // a link move: she climbs it on her own. A soft step, a little chalk, no judgement
          f.puff(crag.gripPos(e.mv.to, _v1), 3, 0.5);
          sfx.footstep();
          return true;
        case 'cruise':
          st.cruise = e.on;
          return true;
        case 'clipReady':
          f.tip('clip', rhud.clipButton, t('odTipClip'));
          return true;
        case 'clipStart':
          if (!e.auto) { if (snd('clipStart', e.T) === undefined) sfx.matchCue(); }
          return true;
        case 'clip': {
          boltPos(e.bolt, _v1);
          syncRope(A);
          if (e.auto) { f.puff(_v1, 3, 0.4); snd('clip', 'good'); return true; }
          f.noteTiming(e.off, e.q);
          if (snd('clip', e.q) === undefined) sfx.feet(e.q);
          const ms = Math.round(e.off * 1000);
          f.popup(_v1, t('odClipped'), Math.abs(ms) < 12 ? '' : ms < 0 ? t('early', -ms) : t('late', ms), e.q === 'ok' ? '#ffb02e' : WHITE, e.q === 'perfect' ? 1.05 : 0.9);
          f.burst(_v1, WHITE, e.q === 'perfect');
          f.costFloat(-e.cost);
          f.vibrate(e.q === 'perfect' ? 16 : 8);
          if (e.q === 'perfect') { f.hitstop(0.05); f.punch(1.6); }
          return true;
        }
        case 'clipMiss':
          syncRope(A);                                  // the draw is back on the harness
          f.noteTiming(e.off, 'miss');
          if (snd('clipMiss') === undefined) sfx.miss('late');
          f.popup(boltPos(e.bolt, _v1), t('odFumble'), t('energyCost', e.cost), BAD, 0.95);
          f.costFloat(-e.cost);
          f.vibrate(30);
          return true;
        case 'clipSkip':
          f.popup(boltPos(e.bolt, _v1), t('odSkipped'), '', SUN, 0.8);
          f.tip('skip', rhud.rail, t('odTipSkip'));
          return true;
        case 'brush':
          f.popup(_v1.copy(climber.S), t('rhBrush'), '', WHITE, 0.85);
          f.puff(_v1, 6, 0.6);
          return true;
        case 'restBudget': case 'shake':
          return false;
        case 'ropeFall': {
          sfx.stopRest();
          st.hungAt = f.simT + e.T;
          if (snd('whip', { dist: e.dist, T: e.T }) === undefined) sfx.fallWhoosh();
          const m = (Math.round(e.dist * 10) / 10).toLocaleString();
          const left = Math.max(0, A.M.maxFalls - A.falls);
          f.toast(e.whip ? t('odWhipper') : t('odFall', m), e.whip ? t('odFall', m) : A.state === 'hung' ? t('odFallsLeft', left) : '', e.whip ? BAD : SUN, 1.7);
          f.shake(e.whip ? 0.09 : 0.05); f.vibrate(e.whip ? [30, 40, 60] : 35);
          climber.setExpr('ouch');
          if (hasRope() && e.bolt >= 0) {
            syncRope(A); rope.setHand(null); rope.pull(0);
            climber.fall('rope', e.reason === 'early' ? _v2.set(0, 0.3, 0) : null,
              ropeSpec(climber.tie, rope.gate(e.bolt, _v1), { dist: e.dist, up: climber.wup, ropeOut: A.ropeOut, stretch: A.M.stretch }));
          }
          f.after(e.T, () => { if (f.attempt === A && A.state === 'hung') { snd('hang', true); f.tip('hung', rhud.lowerButton, t('odTipHung')); } });
          return true;
        }
        case 'backOn':
          snd('backOn', A.moveIdx);
          st.hungAt = -1;
          f.fadeCut(() => { f.place(); if (rope) rope.reset(); syncRope(f.attempt); });
          return true;
        case 'lowered':
          snd('hang', false);
          f.toast(t('odLowered'), e.reason === 'falls' ? t('odLoweredFalls') : '', SUN, 1.6);
          startLowering(f, LOWER_SHOW);
          f.after(e.reason === 'falls' ? LOWER_SHOW + 1.2 : LOWER_SHOW, () => f.endAttempt());
          return true;
        case 'fall':
          // a ground fall: the board's staging does (she drops to the base), with our words
          snd('groundFall');
          f.toast(t('odGround'), t('odGroundSub'), BAD, 1.8);
          return false;
        default:
          return false;
      }
    },

    onTop(e, f) {
      if (!cur) return false;
      const A = f.attempt;
      syncRope(A, true);                                // the rope runs through the chains
      if (snd('anchor', e.style) === undefined) sfx.top(e.flash);
      anchorPos(_v1);
      f.burst(_v1, SUN, true); f.puff(_v1, 14, 1.4); f.flash(0.2); f.vibrate([20, 40, 30]);
      const style = (t('hubStyle')[e.style] || '').toUpperCase();
      f.toast(t('odAnchor'), t('odTopLine', Math.round(A.score).toLocaleString(), style) + (e.skipped > 0 ? ' · ' + t('odBold', e.skipped) : ''), SUN, 2.8);
      st.topT = f.simT;
      if (belayer) belayer.cheer();
      // she clips the chains, takes in the view, then the belayer lowers her
      f.after(2.2, () => {
        if (f.mode !== 'topped') return;
        if (hasRope()) climber.hangOn(rope.anchorGate(_v1), 1.2);
        startLowering(f, LOWER_SHOW);
      });
      f.after(2.2 + LOWER_SHOW, () => { if (f.mode === 'topped') f.endAttempt(); });
      return true;
    },

    camera(mode, c, focus, pos) {
      if (!crag) return false;
      if (mode === 'title' || mode === 'over' || !cur) {
        crag.vista(c.now, pos, focus);
        c.kFocus = 2; c.kPos = 1.6;
        if (st.lastMode !== 'vista') { c.snap = true; st.lastMode = 'vista'; }
        return true;
      }
      if (mode === 'intro') {
        // the crane: from the base to the anchor while the chalk lights up
        const k = clamp((c.simT - cur.introT0) / cur.introDur, 0, 1);
        crag.flyover(k, pos, focus);
        if (st.lastMode !== 'intro') { c.snap = true; st.lastMode = 'intro'; }
        c.kFocus = 3; c.kPos = 2.4;
        return true;
      }
      const cl = c.climber, A = c.attempt, port = c.portrait;
      const onRope = cl.mode === 'hang' || (cl.mode === 'fall' && st.hungAt >= 0);
      // rear three-quarter view: the climb on a third, the open air on the other two
      let yaw = port ? 34 : 38, dist = port ? 4.6 : 4.4, dy = 0.3, thirds = port ? 0.45 : 1.25, ly = 0.1;
      _focus.copy(cl.mode === 'climb' ? cl.S : cl.P);
      if (mode === 'topped') {
        // the half orbit at the anchor that opens the whole view, then the slow way down
        const k = smooth((c.simT - st.topT) / 2.2);
        yaw += (66 - yaw) * k; dist += (5.4 - dist) * k; dy += (2.0 - dy) * k; thirds += ((port ? 0.9 : 2.2) - thirds) * k; ly += (-0.5 - ly) * k;
        c.kPos = 1.8;
      } else if (onRope || st.lowering) {
        yaw = 70; dist = port ? 6.6 : 6.0; dy = 0.5; thirds = 0.4; ly = 0;
        c.kFocus = 6; c.kPos = 3.5;
      } else if (A && cl.mode === 'climb') {
        const nm = A.nextMove && A.nextMove();
        if (nm && mode === 'climb') _focus.lerp(crag.gripPos(nm.to, _v3), 0.35);
        const run = Math.min(6, A.runout || 0);
        dist += 0.28 * run + (st.cruise ? 1.5 : 0);
        c.fov += Math.min(5, run * 0.8);
        if (st.cruise) { dy += 0.5; c.kPos = 1.6; }
      }
      crag.wall.localToWorld(_focus);
      if (cl.mode === 'stand' || cl.mode === 'fall') _focus.y = Math.max(_focus.y, 1.0);
      const a = deg(yaw), s = Math.sin(a), co = Math.cos(a);
      pos.set(_focus.x + s * dist, Math.max(_focus.y + dy, 0.8), _focus.z + co * dist);
      focus.set(_focus.x - co * thirds, _focus.y + ly, _focus.z + s * thirds);
      if (st.lastMode !== 'play' || st.cut) { c.snap = true; st.lastMode = 'play'; st.cut = false; }
      return true;
    },

    hud(A, force, f) {
      if (!cur || f.mode === 'over') return null;
      const R = cur.route, S = cur.session;
      if (force) {
        document.getElementById('hudGrade').textContent = gradeLabel(R.grade);
        document.getElementById('hudAngle').textContent = t('hubMeters', R.length);
        st.hName = -1;
      }
      const h = A ? clamp(A.done && A.state === 'top' ? R.length : A.height, 0, R.length) : 0;
      const hi = Math.round(h);
      if (hi !== st.hName) { st.hName = hi; document.getElementById('hudName').innerHTML = t('odHudName', R.name, hi, R.length); }
      const hs = hudState;
      hs.height = h; hs.goes = S.goes; hs.go = S.attemptNo;
      hs.clipped = A ? A.clipped : null; hs.skipped = A ? A.skipped : null; hs.hung = A ? A.hung : S.hung;
      hs.state = A ? A.state : 'ready';
      hs.fall = A && !A.done ? A.fallIfNow() : null;
      hs.clippable = A && !A.done && f.mode === 'climb' && !A.cruising ? A.clippable() : null;
      hs.drawsLeft = A ? A.drawsLeft : Math.max(0, S.mods.draws - S.hung.filter(Boolean).length);
      hs.brush = !!(A && f.mode === 'climb' && A.M.brush && !A.brushUsed && A.restNow());
      rhud.update(hs);
      hudOut.hint = null; hudOut.next = null;
      if (!A || f.mode !== 'climb') return hudOut;
      expoTick(A);
      if (A.state === 'hung') { hudOut.hint = f.simT >= st.hungAt ? t('odHintHung') : ''; hudOut.next = ''; }
      else if (A.done) { hudOut.hint = ''; hudOut.next = ''; }
      else if (A.state === 'clip') hudOut.hint = A.clip && A.clip.auto ? t('odHintLink') : t('odHintClipping');
      else if (A.cruising) { hudOut.hint = t('odHintLink'); hudOut.next = ''; }
      else if (hs.clippable && (A.state === 'hang' || A.state === 'ready' || A.state === 'rest')) hudOut.hint = t('odHintClip');
      else if (A.state === 'rest' || A.state === 'hang') {
        const r = A.restAtStance[A.stanceIdx];
        if (hs.brush) hudOut.hint = t('odHintBrush');
        else if (r && r.kind === 'ledge' && A.restNow()) hudOut.hint = t('odHintLedge');
        else if (r && r.kind === 'kneebar') hudOut.hint = A.M.kneebar ? (A.restNow() ? t('odHintKneebar') : null) : t('odHintKneebarNo');
        else if (A.runout >= 2.5 && A.state === 'hang') hudOut.hint = t('odHintRunout', Math.round(A.runout));
      }
      if (hs.brush) f.tip('brush', rhud.brushButton, t('odTipBrush'));
      return hudOut;
    },

    update(dt, simT, f) {
      if (!crag) return;
      const cl = climber, hidden = cl.mode === 'hidden';
      if (!hidden) crag.setFocus(cl.mode === 'climb' ? cl.S : cl.P);
      if (!cur) return;
      if (st.lowering && dt > 0) {
        st.lowerLeft -= dt;
        if (cl.mode === 'hang' && typeof cl.lowerBy === 'function') cl.lowerBy(LOWER_SPEED * dt);
      }
      if (rope && !hidden) {
        if (st.clipHold) { rope.setHand(st.clipHold === 'L' ? cl.J.hL : cl.J.hR); rope.pull(st.clipPull); }
        else { rope.setHand(null); rope.pull(0); }
        belayer.update(dt, simT, crag.angle, cl.J.head);
        rope.update(dt, cl.g);
      }
    },

    onPress(tt, f) {
      if (!cur) return false;
      if (st.lowering) return true;                    // on the way down: nothing to tap
      const A = f.attempt;
      if (f.mode === 'climb' && A && A.state === 'hung' && f.simT < st.hungAt) return true; // still swinging
      return false;
    },

    over(session, f) {
      if (!cur || session !== cur.session) return false;
      const result = session.result, row = cur.row, last = session.attempt;
      // the card counts the clips of the last go (the tally adds every go up)
      if (last && last.clipped) result.clips = last.clipped.filter(Boolean).length;
      let news = [];
      try { const r = applyRouteVisit(save, result, dayKey(), routeOf); save = r.save; news = r.news; store(); } catch (e) { console.warn('[outdoor] visit not saved: ' + e.message); }
      // the cruxes she fell in can be trained on the board (a clean top has nothing left to train)
      const canTrain = result.clean ? [] : result.cruxFalls.slice(0, 2);
      rhud.show(false);
      climber.hide(); gearOff();
      cur = null; st.lastMode = '';
      hubMusic();
      hub.show('result', { result, news, route: row, canTrain });
      return true;
    },
  };

  function exposure(A) {
    const R = cur.route, sec = A.secIdx;
    expo.height01 = clamp(A.height / R.length, 0, 1); expo.runout = A.runout; expo.sec = sec;
    expo.crux = !!R.secs[sec].crux; expo.cruising = !!A.cruising; expo.move = A.moveIdx; expo.draws = A.drawsLeft;
    return expo;
  }
  let expoAt = 0;
  function expoTick(A) { const now = performance.now(); if (now - expoAt < 200) return; expoAt = now; snd('setExposure', exposure(A)); }

  // words of a retry on rock (game.js endAttempt asks): what ended the go, and which go is next
  function retryToast(prev, session) {
    resetGo();
    fx.toast(t('odCardHead', session.attemptNo, session.goes), '', SUN, 1.3);
  }
  // the card of the flyover (game.js showCard asks)
  function cardHtml(session) {
    const R = session.route;
    return `<div class="card-in"><div class="n">${session.firstEver && session.attemptNo === 1 ? t('odCardFirst') : t('odCardHead', session.attemptNo, session.goes)}</div>`
      + `<div class="t">${R.name}</div><div class="s">${gradeLabel(R.grade)} <span>${t('odCardSub', R.length, R.angle, R.bolts.length)}</span></div>`
      + `<div class="tap">${t('tapToStart')}</div></div>`;
  }

  return {
    hub, rhud, showHub, startRoute, startProject, boardOver, retryToast, cardHtml, resetGo,
    leaveHub() { hub.show(null); },
    get save() { return save; }, set save(s) { save = s; store(); hub.refresh(); },
    get crag() { return crag; }, get rope() { return rope; }, get belayer() { return belayer; }, get visit() { return cur; },
    derive: D, GEAR,
  };
}
