// Vesper Chart — The Hollow Reaches
// A space exploration game: pilot the survey ship Vesper across a star chart,
// scan planets and sites worth reaching, manage fuel and hull, keep a log of
// everything found, then bring the chart home to the beacon.
// Keyboard + mouse, canvas 2D, no network, no libraries. Deterministic world
// from a seed (?seed=), staged stills for screenshots (?shot=).

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') ?? 20261204) >>> 0;
const SHOT = params.get('shot') ?? '';

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.floor(W * DPR); canvas.height = Math.floor(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize); resize();

// ---------- deterministic RNG ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);
const rand = (lo, hi) => lo + rng() * (hi - lo);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- world ----------
const WORLD = { w: 2600, h: 1750 };
const GOAL_CHART = 10;

const SITE_KINDS = [
  { kind: 'verdant world', verb: 'Oceans and cloud decks charted', color: '#3fd68f', data: [60, 110], fuel: 0 },
  { kind: 'ember world', verb: 'Lava plains and ash storms charted', color: '#ff7a4d', data: [70, 120], fuel: 0 },
  { kind: 'frost world', verb: 'Ice shelves over a dark sea charted', color: '#7ad7ff', data: [55, 100], fuel: 0 },
  { kind: 'gas giant', verb: 'Storm bands and ring arcs charted', color: '#e8b34b', data: [80, 140], fuel: 0 },
  { kind: 'derelict hulk', verb: 'Salvaged charts and spare cells', color: '#b8c4d8', data: [40, 80], fuel: 18 },
  { kind: 'fuel depot', verb: 'Refinery tanks still pressurised', color: '#ffd94d', data: [20, 40], fuel: 42 },
  { kind: 'signal ruin', verb: 'A repeating beacon, source unknown', color: '#c792ff', data: [90, 160], fuel: 0 },
  { kind: 'crystal reef', verb: 'Chiming crystal fields charted', color: '#6ff2e0', data: [65, 115], fuel: 0 },
];
const NAME_A = ['Vesper', 'Hollow', 'Thren', 'Cinder', 'Marrow', 'Sable', 'Ondine', 'Kestrel', 'Lantern', 'Umbra', 'Pale', 'Ferric', 'Nadir', 'Solace'];
const NAME_B = ['Reach', 'Crown', 'Deep', 'Gate', 'Shoal', 'Veil', 'Anvil', 'Drift', 'Spire', 'Haven', 'Fall', 'Rest'];

const sites = [];
{
  const used = [];
  for (let i = 0; i < 15; i++) {
    let x = 0, y = 0, ok = false, tries = 0;
    while (!ok && tries++ < 200) {
      x = rand(180, WORLD.w - 180); y = rand(170, WORLD.h - 170);
      ok = used.every((u) => Math.hypot(u.x - x, u.y - y) > 330) && Math.hypot(x - 300, y - 1400) > 380;
    }
    used.push({ x, y });
    const k = SITE_KINDS[i % SITE_KINDS.length];
    sites.push({
      id: i, x, y, r: rand(26, 46), kind: k.kind, verb: k.verb, color: k.color,
      name: `${pick(NAME_A)} ${pick(NAME_B)}`, charted: false, scanning: 0,
      dataYield: Math.round(rand(k.data[0], k.data[1])), fuelYield: k.fuel,
      ring: rng() < 0.35, bands: Math.floor(rand(2, 5)), hueJitter: rand(-14, 14),
    });
  }
}
const beacon = { x: 300, y: 1400, r: 30, name: 'Home Beacon', kind: 'beacon' };

const asteroids = [];
for (let i = 0; i < 46; i++) {
  asteroids.push({ x: rand(60, WORLD.w - 60), y: rand(60, WORLD.h - 60), r: rand(9, 24), vx: rand(-7, 7), vy: rand(-7, 7), rot: rand(0, 6.28), vr: rand(-0.4, 0.4), seed: rng() * 100 });
}
const stars = [];
for (let i = 0; i < 420; i++) stars.push({ x: rand(0, WORLD.w), y: rand(0, WORLD.h), s: rand(0.6, 2.2), tw: rand(0, 6.28) });
const nebulae = [];
for (let i = 0; i < 7; i++) nebulae.push({ x: rand(200, WORLD.w - 200), y: rand(200, WORLD.h - 200), r: rand(220, 420), color: pick(['#2a1e5c', '#123a5c', '#4d1440', '#0d3d33']) });

