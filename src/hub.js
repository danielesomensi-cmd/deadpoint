// DEADPOINT: Open Air — every screen outside the climb (the BOARD | CRAG dock, the topo, the rack,
// the result) and the HUD of a route (rail, CLIP, LOWER, BRUSH). DOM + CSS only: no three, no rules.
// Contract: docs/OUTDOOR_TECH.md §2.10. Everything is built inside the `root` it is given and
// nothing outside it is edited; while the hub is up, <html> carries `data-hub` (board | crag | rack |
// result), `data-hub-projects` and `data-hub-fit` so hub.css can make the title screen leave room
// for the dock (see the "host" block there).
//
// Two accents tell the two halves of the game apart: LED cyan for what lives on the board, the sun
// colour of the crags (GDD §6) for what lives on rock.
import './hub.css';
import './i18n-outdoor.js';
import { t, fmtLocale } from './i18n.js';
import { gradeLabel } from './logic.js';
import { CRAGS, ROUTE_TABLE, routeRow, ropeNeed, GEAR_SLOTS, DRAWS_MIN, DRAWS_MAX, DEFAULT_LOADOUT } from './shapes.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// derive() hands out Sets; be kind to arrays too (fixtures, JSON)
const has = (coll, id) => !!coll && (typeof coll.has === 'function' ? coll.has(id) : Array.isArray(coll) && coll.includes(id));
const fmt1 = (v) => (Math.round(v * 10) / 10).toLocaleString(fmtLocale, { maximumFractionDigits: 1 });
const fmt0 = (v) => Math.round(v).toLocaleString(fmtLocale);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const STARTER = new Set([DEFAULT_LOADOUT.shoes, DEFAULT_LOADOUT.rope, DEFAULT_LOADOUT.chalk]);
const SLOT_ORDER = ['shoes', 'rope', 'draws', 'chalk', 'extra'];
const G_POWER = 3, G_SIRENA = 5, G_TALONS = 5; // grade indices the copy quotes (6a+, 6c+): GDD §3-§5
const WHIP = 6;                                 // metres: a rope fall this long is a whipper (GDD §2, ROUTE_TUNE.whip)

// ---------- icons (stroke = currentColor, same hand as the SHAKE and main-button glyphs) ----------
const I = {
  board: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 3.5h11l-2.6 17H4.6z"/><circle class="f" cx="10.4" cy="8.4" r="1.25"/><circle class="f" cx="13.7" cy="12.4" r="1.25"/><circle class="f" cx="9" cy="16" r="1.25"/></svg>',
  crag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 20.5 8.2 8l2.6 4 3.4-8 7.3 16.5z"/><path d="m10.8 12 2.4 3.4"/><circle cx="19.2" cy="5.6" r="1.9"/></svg>',
  lock: '<svg class="hub-ic-lock" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5 7.5 12l7 7"/></svg>',
  chev: '<svg class="hub-ic-chev" viewBox="0 0 12 16" aria-hidden="true"><path d="m3.5 2.5 5 5.5-5 5.5"/></svg>',
  minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12"/></svg>',
  check: '<svg class="hub-ic-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3.2L13 4.8"/></svg>',
  warn: '<svg class="hub-ic-warn" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.6 13.6H1.4z"/><path d="M8 6.6v3.2M8 11.6v.2"/></svg>',
  flame: '<svg class="hub-ic-warm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8c.4 2.6 3.6 3.9 3.6 7.4A3.6 3.6 0 0 1 8 13.9a3.6 3.6 0 0 1-3.6-4.7c.4.9 1 1.3 1.7 1.4C5.6 7.6 7.6 5.6 8 1.8z"/></svg>',
  // a quickdraw: bolt-side carabiner, dogbone, rope-side carabiner with the rope running through it
  draw: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9.2" y="2.2" width="5.6" height="6.6" rx="2.6"/><path d="M12 8.8v4.4"/><rect x="8.4" y="13.2" width="7.2" height="8" rx="3.2"/><path class="w" d="M2.5 19.6c3.2-2.6 6-2.9 9.5-1.9s6.2.4 9.5-2.5"/></svg>',
  lower: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v14M6.5 12.5 12 18l5.5-5.5"/></svg>',
  brush: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15.5 14.5 5a2.1 2.1 0 0 1 3 0l1.5 1.5a2.1 2.1 0 0 1 0 3L8.5 20z"/><path d="m6.2 13.3 4.5 4.5M4 15.5 2.6 20l1.4 1.4L8.5 20"/></svg>',
  // news kinds
  gear: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.4" y="1.6" width="7.2" height="12.8" rx="3.6"/><path d="M4.4 6.2h7.2"/></svg>',
  route: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 14.5 7.2 9 6 6l3-4.5"/><path d="M9 1.5h3.4"/></svg>',
  cragS: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 13.5 5.4 5l1.9 2.8L9.5 2.5l5 11z"/></svg>',
  tick: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m2.8 8.6 3.3 3.3 7.1-7.4"/></svg>',
  project: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2h7.5l-1.8 12H3z"/><circle class="f" cx="8.2" cy="8" r="1.1"/></svg>',
  pip: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="f" cx="8" cy="8" r="3.2"/></svg>',
};

const pipsHtml = (n, max = 3) => { let s = ''; for (let i = 0; i < max; i++) s += `<i${i < n ? ' class="on"' : ''}></i>`; return s; };
const specHtml = (row) => `<span>${t('hubMeters', row.length)}</span><span>${row.angle}°</span><span>${t('hubBolts', row.bolts)}</span>`;

// Side profile of a route, drawn to scale (the tallest route fills the box): the wall leans over
// the air side by its real angle, a tick per bolt, the line is bright up to the high point and the
// anchor is inked in the best style. It is what the numbers of the row look like.
const PROF = { w: 40, h: 56, ground: 53, top: 48, maxLen: 31 };
function profileSvg(row, rec, locked) {
  const k = PROF.top / PROF.maxLen, H = row.length * k, tan = Math.tan((row.angle * Math.PI) / 180);
  const xb = 33, yb = PROF.ground, at = (m) => [xb - tan * m * k, yb - m * k];
  const [xt, yt] = at(row.length);
  const high = rec ? clamp(rec.high || 0, 0, row.length) : 0, topped = !!rec && rec.tops > 0;
  const [xh, yh] = at(topped ? row.length : high);
  const y0 = Math.min(2.8, row.length * 0.4), y1 = Math.max(y0, row.length - 1.6);
  let bolts = '';
  for (let i = 0; i < row.bolts; i++) {
    const m = row.bolts === 1 ? y0 : y0 + ((y1 - y0) * i) / (row.bolts - 1), [bx, by] = at(m);
    bolts += `<path class="b${!locked && (topped || m <= high) ? ' on' : ''}" d="M${(bx - 4.5).toFixed(1)} ${by.toFixed(1)}h4.5"/>`;
  }
  const f = (v) => v.toFixed(1);
  return `<svg class="hub-prof${locked ? ' is-locked' : ''}" viewBox="0 0 ${PROF.w} ${PROF.h}" aria-hidden="true">`
    + `<path class="rock" d="M${xb} ${yb}L${f(xt)} ${f(yt)}L${PROF.w} ${f(Math.max(0, yt - 3))}V${yb}z"/>`
    + `<path class="g" d="M1 ${yb}h${PROF.w - 2}"/>`
    + `<path class="l" d="M${xb} ${yb}L${f(xt)} ${f(yt)}"/>`
    + (high > 0 || topped ? `<path class="l on" d="M${xb} ${yb}L${f(xh)} ${f(yh)}"/>` : '')
    + bolts
    + `<circle class="a${topped ? ' on ' + rec.best : ''}" cx="${f(xt)}" cy="${f(yt)}" r="2.6"/>`
    + (!topped && high > 0 ? `<circle class="hp" cx="${f(xh)}" cy="${f(yh)}" r="1.9"/>` : '')
    + '</svg>';
}

