/** Guidance on the road, and looking through the steps beforehand. Both show one step at a time over the map. */
import type { Choice } from './engine.ts';
import { opened } from './back.ts';
import { alertPicture } from './alert-icons.ts';
import { Lookout, ago } from './alerts.ts';
import { alerts, lookForAlerts } from './alerts-layer.ts';
import { chime } from './chime.ts';
import { $, el, icon, type IconName } from './dom.ts';
import { type Fix, type Progress, Drive, MOVING, around } from './drive.ts';
import { arrival, distance, duration, laneIcon, speed, speedUnit, stepIcon, stepText } from './format.ts';
import { easing, framing } from './framing.ts';
import { metersBetween } from './graph.ts';
import { onMove, placeDot, releaseDot } from './location.ts';
import { BELOW, STRIDE, appear, chase, drawAhead, drawNear, drawOthers, drawSlow, drawTurn, drawTurns, fit, focus, forDriving, letGo, map } from './map.ts';
import type { Place } from './places.ts';
import type { Route, Step } from './router.ts';
import type { Store, Voice } from './store.ts';
import { endNotice, inShell, notice } from './shell.ts';
import { TripLog, type Why } from './trip-log.ts';
import { closeSummary, compared, exactly, openSummary } from './trip-summary.ts';
import { canReport, openReport, recorder } from './usage.ts';
import { announcer } from './voice.ts';

const guide = $('#guide'), banner = $('#banner'), after = $('#after'), alertSign = $('#alert'), offer = $('#offer'), ahead = $('#ahead'), controls = $('#controls'), bar = $('#progress'), speedometer = $('#speed'), road = $('#road'), options = $('#options'), recenter = $('#recenter');
/** How often to look for faster ways and new traffic, in seconds. */
const LOOK = 60;
/** A faster way is worth mentioning from this many seconds, and this share of what is left. */
const WORTH = 120, WORTH_SHARE = 0.05;
/** How much of the road before and after the car tells which way the map turns, in meters: what is driven in some seconds, within limits. And which way the car itself points. */
const REACH = { seconds: 1.3, least: 14, most: 40, car: 7 };
const clamp = (v: number, least: number, most: number) => Math.min(most, Math.max(least, v));
/** Room to leave between the next turn and the edge of the map, in pixels. */
const MARGIN = 60;
/** Miles per hour over the limit that are let go. */
const TOLERANCE = 5;
/** Without a new position for this long, in seconds, the car is assumed to go on along the route. */
const SILENCE = 2.5;
/** A position this good, in meters, tells where the car really stands. Further than `off` from the start of the route, it needs another one. */
const SURE = { accuracy: 25, off: 40 };
/** The arrow over a turn begins this many meters before it, and ends this many after. */
const BEFORE = 40, AFTER = 55;

let apply: (() => void) | null = null;
/** The settings changed during the drive. */
export const useSettings = () => apply?.();
let end: (() => void) | null = null;
export const guiding = () => end !== null;
export function stopGuide() { end?.(); }

function open(cleanUp: () => void) {
  stopGuide();
  guide.hidden = false;
  guide.classList.remove('listing');
  document.body.classList.add('guiding');
  forDriving(true);
  for (const part of [after, alertSign, offer, controls, speedometer, road, recenter, options]) part.hidden = true;
  end = () => {
    end = null;
    guide.hidden = true;
    document.body.classList.remove('guiding', 'overview');
    banner.onpointerdown = null;
    drawTurn([]);
    forDriving(false);
    cleanUp();
  };
}
function button(name: IconName, label: string, act: () => void) {
  const b = el('button', { type: 'button', className: 'icon', ariaLabel: label, title: label }, icon(name));
  b.onclick = act;
  return b;
}
/** The lanes before a turn, with the right ones marked. */
export const laneRow = (s: Step, shown = true) =>
  el('div', { className: 'lanes' }, ...(shown && s.lanes ? s.lanes : []).map((l) => el('i', { className: l.use ? 'use' : '' }, icon(laneIcon(l, s.kind)))));