// ---------- state ----------
const ship = { x: beacon.x + 70, y: beacon.y - 40, vx: 0, vy: 0, angle: -0.6, r: 13 };
let mode = 'title'; // title | play | pause | complete | lost
let fuel = 100, hull = 100, dataPts = 0, credits = 120, charted = 0;
let navTarget = null, selected = null, scanTarget = null;
let timeSec = 0, shake = 0, muted = false, endReason = '';
let log = [];
const particles = [];
const keys = new Set();
let mouse = { x: 0, y: 0, down: false };

function addLog(text, color = '#9fd8ff') {
  log.unshift({ text, color, t: timeSec });
  if (log.length > 7) log.pop();
  statusEl.textContent = text;
}
addLog('Expedition opened. Chart 10 sites, then return to the Home Beacon.', '#ffe9a8');
addLog('Fuel is finite: depots and derelicts refill the tanks.');

function resetRun() {
  ship.x = beacon.x + 70; ship.y = beacon.y - 40; ship.vx = 0; ship.vy = 0; ship.angle = -0.6;
  fuel = 100; hull = 100; dataPts = 0; credits = 120; charted = 0;
  navTarget = null; selected = null; scanTarget = null; timeSec = 0; shake = 0;
  flareAt = 46; flareWarned = false; flareActive = 0;
  sites.forEach((s) => { s.charted = false; s.scanning = 0; });
  log = []; particles.length = 0;
  addLog('Expedition opened. Chart 10 sites, then return to the Home Beacon.', '#ffe9a8');
  addLog('Fuel is finite: depots and derelicts refill the tanks.');
}

// ---------- audio (synthesised, starts on first input) ----------
let audio = null;
function ensureAudio() {
  if (!audio && !SHOT) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  if (audio && audio.state === 'suspended') audio.resume();
}
function beep(freq, dur = 0.12, type = 'sine', gain = 0.05) {
  if (!audio || muted) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(gain, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
  o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
}
const sfx = {
  scanDone: () => { beep(660, 0.12); setTimeout(() => beep(990, 0.16), 90); },
  alarm: () => beep(196, 0.2, 'square', 0.035),
  hit: () => beep(90, 0.18, 'sawtooth', 0.06),
  win: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.22), i * 120)); },
};

// ---------- input ----------
window.addEventListener('keydown', (e) => {
  ensureAudio();
  const k = e.key.toLowerCase();
  keys.add(k);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (mode === 'title' && (k === 'enter' || k === ' ')) startPlay();
  else if ((mode === 'complete' || mode === 'lost') && k === 'r') { resetRun(); mode = 'play'; }
  else if (mode === 'play' && (k === 'p' || k === 'escape')) mode = 'pause';
  else if (mode === 'pause' && (k === 'p' || k === 'escape' || k === 'enter')) mode = 'play';
  if (k === 'm') { muted = !muted; addLog(muted ? 'Sound muted.' : 'Sound on.'); }
  if (mode === 'play' && (k === 'e' || k === ' ')) tryScan();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mousedown', (e) => {
  ensureAudio(); mouse.down = true; mouse.x = e.clientX; mouse.y = e.clientY;
  if (mode === 'title') { startPlay(); return; }
  if (mode === 'complete' || mode === 'lost') return;
  if (mode !== 'play') return;
  const wp = screenToWorld(e.clientX, e.clientY);
  const hit = nearestSite(wp, 70);
  if (hit) { selected = hit; navTarget = { x: hit.x, y: hit.y, site: hit }; addLog(`Course set: ${hit.charted ? hit.name : 'uncharted ' + hit.kind}.`); }
  else { navTarget = { x: clamp(wp.x, 30, WORLD.w - 30), y: clamp(wp.y, 30, WORLD.h - 30) }; selected = null; }
});
window.addEventListener('mouseup', () => { mouse.down = false; });
canvas.addEventListener('dblclick', () => { if (mode === 'play') tryScan(); });

function startPlay() { resetRun(); mode = 'play'; beep(440, 0.1); }