// ======================================================================================
//  mountHub
// ======================================================================================
// api = { getSave(), derive(save), gearMods(loadout, routeId) -> readouts, setLoadout(loadout),
//         onTab(tab), onCrag(cragId), onStartRoute(routeId, loadout), onReplica(routeId, sec),
//         onStartProject(routeId, sec), sfx: { ui(), gear(id) } }
// Optional extras the hub uses when they are there (see docs/OUTDOOR_TECH.md Amendments):
//   recommend(routeId) -> Loadout   the RECOMMENDED rack (gear.js recommend); else a built-in rule
//   onScreen(screen, data)          every time the hub changes screen (camera, music)
export function mountHub(root, api) {
  const html = document.documentElement;
  const hub = el('div', 'hub');
  hub.hidden = true;
  hub.innerHTML = '<div class="hub-scrim" aria-hidden="true"></div>'
    + '<section class="hub-screen hub-topo" hidden></section>'
    + '<section class="hub-screen hub-rack" hidden></section>'
    + '<section class="hub-screen hub-result" hidden></section>'
    + '<nav class="hub-dock" hidden><div class="hub-projects" hidden></div><div class="hub-tabs" role="tablist"></div></nav>';
  root.appendChild(hub);
  const topoEl = hub.querySelector('.hub-topo'), rackEl = hub.querySelector('.hub-rack'), resultEl = hub.querySelector('.hub-result');
  const dockEl = hub.querySelector('.hub-dock'), projEl = hub.querySelector('.hub-projects'), tabsEl = hub.querySelector('.hub-tabs');

  let visible = false, tab = 'board', screen = null;
  let save = null, D = null;      // last getSave() / derive(save)
  let cragId = CRAGS[0].id;       // the crag the topo shows (a locked one can be looked at, not climbed)
  let rack = null;                // { row, lo, rec, focus } while the rack is open
  let res = null;                 // data of show('result')
  let busy = 0;                   // a start callback was fired: ignore taps until the host answers

  const sfx = (name, arg) => { try { const s = api.sfx; if (s && typeof s[name] === 'function') s[name](arg); } catch (e) { /* sound is optional */ } };
  const call = (name, ...args) => { if (typeof api[name] === 'function') return api[name](...args); return undefined; };
  const owns = (id) => id === null || STARTER.has(id) || has(D && D.gear, id);
  const routeOpen = (id) => has(D && D.routes, id);
  const cragOpen = (id) => has(D && D.crags, id);
  const recOf = (id) => (save && save.routes && save.routes[id]) || null;
  const cragOf = (id) => CRAGS.find((c) => c.id === id) || CRAGS[0];

  function pull() {
    save = call('getSave') || {};
    D = call('derive', save) || {};
    if (!CRAGS.some((c) => c.id === cragId)) cragId = CRAGS[0].id;
  }
  function sanitize(lo) {
    const src = lo && typeof lo === 'object' ? lo : {}, out = {};
    for (const slot of Object.keys(GEAR_SLOTS)) {
      const id = src[slot] === undefined ? DEFAULT_LOADOUT[slot] : src[slot];
      out[slot] = GEAR_SLOTS[slot].includes(id) && owns(id) ? id : DEFAULT_LOADOUT[slot];
    }
    const d = Math.round(Number(src.draws));
    out.draws = Number.isFinite(d) ? clamp(d, DRAWS_MIN, DRAWS_MAX) : DEFAULT_LOADOUT.draws;
    return out;
  }
  const readouts = (lo, routeId) => call('gearMods', lo, routeId) || {};
  const ropeShort = (lo, routeId) => { const w = readouts(lo, routeId).warnings; return Array.isArray(w) && w.includes('ropeShort'); };
  // RECOMMENDED: the host's rule (gear.js) when it gives one, else the same idea in small: shoes for
  // the angle, the rope that reaches, a draw per bolt, the kneepad where there are kneebars
  function recommendFor(row) {
    const given = call('recommend', row.id);
    if (given && typeof given === 'object') return sanitize(given);
    const lo = { ...DEFAULT_LOADOUT, draws: clamp(row.bolts, DRAWS_MIN, DRAWS_MAX) };
    if (row.angle <= 10 && owns('flats')) lo.shoes = 'flats';
    else if (row.angle >= 20 && owns('talons')) lo.shoes = 'talons';
    if (ropeShort(lo, row.id)) for (const id of GEAR_SLOTS.rope) if (owns(id) && !ropeShort({ ...lo, rope: id }, row.id)) { lo.rope = id; break; }
    lo.extra = row.kneebars > 0 && owns('kneepad') ? 'kneepad' : owns('stickclip') ? 'stickclip' : owns('brush') ? 'brush' : null;
    return lo;
  }
  const sameLo = (a, b) => !!a && !!b && SLOT_ORDER.every((k) => a[k] === b[k]);

  // ---------- <html> hooks for the host page (the title screen makes room for the dock) ----------
  let fitRaf = 0;
  function hostAttrs() {
    if (!visible) { delete html.dataset.hub; delete html.dataset.hubProjects; delete html.dataset.hubFit; return; }
    html.dataset.hub = screen || 'board';
    if (screen === null && !projEl.hidden) html.dataset.hubProjects = '1'; else delete html.dataset.hubProjects;
    if (screen === null) { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(fitTitle); fitTitle(); } else delete html.dataset.hubFit;
  }
  // The title screen is taller than most phones once the dock is under it. Rather than let its logo
  // slide off the top, drop its fine print one step at a time until it fits (hub.css hides
  // `.how small`, the legend, the lede, the how-to list at levels 1-4). Measured, so it adapts to
  // the language, the fonts that loaded and whatever the title becomes; no-op without a #title.
  function fitTitle() {
    if (!visible || screen !== null) return;
    const title = document.getElementById('title'), inner = title && title.querySelector('.screen-inner');
    if (!title || !inner || title.hidden || !title.clientHeight) return;
    const cs = getComputedStyle(title), room = title.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    let lvl = '';
    html.dataset.hubFit = lvl;
    for (let i = 1; i <= 4 && inner.offsetHeight > room + 0.5; i++) { lvl += (lvl ? ' ' : '') + i; html.dataset.hubFit = lvl; }
  }
  const titleEl = document.getElementById('title');
  let ro = null;
  if (titleEl && typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => fitTitle()); ro.observe(titleEl); }
  const onResize = () => fitTitle();
  window.addEventListener('resize', onResize);

  // ---------- dock: BOARD | CRAG, and on BOARD the Projects row ----------
  function renderDock() {
    const fresh = !save || !save.routes || Object.keys(save.routes).length === 0; // never been on rock
    tabsEl.setAttribute('aria-label', t('hubTabsAria'));
    tabsEl.innerHTML = ['board', 'crag'].map((id) => `<button type="button" role="tab" class="hub-tab hub-tab--${id}" data-act="tab" data-tab="${id}" aria-selected="${tab === id}">`
      + `${I[id]}<span>${t(id === 'board' ? 'hubTabBoard' : 'hubTabCrag')}</span>`
      + (id === 'crag' && fresh && tab !== 'crag' ? `<em>${t('hubTabNew')}</em>` : '') + '</button>').join('');
    const projects = tab === 'board' && D && Array.isArray(D.projects) ? D.projects.filter((p) => p && routeRow(p.routeId)) : [];
    projEl.hidden = projects.length === 0;
    if (!projects.length) { projEl.innerHTML = ''; return; }
    // two cruxes of one route are told apart by a number, in the order of their sections
    const perRoute = {};
    for (const p of projects) (perRoute[p.routeId] = perRoute[p.routeId] || []).push(p.sec);
    for (const k in perRoute) perRoute[k].sort((a, b) => a - b);
    projEl.innerHTML = `<div class="hub-projects-row" role="group" aria-label="${esc(t('hubProjectsAria'))}"><span class="hub-projects-label">${t('hubProjects')}</span>`
      + projects.map((p) => {
        const row = routeRow(p.routeId), secs = perRoute[p.routeId];
        const name = t('hubProjectName', row.name, secs.length > 1 ? secs.indexOf(p.sec) + 1 : 0), g = gradeLabel(p.grade), pips = clamp(p.pips | 0, 0, 3);
        return `<button type="button" class="hub-project" data-act="project" data-id="${esc(p.routeId)}" data-sec="${p.sec}" aria-label="${esc(t('hubProjectAria', name, g, pips))}">`
          + `<span class="hub-project-name">${esc(name)}</span><span class="hub-project-grade">${g}</span>`
          + `<span class="hub-project-beta">${t('hubBeta')}<span class="hub-pips">${pipsHtml(pips)}</span></span></button>`;
      }).join('') + '</div>';
  }

  // ---------- topo ----------
  const toppedIn = (crag) => crag.routes.filter((id) => { const r = recOf(id); return r && r.tops > 0; }).length;
  function lockNote(crag) {
    const f = t('hubCragLock')[crag.id];
    return f ? f(toppedIn(CRAGS[0]), gradeLabel(G_SIRENA)) : '';
  }
  function renderTopo() {
    const crag = cragOf(cragId), open = cragOpen(crag.id);
    let h = `<div class="hub-col"><div class="hub-crags" role="tablist" aria-label="${esc(t('hubCragsAria'))}">`;
    for (const c of CRAGS) {
      const o = cragOpen(c.id), short = t('hubCragLockShort')[c.id];
      const sub = o ? `${t('hubRock')[c.rock] || c.rock} <span>${t('hubCragTopped', toppedIn(c), c.routes.length)}</span>` : (short ? esc(short(gradeLabel(G_SIRENA))) : '');
      h += `<button type="button" role="tab" class="hub-crag${o ? '' : ' is-locked'}" data-act="crag" data-id="${c.id}" aria-selected="${c.id === crag.id}">`
        + `<b>${o ? '' : I.lock}${esc(c.name)}</b><small>${sub}</small></button>`;
    }
    h += '</div>';
    h += `<div class="hub-table"><p class="hub-cragline${open ? '' : ' is-locked'}">${open ? esc(t('hubCragLine')[crag.id] || '') : I.lock + '<span>' + esc(lockNote(crag)) + '</span>'}</p>`;
    h += `<ol class="hub-routes" aria-label="${esc(t('hubTopoAria'))}">`;
    crag.routes.forEach((id, i) => {
      const row = routeRow(id); if (!row) return;
      const rec = recOf(id), ok = open && routeOpen(id), g = gradeLabel(row.grade);
      let log = '';
      if (!ok) {
        const prev = i > 0 ? routeRow(crag.routes[i - 1]) : null;
        log = `<span class="hub-why">${I.lock}${esc(!open || !prev ? t('hubRouteLockedCrag') : t('hubRouteLocked', prev.name))}</span>`;
      } else {
        if (rec && rec.best && rec.best !== 'none') log += `<span class="hub-stamp hub-stamp--${rec.best}">${t('hubStyle')[rec.best]}</span>`;
        else if (rec && rec.high > 0) log += `<span class="hub-high">${t('hubHigh', fmt0(rec.high))}</span>`;
        const beta = rec && rec.beta ? Object.keys(rec.beta).map(Number).sort((a, b) => a - b).map((s) => clamp(rec.beta[s] | 0, 0, 3)).filter((n) => n > 0) : [];
        if (beta.length) log += `<span class="hub-betaline" aria-label="${esc(beta.map((n) => t('hubBetaAria', n)).join(', '))}">${t('hubBeta')}${beta.map((n) => `<span class="hub-pips">${pipsHtml(n)}</span>`).join('')}</span>`;
        // the rope gate shows on the topo too, before the rack explains it
        const need = GEAR_SLOTS.rope.find((rp) => !ropeShort({ ...DEFAULT_LOADOUT, rope: rp }, id));
        if (need && need !== GEAR_SLOTS.rope[0] && !GEAR_SLOTS.rope.some((rp) => owns(rp) && !ropeShort({ ...DEFAULT_LOADOUT, rope: rp }, id))) {
          log += `<span class="hub-need">${I.warn}${esc(t('hubNeedsRope', t('rkGear')[need]))}</span>`;
        }
      }
      h += `<li><button type="button" class="hub-route${ok ? '' : ' is-locked'}" data-act="route" data-id="${id}"${ok ? '' : ' aria-disabled="true"'} `
        + `aria-label="${esc(t('hubRouteAria', row.name, g, row.length, row.angle, row.bolts) + (ok ? '' : '. ' + t('hubLockedAria')))}">`
        + profileSvg(row, ok ? rec : null, !ok)
        + `<span class="hub-route-main"><span class="hub-route-name">${esc(row.name)}</span>`
        + `<span class="hub-spec">${specHtml(row)}</span>${log ? `<span class="hub-route-log">${log}</span>` : ''}</span>`
        + `<span class="hub-route-grade">${g}</span>${ok ? I.chev : ''}</button></li>`;
    });
    h += '</ol></div></div>';
    topoEl.innerHTML = h;
  }

  // ---------- rack ----------
  const gearName = (id) => t('rkGear')[id === null ? 'none' : id];
  const tagOf = (id) => t('rkTag')[id === null ? 'none' : id] || '';
  function earnArgs(id) {
    const fit = (save && save.fit) || {};
    if (id === 'talons') return [gradeLabel(G_TALONS)];
    if (id === 'feather') return [fmt0(fit.meters || 0)];
    if (id === 'liquid') return [fit.boardSends || 0];
    if (id === 'brush') { let n = 0; for (const k in (save && save.routes) || {}) for (const s in save.routes[k].replicaSends || {}) n += save.routes[k].replicaSends[s] || 0; return [n]; }
    return [];
  }
  const earnShort = (id) => { const f = t('rkEarnShort')[id]; return f ? f(...earnArgs(id)) : ''; };
  const earnLong = (id) => { const f = t('rkEarn')[id]; return f ? f(...earnArgs(id)) : ''; };

  function segHtml(slot) {
    const ids = GEAR_SLOTS[slot];
    return `<div class="hub-slot" data-slot="${slot}"><div class="seg-label" id="hub-l-${slot}">${t('rkSlot')[slot]}</div>`
      + `<div class="seg hub-seg" data-n="${ids.length}" role="group" aria-labelledby="hub-l-${slot}">`
      + ids.map((id) => {
        const key = id === null ? 'none' : id, locked = !owns(id), name = gearName(id);
        return `<button type="button" data-act="gear" data-slot="${slot}" data-id="${key}" aria-pressed="false"`
          + (locked ? ` class="is-locked" aria-disabled="true" aria-label="${esc(t('rkLockedAria', name, earnLong(id)))}"` : '') + '>'
          + `<span class="hub-seg-name">${esc(name)}</span><small>${locked ? I.lock + esc(earnShort(id)) : esc(tagOf(id))}</small></button>`;
      }).join('') + '</div></div>';
  }
  function renderRack() {
    const row = rack.row;
    rackEl.setAttribute('aria-label', t('rkAria', row.name));
    rackEl.innerHTML = '<div class="hub-col">'
      + `<header class="hub-head"><div class="hub-head-main"><div class="eyebrow">${t('rkEyebrow')}</div>`
      + `<h2 class="hub-title">${esc(row.name)}</h2><div class="hub-spec">${specHtml(row)}</div></div>`
      + `<div class="hub-head-grade">${gradeLabel(row.grade)}</div></header>`
      + '<div class="hub-scroll">'
      + segHtml('shoes')
      + `<div class="hub-pair">${segHtml('rope')}`
      + `<div class="hub-slot" data-slot="draws"><div class="seg-label" id="hub-l-draws">${t('rkSlot').draws}</div>`
      + `<div class="hub-step" role="group" aria-labelledby="hub-l-draws"><button type="button" data-act="draws" data-d="-1" aria-label="${esc(t('rkFewer'))}">${I.minus}</button>`
      + `<button type="button" class="hub-step-val" data-act="inspect" data-what="draws"><b></b><small>${t('rkDrawsOf', row.bolts)}</small></button>`
      + `<button type="button" data-act="draws" data-d="1" aria-label="${esc(t('rkMore'))}">${I.plus}</button></div></div></div>`
      + segHtml('chalk') + segHtml('extra')
      + '<div class="hub-inspect" aria-live="polite"></div>'
      + '</div>'
      + '<footer class="hub-foot">'
      + '<div class="stats hub-readouts" aria-live="polite">'
      + `<div class="stat" data-ro="weight"><div class="k">${t('rkWeight')}</div><div class="v"></div><small></small></div>`
      + `<div class="stat" data-ro="worst"><div class="k">${t('rkWorst')}</div><div class="v"></div><small></small></div>`
      + `<div class="stat" data-ro="rests"><div class="k">${t('rkRests')}</div><div class="v"></div><small></small></div></div>`
      + '<ul class="hub-warns" role="status"></ul>'
      + '<div class="hub-fit">'
      + `<button type="button" class="hub-warm" data-act="inspect" data-what="warm"></button>`
      + `<button type="button" class="hub-meter" data-act="inspect" data-what="power"></button>`
      + `<button type="button" class="hub-meter" data-act="inspect" data-what="endurance"></button></div>`
      + '<div class="hub-actions">'
      + `<button type="button" class="btn ghost hub-btn-back" data-act="topo" aria-label="${esc(t('rkBackAria'))}">${I.back}</button>`
      + `<button type="button" class="btn ghost hub-btn-rec" data-act="recommend" aria-label="${esc(t('rkRecommendedAria'))}" aria-pressed="false">${I.check}<span>${t('rkRecommended')}</span></button>`
      + `<button type="button" class="btn hub-btn-go" data-act="climb"></button></div>`
      + '</footer></div>';
    updateRack(true);
  }
  const meterHtml = (label, n) => `<span class="k">${label}<b>${n}</b></span><span class="hub-bar" aria-hidden="true">${pipsHtml(n, 10)}</span>`;
  function updateRack(first) {
    const { row, lo, rec } = rack, R = readouts(lo, row.id), warns = Array.isArray(R.warnings) ? R.warnings : [];
    // slots
    for (const b of rackEl.querySelectorAll('[data-act="gear"]')) {
      const slot = b.dataset.slot, id = b.dataset.id === 'none' ? null : b.dataset.id;
      b.setAttribute('aria-pressed', String(lo[slot] === id));
      b.classList.toggle('is-rec', rec[slot] === id && owns(id) && lo[slot] !== id);
    }
    const sv = rackEl.querySelector('.hub-step-val');
    sv.querySelector('b').textContent = lo.draws;
    sv.setAttribute('aria-label', t('rkDrawsAria', lo.draws, row.bolts));
    sv.classList.toggle('is-short', lo.draws < row.bolts);
    for (const b of rackEl.querySelectorAll('[data-act="draws"]')) {
      const off = +b.dataset.d < 0 ? lo.draws <= DRAWS_MIN : lo.draws >= DRAWS_MAX;
      b.setAttribute('aria-disabled', String(off)); b.classList.toggle('is-off', off);
    }
    // readouts (a changed number pops once)
    const set = (key, v, sub, cls) => {
      const box = rackEl.querySelector(`[data-ro="${key}"]`), ve = box.querySelector('.v'), se = box.querySelector('small');
      if (ve.textContent !== v) {
        ve.textContent = v;
        if (!first) { box.classList.remove('is-pop'); void box.offsetWidth; box.classList.add('is-pop'); }
      }
      if (se.textContent !== sub) se.textContent = sub;
      box.className = 'stat' + (cls ? ' ' + cls : '') + (box.classList.contains('is-pop') ? ' is-pop' : '');
    };
    const kg = Number(R.weightKg) || 0, eff = Math.round(Number(R.effortPct) || 0), worst = Number(R.worstFall) || 0;
    set('weight', t('rkKg', fmt1(kg)), t('rkEffort', eff), eff > 0 ? '' : 'is-good');
    const gz = Number(R.groundZone), pre = lo.extra === 'stickclip';
    // the word says what the fall is (6 m and more: a whipper); the red says this rack made it longer
    // than the route asks for (most routes have a whipper in them even with a draw on every bolt)
    const base = Number(readouts({ ...lo, draws: DRAWS_MAX }, row.id).worstFall) || 0;
    set('worst', t('hubMeters', fmt1(worst)), worst >= WHIP ? t('rkWorstSub').whipper : pre ? t('rkWorstSub').pre : gz > 0 ? t('rkWorstSub').ground(fmt1(gz)) : '', worst > base + 0.05 ? 'is-bad' : '');
    const ru = R.restsUsable | 0, rt = R.restsTotal | 0;
    set('rests', `${ru}/${rt}`, rt === 0 ? t('rkRestsSub').none : ru < rt ? t('rkRestsSub').pad : t('rkRestsSub').all, ru < rt ? 'is-warn' : '');
    // warnings: the rope gate blocks the go, the others are choices
    const bare = Number.isFinite(R.bareBolts) ? R.bareBolts : Math.max(0, row.bolts - lo.draws);
    const blocked = warns.includes('ropeShort');
    let w = '';
    if (blocked) w += `<li class="is-block">${I.warn}<span>${esc(t('rkWarn').ropeShort(ropeNeed(row.length)))}</span></li>`;
    if (warns.includes('fewDraws') && bare > 0) w += `<li>${I.warn}<span>${esc(t('rkWarn').fewDraws(bare))}</span></li>`;
    if (warns.includes('noKneepad')) w += `<li>${I.warn}<span>${esc(t('rkWarn').noKneepad(row.kneebars || 1))}</span></li>`;
    const wl = rackEl.querySelector('.hub-warns');
    if (wl.innerHTML !== w) wl.innerHTML = w;
    wl.hidden = !w;
    rackEl.querySelector('[data-slot="rope"]').classList.toggle('is-block', blocked);
    // fitness: what the board (and the metres) gave her
    const warm = !!(D && D.warm), pw = clamp(Math.round((D && D.power) || 0), 0, 10), en = clamp(Math.round((D && D.endurance) || 0), 0, 10);
    const we = rackEl.querySelector('.hub-warm'), [pe, ee] = rackEl.querySelectorAll('.hub-meter');
    we.className = 'hub-warm' + (warm ? ' is-on' : '');
    we.innerHTML = `${I.flame}<span>${t(warm ? 'rkWarmOn' : 'rkWarmOff')}</span>`;
    pe.innerHTML = meterHtml(t('rkPower'), pw); pe.setAttribute('aria-label', t('rkFitAria', t('rkPower'), pw));
    ee.innerHTML = meterHtml(t('rkEndurance'), en); ee.setAttribute('aria-label', t('rkFitAria', t('rkEndurance'), en));
    // actions
    const isRec = sameLo(lo, rec), rb = rackEl.querySelector('.hub-btn-rec'), go = rackEl.querySelector('.hub-btn-go');
    rb.setAttribute('aria-pressed', String(isRec));
    go.textContent = blocked ? t('rkBlocked') : t('rkClimb');
    go.classList.toggle('is-blocked', blocked);
    go.setAttribute('aria-disabled', String(blocked));
    inspect();
  }
  // the inspector: one place that says what the thing you just touched does (or how it is earned)
  function inspect() {
    const box = rackEl.querySelector('.hub-inspect'), f = rack.focus;
    let h;
    if (!f) h = `<p class="hub-ins-t"><b>${esc(rack.row.name)}</b></p><p>${esc(t('hubRouteChar')[rack.row.id] || '')}</p>`;
    else if (f.what === 'warm') h = `<p>${esc(t(D && D.warm ? 'rkWarmOnFx' : 'rkWarmOffFx'))}</p>`;
    else if (f.what === 'power') h = `<p>${esc(t('rkPowerFx', clamp(Math.round((D && D.power) || 0), 0, 10), gradeLabel(G_POWER)))}</p>`;
    else if (f.what === 'endurance') h = `<p>${esc(t('rkEnduranceFx', clamp(Math.round((D && D.endurance) || 0), 0, 10)))}</p>`;
    else {
      const key = f.what === 'draws' ? 'draws' : f.id === null ? 'none' : f.id, locked = f.what === 'gear' && !owns(f.id);
      const fx = t('rkFx')[key], off = t('rkOff')[key];
      const isRec = f.what === 'gear' && rack.rec[f.slot] === f.id && !locked;
      h = `<p class="hub-ins-t"><b>${esc(t('rkGear')[key])}</b>`
        + (locked ? `<span class="hub-tag is-locked">${I.lock}${t('rkNotYet')}</span>` : isRec ? `<span class="hub-tag is-rec">${t('rkBest')}</span>` : '') + '</p>'
        + (fx ? `<p class="hub-ins-fx">${esc(fx)}</p>` : '') + (off ? `<p class="hub-ins-off">${esc(off)}</p>` : '')
        + (locked ? `<p class="hub-ins-earn">${esc(earnLong(f.id))}</p>` : '');
    }
    if (box.innerHTML !== h) box.innerHTML = h;
  }
  function openRack(routeId) {
    const row = routeRow(routeId);
    if (!row || !routeOpen(routeId)) return false;
    const c = cragOf(row.crag);
    if (c.id !== cragId) cragId = c.id;
    rack = { row, lo: sanitize(save && save.loadout), rec: null, focus: null };
    rack.rec = recommendFor(row);
    renderRack();
    return true;
  }
  function setLo(next) {
    rack.lo = next;
    call('setLoadout', { ...next });
    updateRack(false);
  }

  // ---------- result ----------
  function renderResult() {
    const r = (res && res.result) || {}, row = (res && res.route) || routeRow(r.routeId) || ROUTE_TABLE[0];
    const style = ['onsight', 'redpoint', 'worked'].includes(r.style) ? r.style : 'none';
    const canTrain = res && Array.isArray(res.canTrain) ? res.canTrain : [];
    const high = clamp(Number(r.highPoint) || 0, 0, row.length), falls = r.falls | 0, ground = r.groundFalls | 0, big = Number(r.biggestFall) || 0;
    resultEl.setAttribute('aria-label', t('rsAria', row.name));
    let h = '<div class="hub-col">'
      + `<div class="hub-res-route"><span>${esc(row.name)}</span><b>${gradeLabel(row.grade)}</b></div>`;
    if (style !== 'none') {
      h += `<div class="hub-bigstamp hub-bigstamp--${style}"><span>${t('hubStyle')[style]}</span></div>`
        + `<p class="hub-res-line">${esc(t('rsStyleLine')[style])}</p>`;
    } else {
      h += `<div class="hub-res-high"><div class="k">${t('rsHighLabel')}</div><div class="v">${t('hubMeters', fmt0(high))}<small>${t('rsOf', row.length)}</small></div>`
        + `<div class="hub-res-bar" aria-hidden="true"><i style="width:${clamp((high / row.length) * 100, 0, 100).toFixed(1)}%"></i></div></div>`
        + `<p class="hub-res-line">${esc(t(canTrain.length ? 'rsNoneCrux' : 'rsNoneLine'))}</p>`;
    }
    const clips = r.clips | 0, skipped = r.skipped | 0;
    h += '<div class="stats">'
      + `<div class="stat"><div class="k">${t('rsMetres')}</div><div class="v">${fmt0(Number(r.meters) || 0)}</div><small>${t('rsGoes', Math.max(1, r.goes | 0))}</small></div>`
      + `<div class="stat"><div class="k">${t('rsClips')}</div><div class="v">${clips}<span>/${row.bolts}</span></div><small>${skipped > 0 ? t('rsSkipped', skipped) : '&nbsp;'}</small></div>`
      + `<div class="stat${big >= WHIP ? ' is-bad' : ''}"><div class="k">${t('rsFall')}</div><div class="v">${big > 0 ? t('hubMeters', fmt1(big)) : '—'}</div>`
      + `<small>${big >= WHIP ? t('rsWhipper') : falls + ground === 0 ? t('rsNoFall') : ground > 0 && falls === 0 ? t('rsGround', ground) : t('rsFalls', falls)}</small></div></div>`
      + `<div class="meta hub-res-score">${t('rsPoints', '<b>' + fmt0(Number(r.score) || 0) + '</b>')}</div>`;
    const news = res && Array.isArray(res.news) ? res.news : [];
    if (news.length) h += `<ul class="hub-news">${news.map(newsHtml).filter(Boolean).join('')}</ul>`;
    h += '<div class="hub-res-actions">'
      + `<button type="button" class="btn" data-act="again">${t('rsGoAgain')}</button>`;
    canTrain.forEach((sec, i) => {
      h += `<button type="button" class="btn ghost daily hub-btn-train" data-act="train" data-sec="${sec}"><span class="hub-btn-train-l">${I.board}<span>${canTrain.length > 1 ? t('rsTrainN', i + 1) : t('rsTrain')}</span></span>`
        + (i === 0 ? `<small>${t('rsTrainSub')}</small>` : '') + '</button>';
    });
    h += `<button type="button" class="btn ghost" data-act="topo">${t('rsTopo')}</button></div></div>`;
    resultEl.innerHTML = h;
  }
  // news item -> one line. `id` is a gear / route / crag id; project and pip may come as
  // "routeId:sec" or with `sec` (and `pips`) beside it.
  function newsHtml(n) {
    if (!n || !n.kind) return '';
    const N = t('rsNews'), [rid, secS] = String(n.id == null ? '' : n.id).split(':');
    const row = routeRow(rid), sec = n.sec != null ? n.sec : secS != null ? +secS : null;
    let icon = 'tick', text = '', cls = '';
    if (n.kind === 'gear') { icon = 'gear'; text = N.gear(t('rkGear')[n.id] || n.id); }
    else if (n.kind === 'route') { icon = 'route'; text = row ? N.route(row.name, gradeLabel(row.grade)) : ''; }
    else if (n.kind === 'crag') { icon = 'cragS'; const c = CRAGS.find((x) => x.id === n.id); text = c ? N.crag(c.name) : ''; }
    else if (n.kind === 'tick') { icon = 'tick'; cls = ' is-' + (n.style || 'tick'); text = row ? N.tick(row.name, (t('hubStyle')[n.style] || '').toLowerCase()) : ''; }
    else if (n.kind === 'project' || n.kind === 'pip') {
      icon = n.kind; cls = ' is-board';
      const two = row && D && Array.isArray(D.projects) ? D.projects.filter((p) => p.routeId === rid).map((p) => p.sec).sort((a, b) => a - b) : [];
      const name = row ? t('hubProjectName', row.name, two.length > 1 && sec != null ? two.indexOf(sec) + 1 : 0) : '';
      text = !row ? '' : n.kind === 'project' ? N.project(name) : N.pip(name, n.pips | 0);
    }
    return text ? `<li class="hub-news-${n.kind}${cls}">${I[icon]}<span>${esc(text)}</span></li>` : '';
  }

  // ---------- state ----------
  function apply() {
    hub.hidden = !visible;
    hub.dataset.tab = tab; hub.dataset.screen = screen || 'board'; hub.dataset.crag = cragId;
    topoEl.hidden = screen !== 'crag'; rackEl.hidden = screen !== 'rack'; resultEl.hidden = screen !== 'result';
    dockEl.hidden = !(screen === null || screen === 'crag');
    hostAttrs();
  }
  function go(next, data, tell) {
    busy = 0;
    if (next === null) { visible = false; screen = null; apply(); if (tell) call('onScreen', null, null); return; }
    pull();
    visible = true; tab = 'crag';
    if (next === 'rack') {
      const id = data && data.routeId;
      if (!openRack(id)) next = 'crag';
    }
    if (next === 'result') { res = data || {}; const rr = res.route || routeRow(res.result && res.result.routeId); if (rr) cragId = rr.crag; renderResult(); }
    if (next === 'crag') {
      if (data && data.crag && CRAGS.some((c) => c.id === data.crag)) cragId = data.crag;
      else if (screen === null && save.lastCrag && cragOpen(save.lastCrag) && !topoEl.firstChild) cragId = save.lastCrag;
      renderTopo();
    }
    const changed = screen !== next;
    screen = next;
    renderDock();
    apply();
    if (changed) { const s = hub.querySelector('.hub-screen:not([hidden]) .hub-scroll, .hub-screen:not([hidden]) .hub-routes'); if (s) s.scrollTop = 0; }
    if (tell) call('onScreen', screen, next === 'rack' ? { routeId: rack.row.id } : next === 'crag' ? { crag: cragId } : data || null);
  }
  function setTab(next) {
    if (next === 'crag') { go('crag'); return; }
    busy = 0; pull();
    visible = true; tab = 'board'; screen = null;
    renderDock(); apply();
  }
  function refresh() {
    if (!visible) return;
    pull();
    renderDock();
    if (screen === 'crag') renderTopo();
    else if (screen === 'rack' && rack) {
      if (!routeOpen(rack.row.id)) { go('crag'); return; }
      rack.lo = sanitize(rack.lo); rack.rec = recommendFor(rack.row); renderRack();
    } else if (screen === 'result') renderResult();
    apply();
  }

  // ---------- input ----------
  // start callbacks hand over to the game: one tap only, until the host shows something again
  const fire = (name, ...args) => { busy = performance.now(); call(name, ...args); };
  hub.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !hub.contains(b)) return;
    if (busy && performance.now() - busy < 1500) return;
    busy = 0;
    const act = b.dataset.act;
    if (act === 'tab') {
      const next = b.dataset.tab;
      if (next === tab) return;
      sfx('ui'); setTab(next); call('onTab', next);
      if (next === 'crag') call('onScreen', 'crag', { crag: cragId });
    } else if (act === 'project') {
      sfx('ui'); fire('onStartProject', b.dataset.id, +b.dataset.sec);
    } else if (act === 'crag') {
      if (b.dataset.id === cragId) return;
      cragId = b.dataset.id; sfx('ui'); renderTopo(); apply(); call('onCrag', cragId);
    } else if (act === 'route') {
      if (b.getAttribute('aria-disabled') === 'true') { nope(b); return; }
      sfx('ui'); go('rack', { routeId: b.dataset.id }, true);
    } else if (act === 'topo') {
      sfx('ui'); go('crag', null, true);
    } else if (act === 'gear') {
      const slot = b.dataset.slot, id = b.dataset.id === 'none' ? null : b.dataset.id;
      rack.focus = { what: 'gear', slot, id };
      if (!owns(id)) { sfx('ui'); nope(b); inspect(); return; }
      if (rack.lo[slot] === id) { sfx('ui'); inspect(); return; }
      sfx('gear', id); setLo({ ...rack.lo, [slot]: id });
    } else if (act === 'draws') {
      const n = clamp(rack.lo.draws + +b.dataset.d, DRAWS_MIN, DRAWS_MAX);
      rack.focus = { what: 'draws' };
      if (n === rack.lo.draws) { nope(b); inspect(); return; }
      sfx('gear', 'draw'); setLo({ ...rack.lo, draws: n });
    } else if (act === 'inspect') {
      sfx('ui'); rack.focus = { what: b.dataset.what }; inspect();
    } else if (act === 'recommend') {
      sfx('gear', 'recommended'); rack.focus = null; setLo({ ...rack.rec });
    } else if (act === 'climb') {
      if (b.getAttribute('aria-disabled') === 'true') {
        // the one thing a rack cannot get wrong: point at the rope
        rack.focus = { what: 'gear', slot: 'rope', id: GEAR_SLOTS.rope.find((id) => id !== rack.lo.rope) || rack.lo.rope };
        sfx('ui'); nope(b); nope(rackEl.querySelector('[data-slot="rope"]')); inspect(); return;
      }
      sfx('ui'); fire('onStartRoute', rack.row.id, { ...rack.lo });
    } else if (act === 'again') {
      const id = (res && res.route && res.route.id) || (res && res.result && res.result.routeId);
      sfx('ui'); go('rack', { routeId: id }, true);
    } else if (act === 'train') {
      const id = (res && res.route && res.route.id) || (res && res.result && res.result.routeId);
      sfx('ui'); fire('onReplica', id, +b.dataset.sec);
    }
  });
  function nope(node) { if (!node) return; node.classList.remove('is-nope'); void node.offsetWidth; node.classList.add('is-nope'); }

  // the game boots on its title screen: the dock is up, on BOARD, until the host says otherwise
  setTab('board');

  return {
    // screen: null (leave the hub: everything hidden) | 'crag' | 'rack' ({ routeId }) | 'result' ({ result, news, route, canTrain })
    show(next, data) { go(next == null ? null : next, data, false); },
    setTab,                               // 'board' | 'crag': (re)enters the hub on that tab
    refresh,                              // the save changed: read it again and redraw what is up
    get screen() { return screen; },
    get tab() { return tab; },
    get visible() { return visible; },
    el: hub,
    destroy() { if (ro) ro.disconnect(); window.removeEventListener('resize', onResize); cancelAnimationFrame(fitRaf); visible = false; hostAttrs(); hub.remove(); },
  };
}