function showStep(s: Step, far: string, lanes = true) {
  banner.replaceChildren(icon(stepIcon(s)), el('div', {}, el('strong', { textContent: far }), el('span', { textContent: stepText(s) }), laneRow(s, lanes)));
}
/** The steps beside the map on a wide screen, and behind the bar at the bottom on a phone. */
function listSteps(steps: Step[], from: number, current: number, pick: (i: number) => void, skip?: () => void) {
  const next = steps.findIndex((s, i) => i >= from && s.kind === 'arrive');
  ahead.replaceChildren(...steps.slice(from).map((s, k) => {
    const b = el('button', { type: 'button' }, icon(stepIcon(s)), el('span', { textContent: stepText(s) }), el('em', { textContent: s.kind === 'arrive' ? '' : distance(s.meters) }));
    if (from + k === current) b.ariaCurrent = 'step';
    b.onclick = () => pick(from + k);
    const row = el('li', {}, b);
    // A stop that is no longer wanted. The destination itself is not one.
    if (skip && from + k === next && next < steps.length - 1) {
      const leaveOut = el('button', { type: 'button', className: 'skip', textContent: 'Skip this stop' });
      leaveOut.onclick = skip;
      row.append(leaveOut);
    }
    return row;
  }));
  ahead.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
}
/** Swiping over the banner goes through the steps. */
function onSwipe(act: (by: 1 | -1) => void) {
  banner.onpointerdown = (e) => {
    banner.setPointerCapture(e.pointerId);
    banner.onpointerup = (u) => { banner.onpointerup = null; const x = u.clientX - e.clientX; if (Math.abs(x) > 40) act(x < 0 ? 1 : -1); };
  };
}

/** Looks through the steps of a route, one by one. */
export function startPreview(route: Route, leave: () => void) {
  open(() => {});
  let i = 0, shown = false;
  const go = (to: number) => {
    if (to < 0 || to >= route.steps.length) return;
    i = to;
    const s = route.steps[i];
    showStep(s, i === 0 ? '' : distance(route.steps[i - 1].meters));
    drawTurn(around(route.points, s.at));
    listSteps(route.steps, 0, i, go);
    if (shown) focus(s.lon, s.lat, 17); else void appear(() => focus(s.lon, s.lat, 17, { animate: false }));
    shown = true;
    const back = button('previous', 'Previous step', () => go(i - 1)), on = button('next', 'Next step', () => go(i + 1)), out = button('close', 'Close', leave);
    back.disabled = i === 0;
    on.disabled = i === route.steps.length - 1;
    out.id = 'leave';
    bar.replaceChildren(back, el('div', { textContent: `Step ${i + 1} of ${route.steps.length}` }), on, out);
  };
  onSwipe((by) => go(i + by));
  go(0);
}

/** What guidance needs from the trip it belongs to. `passed` is how many legs of the route in use are behind. */
export interface Trip {
  /** A new route from a position to the stops still ahead. Gives nothing if there is none. */
  reroute(from: Place, passed: number): Promise<Choice | null>;
  /** The rest of the route with the times of now, and other ways to go. */
  look(from: Place, passed: number, route: Route): Promise<{ same: Route; others: Choice[]; banned: boolean; live: boolean } | null>;
  /** Goes another way that `look` found. */
  take(other: Choice, from: Place, passed: number): void;
  /** Leaves out the next stop. */
  skip(from: Place, passed: number): Promise<Choice | null>;
  /** Remembers where the car was left. */
  park(lon: number, lat: number): void;
  /** The settings of use during a drive. */
  options(): Node[];
  /** Whether they ask for another route than before. */
  changed(): boolean;
  /** The end of the route is reached. */
  arrived(): void;
  leave(): void;
}