function camera() {
  return {
    x: clamp(ship.x - W / 2, 0, Math.max(0, WORLD.w - W)),
    y: clamp(ship.y - H / 2, 0, Math.max(0, WORLD.h - H)),
  };
}
function screenToWorld(sx, sy) { const c = camera(); return { x: sx + c.x, y: sy + c.y }; }
function nearestSite(p, maxD) {
  let best = null, bd = maxD;
  for (const s of sites) { const d = dist(p, s); if (d < bd) { bd = d; best = s; } }
  const db = dist(p, beacon); if (db < bd) return beacon;
  return best;
}

function tryScan() {
  const near = nearestSite(ship, 130);
  if (!near) { addLog('Nothing in scan range. Bring a site within the ring.', '#ffb3a0'); return; }
  if (near === beacon) { tryReturn(); return; }
  if (near.charted) { addLog(`${near.name} is already charted.`); return; }
  scanTarget = near; near.scanning = 0.001;
  addLog(`Scanning ${near.kind}… hold position.`);
}

function finishScan(s) {
  s.charted = true; s.scanning = 0; scanTarget = null; charted++;
  dataPts += s.dataYield;
  let extra = '';
  if (s.fuelYield > 0) { fuel = clamp(fuel + s.fuelYield, 0, 100); extra = ` Tanks +${s.fuelYield} fuel.`; }
  credits += Math.round(s.dataYield / 3);
  addLog(`${s.name} charted — ${s.verb}. +${s.dataYield} data.${extra}`, '#8ff5c8');
  burst(s.x, s.y, s.color, 26);
  sfx.scanDone();
  if (charted >= GOAL_CHART) addLog('Chart complete. Return to the Home Beacon to finish the expedition.', '#ffe9a8');
}

function tryReturn() {
  if (charted >= GOAL_CHART) {
    mode = 'complete'; endReason = `Expedition complete: ${charted} sites charted, ${dataPts} survey data brought home.`;
    addLog(endReason, '#ffe9a8'); sfx.win();
  } else {
    addLog(`The beacon needs a fuller chart: ${charted}/${GOAL_CHART} sites so far.`, '#ffb3a0');
  }
}

function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, sp = rand(20, 120);
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.4, 1.1), max: 1.1, color, r: rand(1.5, 3.5) });
  }
}

// ---------- solar flares ----------
// Every ~50 s the reach's star throws a flare: a 5 s warning, then 6 s in
// which exposed hull takes damage unless the ship shelters within a site's
// scan ring (planets and depots shadow the ship) or keeps boosting away.
let flareAt = 46, flareWarned = false, flareActive = 0;
function sheltered() {
  return sites.some((s) => dist(ship, s) < 130) || dist(ship, beacon) < 130;
}
function stepFlare(dt) {
  if (flareActive > 0) {
    flareActive -= dt;
    if (!sheltered()) {
      hull = Math.max(0, hull - 2.4 * dt);
      if (Math.random() < dt * 1.5) addLog('Flare exposure — shelter inside a site ring!', '#ffb3a0');
    }
    if (flareActive <= 0) { flareAt = timeSec + rand(38, 62); flareWarned = false; addLog('The flare passes. Hull report logged.', '#9fd8ff'); }
    return;
  }
  if (!flareWarned && timeSec > flareAt - 5) {
    flareWarned = true; sfx.alarm();
    addLog('Solar flare inbound in 5 s — shelter inside a site ring.', '#ffd94d');
  }
  if (timeSec >= flareAt) { flareActive = 6; addLog('FLARE FRONT HITTING — shelter now!', '#ff8a6b'); }
}

