// What a window is doing: idle, working, done (finished, not looked at yet), waiting, error.
// Worked out only from what any terminal can see: the window title, the text on screen, and what runs in front.
export const initial = { state: 'idle', label: '', since: 0, retrying: false };
const to = (state, label, now, retrying = false) => ({ state, label, since: now, retrying });
const SHORT = 3000; // a command that ends sooner is not worth announcing

const LATE = 3000;

// Claude Code (and others) put a spinner in the title while working; Claude shows ✳ when it stops.
export const titleSays = t => /^[◐◑◒◓⠁-⣿]/u.test(t) ? 'busy' : /^✳/u.test(t) ? 'ready' : null;

const rule = l => /^[\s│]*[─╌]{8}/.test(l);
export function readScreen(lines) {
  const last = lines.findLastIndex(l => /^\s*❯/.test(l));
  const menu = last >= 0 && /^\s*❯\s+\d+\.\s/.test(lines[last]) && !rule(lines[last + 1] || ''); // a rule below means it is the input box
  const box = lines.findLastIndex((l, i) => /^❯/.test(l) && rule(lines[i - 1] || ''));
  const above = box < 0 ? lines : lines.slice(0, box);
  const turn = above.slice(above.findLastIndex(l => /^❯\s+\S/.test(l)) + 1).join(' ').replace(/\s+/g, ' ');
  const m = [...turn.matchAll(/([^✻✢✳✶✽·*]*)· retrying in [^·]{1,12}· attempt (\d+)\/(\d+)/g)].pop();
  return { menu,
    retry: m ? { net: /connect|network|offline|timed? ?out|socket|ECONN|ENOTFOUND|EAI_AGAIN/i.test(m[1]), n: +m[2], of: +m[3] } : null,
    error: /∷ API Error/.test(turn) ? 'API error' : /Please run \/login/.test(turn) ? 'login needed' : null };
}

// o: { title: 'busy'|'ready'|null, menu, retry, error, running, raw, secret }, seen: the user is looking at it now
export function next(s, o, seen, now) {
  const same = (state, label = '') => s.state === state && s.label === label ? s : to(state, label, now);
  const finish = () => seen ? { ...to('idle', '', now), ended: now } : to('done', '', now);
  const active = s.state === 'working' || s.state === 'waiting' || s.retrying;
  if (!o.running) return s.state === 'working' && now - s.since >= SHORT || s.retrying ? finish() : active ? to('idle', '', now) : s;
  if (o.title === 'busy') {
    if (!o.retry) return same('working');
    const label = `${o.retry.net ? 'disconnected' : 'API error'}, retry ${o.retry.n} of ${o.retry.of}`;
    return s.label === label ? s : to('error', label, s.retrying ? s.since : now, true);
  }
  if (o.title === 'ready') {
    // A question can be drawn a moment after the title says it stopped; later than that, it is a menu you opened yourself.
    if (o.menu && (active || s.state === 'done' || now - s.ended < LATE)) return same('waiting', 'needs an answer');
    return active ? (o.error ? to('error', o.error, now) : finish()) : s;
  }
  if (o.secret) return same('waiting', 'needs a password');
  if (o.raw) return active ? to('idle', '', now) : s; // an editor, a prompt, ssh: it waits for keys
  return same('working');
}
export const onSeen = (s, now) => s.state === 'done' ? to('idle', '', now) : s;

// After a restart each window says which Claude session it had: the name, then the ID alone on its line, easy to double-click and copy.
const clean = t => String(t || '').replace(/[\x00-\x1f\x7f-\x9f]/g, '');
export function sessionNote(session, cwd) {
  if (!session?.id) return [];
  const { name, dir, id } = session;
  return [`Last session${name ? ': ' + clean(name) : ''}${dir && dir !== cwd ? ' (in ' + clean(dir) + ')' : ''}`, clean(id)]; // it only resumes from the folder it started in
}

const ORDER = ['waiting', 'error', 'done'];
export const needsYou = s => ORDER.includes(s.state) && !s.retrying;
export function nextIndex(states, focus) { // waiting first, then errors, then finished
  for (const k of ORDER) { const i = states.findIndex((s, i) => i !== focus && s.state === k && !s.retrying); if (i >= 0) return i; }
  return -1;
}

// Account limits arrive from every window, some of them old. Within one period usage only grows, so the higher value is newer.
const ends = l => typeof l?.resets_at === 'number' ? l.resets_at * 1000 : Date.parse(l?.resets_at) || 0;
export const newerLimit = (a, b) => b?.used_percentage == null ? a : !a || ends(b) > ends(a) || ends(b) === ends(a) && b.used_percentage >= a.used_percentage ? b : a;
export const limitNow = (l, now) => l && !(ends(l) && ends(l) < now) ? l.used_percentage : null;