/** Guides along a route. With `simulated`, a made-up car drives it instead of following the device. */
export function startDrive(first: Route, store: Store, trip: Trip, start: [lon: number, lat: number], simulated = false) {
  let drive = new Drive(first), latest: Progress | null = null, fix: Fix | null = null, listed: Step | null = null;
  let others: { choice: Choice; /** Where it leaves this route, in meters from the start, and in its own points. */ until: number; leaves: number }[] = [];
  /** The step being looked at instead of the next one. */
  let peeking: number | null = null;
  let view: 'follow' | 'overview' | 'free' = 'follow', looking = false, lookedAt = 0, heardAt = performance.now(), arrived = false, turned = '';
  /** How the trip goes against what was expected. A made-up drive has its own time, in seconds like the real one. */
  const log = new TripLog();
  let pretended = Date.now() / 1000;
  const time = () => (simulated ? pretended : Date.now() / 1000);
  let awake: WakeLockSentinel | null = null, stopped = false;

  // Voice
  const say = (text: string, alert = false) => {
    recorder.note('say', { text });
    if (store.voice === 'off' || (store.voice === 'alerts' && !alert)) return;
    announcer.say(text);
  };

  // The map
  /** Zoomed by hand, the map stays that way until it is told to go back to the car. While that is going on it does not follow, which would end it. */
  let kept: number | null = null, zooming = false;
  const zoom = () => {
    if (kept !== null) return kept;
    const p = latest!, now = performance.now(), box = map.getContainer().getBoundingClientRect(), middle = box.top + box.height * (0.5 + BELOW);
    // On a phone the next step covers the top of the map.
    const covered = Math.max(box.top, ...[banner, after, alertSign].map((part) => part.getBoundingClientRect()).filter((b) => b.height > 0 && b.left < box.right && b.right > box.left).map((b) => b.bottom));
    const best = framing(drive, p.along, pose(Infinity).bearing, { up: middle - covered - MARGIN, down: box.bottom - middle - MARGIN, side: box.width / 2 - MARGIN });
    zoomed = { level: near && zoomed ? easing(zoomed.level, best, Math.min(2, (now - zoomed.at) / 1000)) : best, at: now };
    return zoomed.level;
  };
  let zoomed: { level: number; at: number } | null = null;
  /** The map is at the car. From the whole route it goes there at once, and from then on it moves along. */
  let near = false;
  /** The car on its way from one position to the next: how far along the route it was, how much further it goes, and since when. `reach` is how much of the road tells the map which way to turn. */
  let way = { drive, to: null as Progress | null, from: 0, far: 0, began: 0, reach: REACH.least, more: 0 };
  const gone = (at: number) => clamp((at - way.began) / STRIDE, 0, 1);
  const pose = (at: number) => {
    // Another route may have been chosen since.
    const { drive } = way, { lost, lon, lat, bearing } = way.to!, t = gone(at), along = way.from + way.far * t;
    if (lost) return { lon, lat, bearing: store.northUp ? 0 : bearing };
    const s = drive.spot(along);
    return { lon: s.lon, lat: s.lat, bearing: store.northUp ? 0 : drive.heading(along, way.reach + way.more * t) };
  };
  const center = () => {
    if (!latest || zooming) return;
    const go = () => chase(pose, zoom(), near);
    if (near) go(); else void appear(go);
    near = true;
  };
  const rest = () => (latest ? [[latest.lon, latest.lat] as [number, number], ...drive.route.points.slice(drive.spot(latest.along).i + 1)] : drive.route.points);
  let away: (() => void) | null = null;
  const look = (to: typeof view) => {
    view = to;
    // Going back first returns to the car, and only then ends the drive.
    if (to === 'follow') { const done = away; away = null; done?.(); } else away ??= opened(() => { away = null; if (!stopped) look('follow'); });
    if (to === 'follow') { kept = zoomed = null; zooming = false; }
    if (to !== 'follow') letGo();
    recenter.hidden = to === 'follow';
    document.body.classList.toggle('overview', to === 'overview');
    showRoad();
    if (to === 'follow') { peeking = null; showNext(); center(); }
    if (to === 'overview') { map.setBearing(0); fit([...rest(), ...others.flatMap((o) => o.choice.route.points)]); }
    drawControls();
  };
  // Two fingers zoom.
  const dragged = (e: { originalEvent?: Event }) => { if (view !== 'free' && !(view === 'follow' && ((e.originalEvent as TouchEvent | undefined)?.touches?.length ?? 0) > 1)) look('free'); };
  // Not every turn of a wheel comes with its event, so whatever is not our own is by hand.
  const zoomStarts = (e: object) => { if (!('chasing' in e) && view === 'follow') { zooming = true; letGo(); } };
  const zoomEnds = () => {
    if (!zooming) return;
    zooming = false;
    if (view !== 'follow') return;
    kept = map.getZoom();
    recenter.hidden = false;
    // Not from within the event, as the map is still busy with it.
    setTimeout(() => { if (!stopped && view === 'follow') center(); });
  };
  /** How far along the route the car is drawn. */
  let drawnAt = 0, gliding = 0;
  /** From here on the route is drawn once. Before it, up to the car, it is drawn for every frame. */
  let cut = 0, trimming = 0;
  const drawCar = (along: number) => {
    drawnAt = along;
    const s = drive.spot(along);
    placeDot(s.lon, s.lat, drive.heading(along, REACH.car));
    drawNear(drive.part(along, cut + 20), drive.slowParts(along, cut + 20));
    drawArrow();
  };
  /** The turn being made, until the car is through it, or else the next one. It gets shorter as the car drives over it. */
  let arrow = '';
  const drawArrow = () => {
    const { steps } = drive.route, { turns } = drive;
    const i = peeking ?? turns.findIndex((at, k) => k > 0 && steps[k].kind !== 'arrive' && at + AFTER - 5 > drawnAt), at = turns[i];
    const from = peeking === null ? Math.max(at - BEFORE, drawnAt) : at - BEFORE, none = i < 0 || steps[i].kind === 'arrive' || latest?.arrived;
    const key = none ? '' : `${at} ${from}`;
    if (key === arrow) return;
    arrow = key;
    drawTurn(none ? [] : drive.part(from, at + AFTER));
  };
  /** Moves the car along the road between two positions, rather than in jumps. */
  const glide = (before: Progress | null, to: Progress) => {
    cancelAnimationFrame(gliding);
    const from = drawnAt, far = to.along - from, began = performance.now(), jumps = to.lost || !before || before.lost || far < 0 || far > 500;
    const reach = way.reach + way.more * gone(began), best = clamp((fix?.speed ?? 0) * REACH.seconds, REACH.least, REACH.most);
    way = { drive, to, from: jumps ? to.along : from, far: jumps ? 0 : far, began, reach, more: best - reach };
    if (to.lost) { placeDot(to.lon, to.lat, to.bearing); return; }
    if (to.along + Math.max(150, far * 2) > cut) drawRoute(to.along + Math.max(600, far * 6));
    if (jumps) { drawCar(to.along); return; }
    const frame = () => {
      const t = gone(performance.now());
      drawCar(from + far * t);
      if (t < 1) gliding = requestAnimationFrame(frame);
    };
    frame();
  };
  /** Draws the route from a distance on. The part before it is there already when this one gets shorter. */
  const drawRoute = (from: number) => {
    const wait = from > cut && cut > 0 ? 500 : 0;
    cut = Math.min(from, drive.length);
    clearTimeout(trimming);
    const draw = () => { drawAhead(drive.part(cut, Infinity)); drawSlow(drive.slowParts(cut, Infinity)); };
    if (wait) trimming = window.setTimeout(draw, wait); else draw();
  };

  // What is shown beside or over the map
  const showNext = () => {
    if (!latest) return;
    const { steps } = drive.route, i = peeking ?? latest.next, s = steps[i];
    if (latest.arrived && s.home) banner.replaceChildren(icon('home'), el('div', {}, el('span', { textContent: 'Welcome home' })));
    else showStep(s, latest.arrived ? '' : peeking === null ? distance(latest.toNext) : distance(steps[i - 1]?.meters ?? 0), peeking !== null || latest.toNext < 900);
    banner.classList.toggle('peeking', peeking !== null && peeking !== latest.next);
    // The turn right after, when there is little time between the two.
    const then = steps[i + 1], close = peeking === null && !latest.arrived && s.kind !== 'arrive' && s.meters < 400 && then;
    after.hidden = !close;
    if (close) after.replaceChildren('Then', icon(stepIcon(then)), el('span', { textContent: then.kind === 'arrive' ? 'arrive' : then.name }));
    drawArrow();
    const names = steps.slice(latest.next, latest.next + 3).filter((x) => x.kind !== 'arrive'), key = names.map((x) => x.at).join();
    if (key !== turned) { turned = key; drawTurns(names.map((x) => ({ lon: x.lon, lat: x.lat, text: x.name || stepText(x), icon: icon(stepIcon(x)) }))); }
  };
  const peek = (i: number) => {
    const { steps } = drive.route;
    if (!latest || i < latest.next || i >= steps.length) return;
    if (i === latest.next) { look('follow'); return; }
    peeking = i;
    look('free');
    showNext();
    guide.classList.remove('listing');
    unlist();
    focus(steps[i].lon, steps[i].lat, 16.5);
  };
  const list = () => { if (latest) listSteps(drive.route.steps, latest.next, -1, peek, () => void change((from, passed) => trip.skip(from, passed), true)); };
  /** The road being driven, under the car. */
  const showRoad = () => {
    road.textContent = latest ? drive.route.steps[latest.next - 1]?.name ?? '' : '';
    road.hidden = view !== 'follow' || !road.textContent || latest!.lost || latest!.arrived;
  };
  const took = () => { const s = log.summary(); return s ? `${exactly(s.seconds)}, ${compared(s.behind)}` : ''; };
  const showBar = () => {
    if (!latest) return;
    const p = latest, late = drive.route.stretches.length > 0 && drive.route.delay > 60 && !p.arrived;
    summary.replaceChildren(el('strong', { className: late ? 'late' : '', textContent: p.arrived ? 'Arrived' : duration(p.seconds) }),
      el('small', { textContent: p.arrived ? took() : `${distance(p.meters)} · ${arrival(p.seconds)}` }));
    const { fast, limit } = { fast: speed((fix?.speed ?? 0) * 2.23694), limit: p.mph ? speed(p.mph) : 0 };
    speedometer.hidden = fix?.speed == null || p.arrived;
    speedometer.classList.toggle('over', limit > 0 && fast > limit + speed(TOLERANCE));
    speedometer.replaceChildren(...(limit ? [el('div', { className: 'limit', ariaLabel: `Speed limit ${limit}` }, el('small', { textContent: 'Limit' }), String(limit))] : []),
      el('div', { ariaLabel: `Speed ${fast}` }, String(fast), el('small', { textContent: speedUnit() })));
  };
  const reporting = button('report', 'Report a problem', openReport);
  reporting.append(el('span', { textContent: 'Report' }));
  const destination = () => { const { steps } = drive.route, last = steps[steps.length - 1]; return last.home ? 'home' : last.name; };
  const summing = button('chart', 'Trip summary', () => openSummary(() => log.summary(), destination()));
  summing.append(el('span', { textContent: 'Summary' }));
  const settings = button('settings', 'Options', () => {
    if (!options.hidden) { hideOptions(); closed(); return; }
    const done = el('button', { type: 'button', className: 'plain main', textContent: 'Done' });
    done.onclick = () => settings.click();
    options.replaceChildren(...trip.options(), done);
    options.hidden = false;
    closed = opened(hideOptions);
  });
  settings.append(el('span', { textContent: 'Options' }));
  let closed = () => {};
  /** One new route for all that was changed, unless this ends the drive. */
  const hideOptions = () => {
    options.hidden = true;
    if (trip.changed()) wanted = true;
    queueMicrotask(() => renew());
  };
  const VOICES: Record<Voice, [IconName, string]> = { all: ['sound', 'Voice on'], alerts: ['alerts', 'Only alerts'], off: ['quiet', 'Voice off'] };
  function drawControls() {
    const voices = Object.keys(VOICES) as Voice[];
    const toggle = (name: IconName, label: string, text: string, on: boolean, act: () => void) => {
      const b = button(name, label, act);
      b.ariaPressed = String(on);
      b.append(el('span', { textContent: text }));
      return b;
    };
    const [sound, label] = VOICES[store.voice];
    const voice = toggle(sound, `${label}. Press to change.`, label, false, () => {
      store.voice = voices[(voices.indexOf(store.voice) + 1) % voices.length];
      if (store.voice === 'off') announcer.hush();
      drawControls();
    });
    voice.removeAttribute('aria-pressed');
    controls.replaceChildren(voice,
      toggle('overview', 'Whole route', 'Overview', view === 'overview', () => look(view === 'overview' ? 'follow' : 'overview')),
      toggle('compass', 'Keep north up', 'North up', store.northUp, () => { store.northUp = !store.northUp; if (view === 'follow') center(); drawControls(); }),
      summing, settings, ...(canReport ? [reporting] : []));
  }

  // Other ways
  const showOthers = () => drawOthers(others.map(({ choice, leaves }) => {
    const more = choice.route.seconds - (latest?.seconds ?? drive.route.seconds), size = duration(Math.abs(more));
    return { points: choice.route.points.slice(leaves), label: Math.abs(more) < 60 ? 'Similar time' : `${size} ${more > 0 ? 'slower' : 'faster'}` };
  }), (i) => take(others[i]));
  function take(other: (typeof others)[number]) {
    trip.take(other.choice, here(), latest?.passed ?? 0);
    follow(other.choice.route, 'faster');
  }
  /** Goes on with another route. */
  function follow(route: Route, why: Why) {
    drive = new Drive(route, log.underway || (fix?.speed ?? 0) > MOVING);
    others = [];
    listed = null;
    peeking = null;
    offer.hidden = true;
    showOthers();
    lookedAt = performance.now();
    latest = null;
    if (simulated) car = { along: 0 };
    drawnAt = cut = 0;
    arrow = '';
    drawRoute(600);
    drawCar(0);
    if (!simulated && fix) {
      const p = drive.move(fix);
      log.turn(why, time(), drive, p);
      log.move(time(), drive, p, fix.speed ?? 0);
      show(p);
    } else log.turn(why, time(), drive, { along: 0, seconds: drive.left(0) });
    if (view === 'overview') look('follow');
  }
  function suggest(other: (typeof others)[number], saves: number) {
    if (!offer.hidden) return;
    const yes = el('button', { type: 'button', className: 'plain main', textContent: 'Take it' }), no = el('button', { type: 'button', className: 'plain', textContent: 'No thanks' });
    yes.onclick = () => take(other);
    recorder.note('offer', { saves });
    no.onclick = () => { recorder.note('refuse', {}); offer.hidden = true; refused = performance.now(); };
    offer.replaceChildren(el('div', {}, el('strong', { textContent: `Save ${duration(saves)}` }), el('span', { textContent: 'There is a faster way now.' })), yes, no);
    offer.hidden = false;
    say(`There is a faster way now. It saves ${duration(saves).replace('min', 'minutes').replace(/^1 minutes/, 'a minute')}.`, true);
    setTimeout(() => { if (!stopped) offer.hidden = true; }, 20_000);
  }
  let refused = -Infinity;
  /** The position as the start of a trip. The direction only counts when moving. */
  const here = (): Place => ({ title: 'Your location', detail: '', lon: fix!.lon, lat: fix!.lat, live: true, ...(fix!.heading !== null && (fix!.speed ?? 0) > MOVING ? { heading: fix!.heading } : {}) });
  async function lookAround() {
    if (looking || !latest || latest.lost || latest.arrived || !fix) return;
    looking = true;
    lookedAt = performance.now();
    const mine = drive, from = here(), { passed } = latest, found = await trip.look(from, passed, drive.route).catch(() => null);
    looking = false;
    if (stopped || !found || drive !== mine || !latest) return;
    // Slower than expected, and now a turn on the way will be banned.
    if (found.banned) { void change((at, n) => trip.reroute(at, n)); return; }
    drive.renew(found.same);
    log.renew(drive);
    // Another way only counts until the place where it leaves this one.
    const own = new Map(drive.route.points.map((p, i) => [String(p), i]));
    others = found.others.flatMap((choice) => {
      const shared = choice.route.points.findIndex((p, i) => i > 0 && !own.has(String(p))), i = shared > 1 ? own.get(String(choice.route.points[shared - 1]))! : 0;
      return [{ choice, until: i > 0 ? drive.at(i) : mine.at(drive.spot(latest!.along).i) + 60, leaves: i > 0 ? shared - 1 : 0 }];
    });
    showOthers();
    // Only the traffic along it is different.
    drawNear(drive.part(drawnAt, cut + 20), drive.slowParts(drawnAt, cut + 20));
    drawSlow(drive.slowParts(cut, Infinity));
    const left = latest.seconds, best = [...others].sort((a, b) => a.choice.route.seconds - b.choice.route.seconds)[0], saves = best ? left - best.choice.route.seconds : 0;
    if (found.live && saves > Math.max(WORTH, left * WORTH_SHARE) && performance.now() - refused > 600_000) suggest(best, saves);
  }
  /** Changes the trip on the way, such as after leaving the route. */
  async function change(act: (from: Place, passed: number) => Promise<Choice | null>, anew = false) {
    if (looking || !fix || !latest) return;
    looking = true;
    banner.replaceChildren(el('div', {}, el('span', { textContent: 'Finding a new route…' })));
    after.hidden = offer.hidden = true;
    const found = await act(here(), latest.passed).catch(() => null);
    looking = false;
    if (stopped) return;
    // Another trip than before takes another time.
    if (found) follow(found.route, anew ? 'changed' : 'left'); else { recorder.note('no route', {}); message('No route from here'); }
  }

  /** The notification of the app around the page. */
  const inform = (p: Progress, s: Step) => notice({
    icon: stepIcon(s), done: Math.round((100 * p.along) / drive.length),
    title: p.arrived ? 'Arrived' : p.lost ? 'Finding a new route' : `${distance(p.toNext)} · ${stepText(s)}`,
    far: p.arrived || p.lost ? '' : distance(p.toNext),
    text: p.arrived ? s.name : `${duration(p.seconds)} · ${distance(p.meters)} · arrive ${arrival(p.seconds)}`,
  }, trip.leave);
  function show(p: Progress) {
    const before = latest;
    latest = p;
    glide(before, p);
    if (view === 'follow') center();
    const s = drive.route.steps[p.next];
    if (s !== listed) { listed = s; if (peeking !== null && peeking <= p.next) peeking = null; list(); }
    if (p.say) say(p.say);
    showAlert(p);
    showBar();
    showRoad();
    if (!simulated) inform(p, s);
    const passed = others.length;
    others = others.filter((o) => o.until > p.along);
    if (others.length !== passed) showOthers();
    if (p.lost) { void change((from, n) => trip.reroute(from, n)); return; }
    if (looking && banner.querySelector('strong') === null) return;
    showNext();
    if (p.arrived && !arrived) { trip.arrived(); if (store.voice !== 'off') chime(); finish(); }
    arrived = p.arrived;
  }
  const lookout = new Lookout();
  let signed = '';
  /** The sign for trouble ahead. */
  function showAlert(p: Progress) {
    lookForAlerts(p.lon, p.lat);
    const fast = fix?.speed ?? 0;
    // Not along with a turn.
    const a = p.lost || p.arrived ? null : lookout.next(drive, alerts.now, p.along, fast, !p.say && !announcer.speaking && p.toNext > fast * 10);
    alertSign.hidden = !a;
    if (!a) { signed = ''; return; }
    const { alert: { id, kind, title, where, since }, meters, say: words } = a, text = `${title} · ${distance(meters)}`;
    if (signed !== id + text) {
      signed = id + text;
      alertSign.replaceChildren(alertPicture(kind), el('div', {}, el('strong', { textContent: text }), el('small', { textContent: `${where} · ${ago(since)}` })));
    }
    if (words) { recorder.note('alert', { kind, title, where, meters }); say(words, true); }
  }
  function finish() {
    const s = log.summary();
    if (s) {
      const { samples: _, marks, ...most } = s, { seconds, expected, stood, waits, causes } = s;
      recorder.note('arrive', { ...most, marks, pace: log.pace });
      if (!simulated) store.addTrip({ at: Math.round(s.began), seconds, expected, stood, waits, causes, pace: log.pace });
    } else recorder.note('arrive', {});
    const { steps } = drive.route, last = steps[steps.length - 1], keep = el('button', { type: 'button', className: 'plain' }, icon('parking'), 'Save parking spot');
    keep.onclick = () => { trip.park(fix!.lon, fix!.lat); keep.textContent = 'Saved as “Parked car”'; keep.disabled = true; };
    offer.hidden = true;
    // Nobody loses the car at home.
    const told = [...(last.side ? [el('span', { textContent: `On the ${last.side}` })] : []), ...(last.home || simulated ? [] : [keep])];
    openSummary(() => log.summary(), destination(), {
      title: last.home ? 'Welcome home' : `Arrived${destination() && ` at ${destination()}`}`, told,
      // What closed it may have ended the drive as well.
      done: () => queueMicrotask(() => { if (!stopped) trip.leave(); }),
    });
    others = [];
    showOthers();
  }
  /** Where the route in use was asked for from, until the car sets off. */
  let from = start;
  const moved = (at: Fix) => { fix = at; heardAt = performance.now(); bar.classList.remove('deaf');
    const p = drive.move(at);
    if (!log.underway && at.accuracy <= SURE.accuracy) {
      if ((at.speed ?? 0) > MOVING) log.begin(time(), drive, p);
      // The route was made from a rough position, or the car is parked somewhere else than where it was asked for.
      else if (!simulated && !looking && metersBetween(at.lon, at.lat, ...from) > SURE.off) { from = [at.lon, at.lat]; latest ??= p; void change((place, passed) => trip.reroute(place, passed), true); }
    }
    recorder.note('fix', { ...at, along: p.along, next: p.next, lost: p.lost, left: p.seconds });
    log.move(time(), drive, p, at.speed ?? 0);
    show(p);
  };

  // A made-up car, for trying out a route without driving it.
  let car = { along: 0 }, hurry = 1;
  const pretend = () => {
    const v = drive.pace(car.along);
    pretended += hurry;
    car.along = Math.min(drive.length, car.along + v * hurry);
    const s = drive.spot(car.along);
    moved({ lon: s.lon, lat: s.lat, accuracy: 5, speed: car.along < drive.length ? v : 0, heading: s.bearing });
  };
  const tick = () => {
    renew();
    if (simulated && !looking) pretend();
    const now = performance.now();
    if (!simulated && now - heardAt > SILENCE * 1000 && latest && !latest.arrived) {
      const p = drive.coast(1);
      if (p) show(p);
      bar.classList.toggle('deaf', now - heardAt > 8000 && (fix?.speed ?? 0) > MOVING);
    }
    if (now - lookedAt > LOOK * 1000 && (inShell || document.visibilityState === 'visible')) void lookAround();
  };

  const stayAwake = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { if (stopped) void l.release(); else awake = l; }).catch(() => {}); };
  const summary = el('button', { type: 'button', className: 'summary', ariaLabel: 'Show or hide the steps' });
  let unlist = () => {};
  // On a wide screen the steps are always there.
  summary.onclick = () => {
    if (guide.classList.toggle('listing')) { if (innerWidth <= 700) unlist = opened(() => guide.classList.remove('listing')); } else unlist();
  };
  const message = (text: string) => { after.hidden = true; banner.replaceChildren(el('div', {}, el('span', { textContent: text }))); };

  let ending = () => {};
  /** Another route is wanted as soon as the last search for one is done. */
  let wanted = false;
  open(() => {
    apply = null;
    stopped = true;
    recorder.note('end', { arrived });
    recorder.pretend = false;
    void recorder.flush().then(() => recorder.send()).catch((e) => console.warn(e));
    ending();
    clearInterval(timer);
    cancelAnimationFrame(gliding);
    clearTimeout(trimming);
    drawNear([], []);
    letGo();
    map.off('dragstart', dragged);
    map.off('zoomstart', zoomStarts);
    map.off('zoomend', zoomEnds);
    document.removeEventListener('visibilitychange', stayAwake);
    void awake?.release();
    endNotice();
    closeSummary();
    announcer.hush();
    drawTurns([]);
    releaseDot();
    // Whoever ends this turns the map north again, along with where it goes next.
    map.stop();
  });
  apply = () => { drawControls(); if (latest) { showBar(); showNext(); list(); } };
  const renew = () => {
    if (!wanted || stopped || looking || !latest || latest.lost || latest.arrived) return;
    wanted = false;
    void change((from, passed) => trip.reroute(from, passed), true);
  };
  const out = button('close', 'End', trip.leave);
  out.id = 'leave';
  const rate = el('button', { type: 'button', className: 'icon rate', title: 'Speed of the simulation', textContent: '1×' });
  rate.onclick = () => { hurry = hurry === 1 ? 4 : hurry === 4 ? 10 : 1; rate.textContent = `${hurry}×`; };
  bar.replaceChildren(summary, ...(simulated ? [rate] : []), out);
  bar.classList.remove('deaf');
  ahead.replaceChildren();
  controls.hidden = false;
  drawControls();
  drawOthers([], () => {});
  message('Waiting for your position…');
  recenter.onclick = () => look('follow');
  onSwipe((by) => peek((peeking ?? latest?.next ?? 0) + by));
  map.on('dragstart', dragged);
  map.on('zoomstart', zoomStarts);
  map.on('zoomend', zoomEnds);
  document.addEventListener('visibilitychange', stayAwake);
  stayAwake();
  // The first look comes soon, so that other ways show up early.
  lookedAt = performance.now() - (LOOK - 3) * 1000;
  const timer = setInterval(tick, 1000);
  if (simulated) tick();
  else {
    ending = onMove((at) => moved({ lon: at.longitude, lat: at.latitude, accuracy: at.accuracy, speed: at.speed, heading: Number.isNaN(at.heading) ? null : at.heading }), (e) => message(e.message));
  }
}