// ---------- simulation ----------
let lastAlarm = -10;
function step(dt) {
  timeSec += dt;
  if (mode !== 'play') return;

  // thrust from keys
  let ax = 0, ay = 0;
  if (keys.has('w') || keys.has('arrowup')) ay -= 1;
  if (keys.has('s') || keys.has('arrowdown')) ay += 1;
  if (keys.has('a') || keys.has('arrowleft')) ax -= 1;
  if (keys.has('d') || keys.has('arrowright')) ax += 1;
  const manual = ax !== 0 || ay !== 0;
  const boost = keys.has('shift') ? 1.9 : 1;

  if (!manual && navTarget) {
    const d = dist(ship, navTarget);
    const stopAt = navTarget.site ? 95 : 18;
    if (d > stopAt) { ax = (navTarget.x - ship.x) / d; ay = (navTarget.y - ship.y) / d; }
    else if (navTarget.site && !navTarget.site.charted && navTarget.site !== beacon) { /* arrived: prompt scan */ }
    else navTarget = null;
  }
  const thrusting = (ax !== 0 || ay !== 0) && fuel > 0;
  if (thrusting) {
    const m = Math.hypot(ax, ay) || 1;
    ship.vx += (ax / m) * 190 * boost * dt;
    ship.vy += (ay / m) * 190 * boost * dt;
    fuel = Math.max(0, fuel - dt * (boost > 1 ? 2.6 : 1.25));
    ship.angle = Math.atan2(ship.vy, ship.vx);
    particles.push({ x: ship.x - Math.cos(ship.angle) * 14, y: ship.y - Math.sin(ship.angle) * 14, vx: -ship.vx * 0.25 + rand(-12, 12), vy: -ship.vy * 0.25 + rand(-12, 12), life: 0.5, max: 0.5, color: '#7ad7ff', r: 2.4 });
  }
  ship.vx *= Math.pow(0.35, dt); ship.vy *= Math.pow(0.35, dt);
  const sp = Math.hypot(ship.vx, ship.vy), maxSp = boost > 1 ? 330 : 215;
  if (sp > maxSp) { ship.vx = (ship.vx / sp) * maxSp; ship.vy = (ship.vy / sp) * maxSp; }
  ship.x = clamp(ship.x + ship.vx * dt, 24, WORLD.w - 24);
  ship.y = clamp(ship.y + ship.vy * dt, 24, WORLD.h - 24);
  if (sp > 8) ship.angle = Math.atan2(ship.vy, ship.vx);

  // scanning channel: must stay near and slow
  if (scanTarget) {
    const d = dist(ship, scanTarget);
    if (d > 150 || sp > 95) { scanTarget.scanning = 0; addLog('Scan broken — too far or too fast.', '#ffb3a0'); scanTarget = null; }
    else {
      scanTarget.scanning += dt / 2.6;
      if (scanTarget.scanning >= 1) finishScan(scanTarget);
    }
  }

  // asteroids drift + collide
  for (const a of asteroids) {
    a.x += a.vx * dt; a.y += a.vy * dt; a.rot += a.vr * dt;
    if (a.x < 20 || a.x > WORLD.w - 20) a.vx *= -1;
    if (a.y < 20 || a.y > WORLD.h - 20) a.vy *= -1;
    const d = dist(ship, a);
    if (d < a.r + ship.r) {
      hull = Math.max(0, hull - 9 * dt * 6);
      shake = Math.min(10, shake + 3);
      ship.vx += ((ship.x - a.x) / (d || 1)) * 60 * dt; ship.vy += ((ship.y - a.y) / (d || 1)) * 60 * dt;
      if (Math.random() < dt * 3) { sfx.hit(); addLog('Hull scrape on an asteroid. Steer clear of the rocks.', '#ffb3a0'); }
    }
  }

  stepFlare(dt);

  // beacon arrival
  if (dist(ship, beacon) < 95 && charted >= GOAL_CHART && sp < 120) tryReturn();

  // fuel warnings + endings
  if (fuel < 22 && timeSec - lastAlarm > 6) { lastAlarm = timeSec; sfx.alarm(); addLog(`Low fuel: ${Math.ceil(fuel)}% left. Find a depot or derelict.`, '#ffd94d'); }
  if (hull <= 0) { mode = 'lost'; endReason = 'The Vesper broke up among the rocks. The chart is lost with her.'; }
  else if (fuel <= 0 && sp < 6) { mode = 'lost'; endReason = 'Tanks dry and drifting. A tug will find the Vesper eventually — the expedition is over.'; }

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  shake = Math.max(0, shake - dt * 14);
}

// ---------- drawing ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(8,12,26,0.82)'; roundRect(x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(122,215,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
}
function text(str, x, y, size = 14, color = '#e8f2ff', align = 'left', weight = '400') {
  ctx.fillStyle = color; ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'top'; ctx.fillText(str, x, y);
}