// ======================================================================================
//  createRouteHud
// ======================================================================================
// The rail on the left edge reads from the ground (bottom) to the anchor (top): a tick per bolt
// (clipped / skipped / a draw already hanging / in reach), her height, and the bracket of the fall
// she would take right now (red past 3 m, hatched when it ends on the ground). Everything moves
// with transforms in % of the rail, so nothing is measured and update() allocates nothing unless a
// value on screen changes. CLIP mirrors #btnRest on the left; LOWER and BRUSH share the slot above
// #btnRest (never where CLIP is: a reflex tap after a fall must not end the go).
const BOLT_CLASS = ['rhud-bolt', 'rhud-bolt is-clipped', 'rhud-bolt is-skipped', 'rhud-bolt is-hung'];
const FALL_RED = 3; // metres: past this the bracket turns red (GDD §8)

export function createRouteHud(root) {
  const hud = el('div', 'rhud');
  hud.hidden = true;
  hud.innerHTML = '<div class="rhud-rail" role="img">'
    + '<div class="rhud-track"></div><div class="rhud-rope"></div><div class="rhud-marks"></div>'
    + '<div class="rhud-fall" hidden><i></i><b></b></div>'
    + '<div class="rhud-me"><span class="rhud-dot"></span><span class="rhud-tag"><b>0</b><small>m</small><em hidden></em></span></div>'
    + '<span class="rhud-top"></span></div>'
    + `<button type="button" class="rhud-clip" tabindex="-1" aria-disabled="true" aria-label="${esc(t('rhClipAria'))}">${I.draw}<span>${t('rhClip')}</span><b class="rhud-draws" hidden></b></button>`
    + `<button type="button" class="rhud-pill rhud-lower" tabindex="-1" hidden aria-label="${esc(t('rhLowerAria'))}">${I.lower}<span>${t('rhLower')}</span></button>`
    + `<button type="button" class="rhud-pill rhud-brush" tabindex="-1" hidden aria-label="${esc(t('rhBrushAria'))}">${I.brush}<span>${t('rhBrush')}</span></button>`;
  root.appendChild(hud);
  const q = (s) => hud.querySelector(s);
  const rail = q('.rhud-rail'), marks = q('.rhud-marks'), rope = q('.rhud-rope'), me = q('.rhud-me');
  const tagB = q('.rhud-tag b'), tagFall = q('.rhud-tag em'), fallEl = q('.rhud-fall'), fallBar = fallEl.querySelector('i'), topEl = q('.rhud-top');
  const clipBtn = q('.rhud-clip'), drawsEl = q('.rhud-draws'), lowerBtn = q('.rhud-lower'), brushBtn = q('.rhud-brush');

  let len = 1, nb = 0, boltEls = [], boltY = [], boltCode = [];
  // what is on screen now (update() only touches the DOM when one of these changes)
  let cPos = -1, cRope = -1, cLand = -1, cSpan = -1, cFallCls = '', cH = -1, cFallTxt = '', cClip = '', cDraws = -2, cLower = false, cBrush = false, cAria = '';
  let lowerArm = 0;
  const cbs = { clip: [], lower: [], brush: [] };

  function setRoute(route) {
    len = Math.max(1, Number(route && route.length) || 1);
    marks.innerHTML = '';
    boltEls = []; boltY = []; boltCode = [];
    // bolts: a Route has them as objects; a ROUTE_TABLE row only has a count (evenly spaced, as gear.js assumes)
    let ys = [];
    if (route && Array.isArray(route.bolts)) ys = route.bolts.map((b) => Number(b.y) || 0);
    else if (route && route.bolts > 0) { const y0 = Math.min(2.8, len * 0.4), y1 = Math.max(y0, len - 1.6); for (let i = 0; i < route.bolts; i++) ys.push(route.bolts === 1 ? y0 : y0 + ((y1 - y0) * i) / (route.bolts - 1)); }
    nb = ys.length;
    // crux sections as a band, no-hands rests as a notch: where the fight and the breathers are
    if (route && Array.isArray(route.secs) && Array.isArray(route.moves) && Array.isArray(route.holds)) {
      const yOf = {};
      for (const h of route.holds) yOf[h.id] = h.y;
      for (const s of route.secs) {
        if (s.crux && route.moves[s.i0] && route.moves[s.i1]) {
          const a = yOf[route.moves[s.i0].from], b = yOf[route.moves[s.i1].to];
          if (Number.isFinite(a) && Number.isFinite(b)) {
            const lo = clamp(Math.min(a, b) / len, 0, 1), hi = clamp(Math.max(a, b) / len, 0, 1), band = el('i', 'rhud-crux');
            band.style.bottom = (lo * 100).toFixed(2) + '%'; band.style.height = ((hi - lo) * 100).toFixed(2) + '%';
            marks.appendChild(band);
          }
        }
        if (s.rest && s.rest.kind !== 'jug' && Number.isFinite(yOf[s.rest.hold])) {
          const n = el('i', 'rhud-rest');
          n.style.bottom = (clamp(yOf[s.rest.hold] / len, 0, 1) * 100).toFixed(2) + '%';
          marks.appendChild(n);
        }
      }
    }
    for (let i = 0; i < nb; i++) {
      const b = el('i', BOLT_CLASS[0]);
      b.style.bottom = (clamp(ys[i] / len, 0, 1) * 100).toFixed(2) + '%';
      marks.appendChild(b);
      boltEls.push(b); boltY.push(ys[i]); boltCode.push(0);
    }
    topEl.textContent = t('hubMeters', Math.round(len));
    cPos = cRope = cLand = cSpan = cH = cDraws = -2; cFallCls = cFallTxt = cClip = cAria = null;
  }

  function update(s) {
    if (!s) return;
    const st = s.state, h = clamp(Number(s.height) || 0, 0, len);
    // --- bolts ---
    const cb = s.clippable;
    const reach = cb == null || cb === false ? -1 : typeof cb === 'object' ? cb.i : typeof cb === 'number' ? cb : -2; // -2: "some bolt"
    let nClip = 0;
    for (let i = 0; i < nb; i++) {
      const code = s.clipped && s.clipped[i] ? 1 : s.skipped && s.skipped[i] ? 2 : s.hung && s.hung[i] ? 3 : 0;
      const full = code + (reach === i ? 8 : 0);
      if (code === 1) nClip++;
      if (full !== boltCode[i]) { boltCode[i] = full; boltEls[i].className = reach === i ? BOLT_CLASS[code] + ' is-reach' : BOLT_CLASS[code]; }
    }
    // --- her height: the dot, and the rope up to it ---
    const pos = Math.round((h / len) * 1000);
    if (pos !== cPos) { cPos = pos; me.style.transform = 'translateY(' + (-pos / 10) + '%)'; }
    if (pos !== cRope) { cRope = pos; rope.style.transform = 'scaleY(' + (pos / 1000) + ')'; }
    const hi = Math.round(h);
    if (hi !== cH) { cH = hi; tagB.textContent = hi; }
    // --- the fall she would take now ---
    const f = s.fall, live = st !== 'top' && st !== 'lowered' && st !== 'fall' && st !== 'hung';
    const dist = f && live ? Math.max(0, Number(f.dist) || 0) : 0, ground = !!(f && live && f.ground);
    const showFall = dist >= 0.5 || ground;
    const land = ground ? 0 : Math.max(0, h - dist);
    const fcls = !showFall ? 'off' : ground ? 'ground' : dist > FALL_RED ? 'far' : 'near';
    if (fcls !== cFallCls) {
      cFallCls = fcls;
      fallEl.hidden = !showFall;
      fallEl.className = 'rhud-fall' + (fcls === 'ground' ? ' is-ground' : fcls === 'far' ? ' is-far' : '');
      tagFall.className = fcls === 'ground' || fcls === 'far' ? 'is-far' : '';
      tagFall.hidden = !showFall;
    }
    if (showFall) {
      const pl = Math.round((land / len) * 1000), span = Math.round(((h - land) / len) * 1000);
      if (pl !== cLand) { cLand = pl; fallEl.style.transform = 'translateY(' + (-pl / 10) + '%)'; }
      if (span !== cSpan) { cSpan = span; fallBar.style.transform = 'scaleY(' + (span / 1000) + ')'; }
      // half-metre steps: readable at a glance and it does not flicker while she moves
      const half = Math.round(dist * 2) / 2, txt = ground ? t('rhGround') : '↓' + half.toLocaleString(fmtLocale);
      if (txt !== cFallTxt) { cFallTxt = txt; tagFall.textContent = txt; }
    }
    // --- CLIP ---
    const clipping = st === 'clip', lit = reach !== -1 && !clipping && st !== 'hung';
    const cc = clipping ? 'clipping' : lit ? 'lit' : '';
    if (cc !== cClip) {
      cClip = cc;
      clipBtn.classList.toggle('lit', lit); clipBtn.classList.toggle('clipping', clipping);
      clipBtn.setAttribute('aria-disabled', String(!cc));
    }
    const dl = s.drawsLeft == null ? -1 : s.drawsLeft | 0;
    if (dl !== cDraws) {
      cDraws = dl;
      drawsEl.hidden = dl < 0; drawsEl.textContent = dl < 0 ? '' : dl;
      drawsEl.classList.toggle('is-out', dl === 0);
      clipBtn.setAttribute('aria-label', dl < 0 ? t('rhClipAria') : t('rhClipAria') + '. ' + t('rhDraws', dl));
    }
    // --- LOWER (only on the rope) and BRUSH (only when the rules say it would work now) ---
    const lw = st === 'hung';
    if (lw !== cLower) { cLower = lw; lowerBtn.hidden = !lw; if (lw) lowerArm = performance.now() + 500; }
    const br = !!s.brush && !lw;
    if (br !== cBrush) { cBrush = br; brushBtn.hidden = !br; }
    // --- for screen readers: only when a whole metre or a clip changes ---
    const aria = hi + '|' + nClip;
    if (aria !== cAria) { cAria = aria; rail.setAttribute('aria-label', t('rhRailAria', hi, Math.round(len), nClip, nb)); }
  }

  const hit = (b) => { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); };
  function wire(btn, list, guard) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (guard && !guard()) return;
      hit(btn);
      for (const cb of list) cb(e.timeStamp, e);
    }, { passive: false });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  // CLIP always reaches the rules (they decide if a bolt is in reach); it only looks pressed when lit
  clipBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (cClip) hit(clipBtn);
    for (const cb of cbs.clip) cb(e.timeStamp, e);
  }, { passive: false });
  clipBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  wire(lowerBtn, cbs.lower, () => !lowerBtn.hidden && performance.now() >= lowerArm); // armed half a second after it shows
  wire(brushBtn, cbs.brush, () => !brushBtn.hidden);

  return {
    show(on) { hud.hidden = !on; },
    setRoute, update,
    onClip(cb) { cbs.clip.push(cb); }, onLower(cb) { cbs.lower.push(cb); }, onBrush(cb) { cbs.brush.push(cb); },
    clipButton: clipBtn, lowerButton: lowerBtn, brushButton: brushBtn, rail, el: hud,
  };
}