function drawWorld() {
  const c = camera();
  const shx = shake ? rand(-shake, shake) : 0, shy = shake ? rand(-shake, shake) : 0;
  ctx.fillStyle = '#05070f'; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(-c.x + shx, -c.y + shy);

  for (const n of nebulae) {
    const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
    g.addColorStop(0, n.color + '55'); g.addColorStop(1, 'transparent');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 6.29); ctx.fill();
  }
  for (const s of stars) {
    const tw = 0.55 + 0.45 * Math.sin(timeSec * 1.6 + s.tw);
    ctx.fillStyle = `rgba(220,235,255,${0.75 * tw})`;
    ctx.fillRect(s.x, s.y, s.s, s.s);
  }
  // chart grid
  ctx.strokeStyle = 'rgba(90,140,220,0.10)'; ctx.lineWidth = 1;
  for (let x = 0; x <= WORLD.w; x += 200) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.h); ctx.stroke(); }
  for (let y = 0; y <= WORLD.h; y += 200) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(122,215,255,0.4)'; ctx.strokeRect(2, 2, WORLD.w - 4, WORLD.h - 4);

  // nav line
  if (navTarget && mode === 'play') {
    ctx.strokeStyle = 'rgba(255,233,168,0.75)'; ctx.setLineDash([8, 7]); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(ship.x, ship.y); ctx.lineTo(navTarget.x, navTarget.y); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#ffe9a8'; ctx.beginPath(); ctx.arc(navTarget.x, navTarget.y, 10 + 2 * Math.sin(timeSec * 4), 0, 6.29); ctx.stroke();
  }

  // beacon
  drawBeacon(beacon);
  for (const s of sites) drawSite(s);
  for (const a of asteroids) drawAsteroid(a);
  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill(); ctx.globalAlpha = 1;
  }
  drawShip();
  ctx.restore();
}

function drawBeacon(b) {
  const pulse = 1 + 0.08 * Math.sin(timeSec * 2.4);
  ctx.strokeStyle = 'rgba(255,233,168,0.5)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(b.x, b.y, 95, 0, 6.29); ctx.stroke();
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath(); ctx.arc(b.x, b.y, 9 * pulse, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(b.x, b.y, 22 * pulse, 0, 6.29); ctx.stroke();
  ctx.beginPath(); ctx.arc(b.x, b.y, 34 * pulse, 0.6, 5.6); ctx.stroke();
  text('HOME BEACON', b.x, b.y + 42, 12, '#ffe9a8', 'center', '700');
  if (charted >= GOAL_CHART) text('return here to finish', b.x, b.y + 58, 11, '#fff6d8', 'center');
}

function drawSite(s) {
  // scan-range ring when near
  const d = dist(ship, s);
  if (mode === 'play' && d < 170) {
    ctx.strokeStyle = s.charted ? 'rgba(143,245,200,0.35)' : 'rgba(122,215,255,0.55)';
    ctx.setLineDash([5, 6]); ctx.beginPath(); ctx.arc(s.x, s.y, 130, 0, 6.29); ctx.stroke(); ctx.setLineDash([]);
  }
  const g = ctx.createRadialGradient(s.x - s.r * 0.35, s.y - s.r * 0.35, s.r * 0.15, s.x, s.y, s.r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, s.color); g.addColorStop(1, '#0a0f22');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  for (let i = 0; i < s.bands; i++) ctx.fillRect(s.x - s.r, s.y - s.r + (i * 2 * s.r) / s.bands + 3, s.r * 2, s.r * 0.16);
  ctx.restore();
  if (s.ring) {
    ctx.strokeStyle = s.color; ctx.globalAlpha = 0.75; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(s.x, s.y, s.r * 1.55, s.r * 0.42, -0.35, 0, 6.29); ctx.stroke(); ctx.globalAlpha = 1;
  }
  if (s.kind === 'fuel depot' || s.kind === 'derelict hulk') {
    ctx.fillStyle = '#ffe9a8'; ctx.font = '700 15px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(s.kind === 'fuel depot' ? '⛽' : '⚙', s.x, s.y - 8);
  }
  if (s.scanning > 0) {
    ctx.strokeStyle = '#7ad7ff'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r + 12, -Math.PI / 2, -Math.PI / 2 + s.scanning * Math.PI * 2); ctx.stroke();
    text(`SCANNING ${Math.floor(s.scanning * 100)}%`, s.x, s.y - s.r - 30, 12, '#7ad7ff', 'center', '700');
  }
  if (s.charted) {
    ctx.strokeStyle = '#8ff5c8'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(s.x - 7, s.y); ctx.lineTo(s.x - 2, s.y + 6); ctx.lineTo(s.x + 8, s.y - 6); ctx.stroke();
  }
  const label = s.charted ? s.name : (d < 340 ? `? ${s.kind}` : '?');
  text(label, s.x, s.y + s.r + 8, 12, s.charted ? '#c9ffe4' : '#aebfe0', 'center', s.charted ? '700' : '400');
  if (selected === s) { ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(s.x, s.y, s.r + 8, 0, 6.29); ctx.stroke(); }
}

function drawAsteroid(a) {
  ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.rot);
  ctx.fillStyle = '#5a6274'; ctx.strokeStyle = '#39415a'; ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2, rr = a.r * (0.72 + 0.28 * Math.abs(Math.sin(a.seed + i * 2.3)));
    const px = Math.cos(ang) * rr, py = Math.sin(ang) * rr;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
}

function drawShip() {
  ctx.save(); ctx.translate(ship.x, ship.y); ctx.rotate(ship.angle);
  ctx.fillStyle = '#e8f2ff'; ctx.strokeStyle = '#7ad7ff'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, 9); ctx.lineTo(-6, 0); ctx.lineTo(-10, -9); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ff7a4d'; ctx.beginPath(); ctx.arc(3, 0, 3.4, 0, 6.29); ctx.fill();
  ctx.restore();
  text('VESPER', ship.x, ship.y + 16, 10, '#bfe6ff', 'center', '700');
}

function bar(x, y, w, frac, color, label, valueText) {
  text(label, x, y - 2, 11, '#9fc4e8', 'left', '700');
  ctx.fillStyle = 'rgba(255,255,255,0.10)'; roundRect(x, y + 14, w, 12, 5); ctx.fill();
  ctx.fillStyle = color; if (frac > 0) { roundRect(x, y + 14, Math.max(8, w * clamp(frac, 0, 1)), 12, 5); ctx.fill(); }
  text(valueText, x + w + 8, y + 12, 12, '#e8f2ff', 'left', '700');
}

function drawHUD() {
  // top-left resources
  panel(14, 14, 300, 128);
  text('VESPER CHART', 28, 24, 17, '#ffffff', 'left', '800');
  text('The Hollow Reaches', 28, 44, 11, '#9fc4e8');
  bar(28, 62, 190, fuel / 100, fuel < 22 ? '#ff5d4d' : '#ffd94d', 'FUEL', `${Math.ceil(fuel)}%`);
  bar(28, 98, 190, hull / 100, hull < 30 ? '#ff5d4d' : '#3fd68f', 'HULL', `${Math.ceil(hull)}%`);

  // top-center objective
  panel(W / 2 - 210, 14, 420, 64);
  text(`CHARTED ${charted}/${GOAL_CHART}   ·   DATA ${dataPts}   ·   CREDITS ${credits}`, W / 2, 24, 15, '#ffe9a8', 'center', '800');
  text(charted >= GOAL_CHART ? 'Return to the Home Beacon (gold, south-west)' : 'Click a site to set course · E to scan in range', W / 2, 48, 12, '#cfe4ff', 'center');

  // discovery log, right
  const lw = 330, lx = W - lw - 14;
  panel(lx, 14, lw, 196);
  text('DISCOVERY LOG', lx + 14, 24, 12, '#7ad7ff', 'left', '800');
  log.slice(0, 5).forEach((e, i) => {
    ctx.fillStyle = e.color; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
    wrapText(e.text, lx + 14, 46 + i * 30, lw - 28, 13, 2);
  });

  // selected / near site card, bottom-left
  const near = nearestSite(ship, 170);
  const card = selected && selected !== beacon ? selected : (near && near !== beacon ? near : null);
  panel(14, H - 128, 340, 114);
  if (card) {
    text(card.charted ? card.name : `Uncharted ${card.kind}`, 28, H - 116, 15, '#ffffff', 'left', '800');
    text(card.charted ? card.verb : `Survey yield ≈ ${card.dataYield} data${card.fuelYield ? ` · +${card.fuelYield} fuel` : ''}`, 28, H - 94, 12, '#cfe4ff');
    const d = Math.round(dist(ship, card));
    text(d <= 130 ? (card.charted ? 'Charted ✓' : 'In scan range — press E') : `Distance ${d} — click to set course`, 28, H - 74, 12, d <= 130 && !card.charted ? '#8ff5c8' : '#9fc4e8');
  } else {
    text('No site selected', 28, H - 116, 15, '#ffffff', 'left', '800');
    text('Click any planet or site on the chart.', 28, H - 94, 12, '#cfe4ff');
    text('WASD thrust · Shift boost · E scan', 28, H - 74, 12, '#9fc4e8');
  }
  text(`T+${Math.floor(timeSec / 60)}:${String(Math.floor(timeSec % 60)).padStart(2, '0')}  ·  P pause  ·  M sound`, 28, H - 48, 11, '#7f97b8');

  if (flareActive > 0 || flareWarned) {
    const label = flareActive > 0
      ? (sheltered() ? 'FLARE — SHELTERED' : 'FLARE — EXPOSED, FIND A SITE RING')
      : 'SOLAR FLARE INBOUND';
    ctx.fillStyle = flareActive > 0 && !sheltered() ? 'rgba(120,20,8,0.88)' : 'rgba(90,64,4,0.88)';
    roundRect(W / 2 - 210, 88, 420, 30, 8); ctx.fill();
    text(label, W / 2, 96, 13, '#ffe9a8', 'center', '800');
  }

  drawMinimap();
}

function wrapText(str, x, y, maxW, lh, maxLines) {
  const words = str.split(' '); let line = '', lines = 0;
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y + lines * lh); lines++; if (lines >= maxLines) return; line = w; }
    else line = t;
  }
  if (line && lines < maxLines) ctx.fillText(line, x, y + lines * lh);
}

function drawMinimap() {
  const mw = 230, mh = Math.floor(mw * WORLD.h / WORLD.w), mx = W - mw - 14, my = H - mh - 14;
  panel(mx - 8, my - 24, mw + 16, mh + 32);
  text('STAR CHART', mx, my - 18, 11, '#7ad7ff', 'left', '800');
  ctx.fillStyle = '#0a1024'; ctx.fillRect(mx, my, mw, mh);
  const sx = (x) => mx + (x / WORLD.w) * mw, sy = (y) => my + (y / WORLD.h) * mh;
  ctx.fillStyle = '#ffe9a8'; ctx.beginPath(); ctx.arc(sx(beacon.x), sy(beacon.y), 3.4, 0, 6.29); ctx.fill();
  for (const s of sites) { ctx.fillStyle = s.charted ? '#8ff5c8' : s.color; ctx.beginPath(); ctx.arc(sx(s.x), sy(s.y), s.charted ? 2.6 : 2.2, 0, 6.29); ctx.fill(); }
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(sx(ship.x), sy(ship.y), 3, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(122,215,255,0.6)'; ctx.strokeRect(sx(camera().x), sy(camera().y), (W / WORLD.w) * mw, (H / WORLD.h) * mh);
}

function drawTitle() {
  drawWorld();
  ctx.fillStyle = 'rgba(3,5,14,0.62)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 330, H / 2 - 230, 660, 460);
  text('VESPER CHART', W / 2, H / 2 - 196, 44, '#ffffff', 'center', '900');
  text('T H E   H O L L O W   R E A C H E S', W / 2, H / 2 - 142, 15, '#7ad7ff', 'center', '700');
  const lines = [
    'Pilot the survey ship Vesper across an uncharted reach.',
    'Reach planets and sites worth visiting, scan them into the log,',
    'and mind the two figures that keep you alive: fuel and hull.',
    '',
    'Chart 10 sites, then bring the chart home to the beacon.',
    '',
    'Click a site — set course      WASD / arrows — thrust',
    'E or Space — scan in range     Shift — boost (burns fuel)',
    'P — pause      M — sound      R — restart after an ending',
  ];
  lines.forEach((l, i) => text(l, W / 2, H / 2 - 104 + i * 24, 14, '#d8e9ff', 'center'));
  ctx.fillStyle = '#ffd94d'; roundRect(W / 2 - 130, H / 2 + 128, 260, 46, 10); ctx.fill();
  text('LAUNCH EXPEDITION', W / 2, H / 2 + 141, 16, '#241a02', 'center', '900');
  text('or press Enter', W / 2, H / 2 + 184, 12, '#9fc4e8', 'center');
}

function drawEnd() {
  drawWorld(); drawHUD();
  ctx.fillStyle = 'rgba(3,5,14,0.66)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 320, H / 2 - 170, 640, 340);
  text(mode === 'complete' ? 'CHART BROUGHT HOME' : 'EXPEDITION LOST', W / 2, H / 2 - 132, 30, mode === 'complete' ? '#8ff5c8' : '#ffb3a0', 'center', '900');
  ctx.fillStyle = '#d8e9ff'; ctx.font = '15px system-ui, sans-serif'; ctx.textAlign = 'left';
  wrapText(endReason, W / 2 - 260, H / 2 - 88, 520, 20, 3);
  text(`Sites charted ${charted} · Survey data ${dataPts} · Credits ${credits}`, W / 2, H / 2 - 8, 15, '#ffe9a8', 'center', '700');
  text(`Fuel ${Math.ceil(fuel)}% · Hull ${Math.ceil(hull)}% · Time T+${Math.floor(timeSec / 60)}:${String(Math.floor(timeSec % 60)).padStart(2, '0')}`, W / 2, H / 2 + 20, 13, '#cfe4ff', 'center');
  ctx.fillStyle = '#ffd94d'; roundRect(W / 2 - 120, H / 2 + 62, 240, 44, 10); ctx.fill();
  text('PRESS R TO SAIL AGAIN', W / 2, H / 2 + 75, 14, '#241a02', 'center', '900');
}

function draw() {
  if (mode === 'title') drawTitle();
  else if (mode === 'complete' || mode === 'lost') drawEnd();
  else {
    drawWorld(); drawHUD();
    if (mode === 'pause') {
      ctx.fillStyle = 'rgba(3,5,14,0.55)'; ctx.fillRect(0, 0, W, H);
      text('PAUSED — press P to resume', W / 2, H / 2 - 14, 22, '#ffffff', 'center', '800');
    }
  }
}

// ---------- staged stills for screenshots (?shot=) ----------
function stageShot() {
  if (!SHOT) return;
  mode = 'play'; timeSec = 137;
  if (SHOT === 'title') { mode = 'title'; return; }
  const a = sites[2], b = sites[4], c = sites[6];
  [a, b].forEach((s) => { s.charted = true; });
  charted = 2; dataPts = a.dataYield + b.dataYield; credits = 120 + Math.round(dataPts / 3);
  fuel = 68; hull = 84;
  log = [];
  addLog(`${b.name} charted — ${b.verb}. +${b.dataYield} data. Tanks +${b.fuelYield} fuel.`, '#8ff5c8');
  addLog(`${a.name} charted — ${a.verb}. +${a.dataYield} data.`, '#8ff5c8');
  addLog('Expedition opened. Chart 10 sites, then return to the Home Beacon.', '#ffe9a8');
  if (SHOT === 'scan') {
    ship.x = c.x - 105; ship.y = c.y + 62; ship.angle = -0.5; ship.vx = 0; ship.vy = 0;
    c.scanning = 0.58; scanTarget = c; selected = c; navTarget = { x: c.x, y: c.y, site: c };
    addLog(`Scanning ${c.kind}… hold position.`);
  } else if (SHOT === 'complete') {
    sites.slice(0, 10).forEach((s) => { s.charted = true; });
    charted = 10; dataPts = sites.slice(0, 10).reduce((n, s) => n + s.dataYield, 0);
    ship.x = beacon.x + 58; ship.y = beacon.y - 34; fuel = 31; hull = 76;
    mode = 'complete'; endReason = `Expedition complete: 10 sites charted, ${dataPts} survey data brought home.`;
  } else { // chart
    ship.x = a.x + 150; ship.y = a.y - 90; ship.angle = 2.6; selected = c;
    navTarget = { x: c.x, y: c.y, site: c };
  }
}
stageShot();

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!SHOT) step(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
