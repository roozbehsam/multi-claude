// The settings box: environment variables that every new window starts with. None are needed; add and remove them freely.
export const goodName = n => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n);
// "export NAME='value'" pasted into the name field -> its two parts
export function split(text) {
  const m = text.trim().match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s); if (!m) return null;
  return [m[1], m[2].trim().replace(/^(['"])(.*)\1$/s, '$2')];
}
// rows: [name, value] pairs -> { vars } or { problem }
export function check(rows) {
  const vars = {};
  for (const [n, value] of rows) {
    const name = n.trim(); if (!name && !value) continue;
    if (!name) return { problem: 'One value has no name.' };
    if (!goodName(name)) return { problem: `“${name}” is not a valid name. Use letters, numbers and _, and do not start with a number.` };
    if (Object.hasOwn(vars, name)) return { problem: `${name} is there twice.` };
    vars[name] = value;
  }
  return { vars };
}

export function startSettings({ api, el, $, refocus }) {
  const box = $('#setbox'), list = $('#envlist');
  function add(name = '', value = '') {
    const row = el('div', 'env'), n = el('input'), v = el('input'), show = el('button', '', 'Show'), x = el('button', '', 'Remove');
    n.value = name; n.placeholder = 'NAME'; n.spellcheck = false; n.setAttribute('aria-label', 'Name');
    v.value = value; v.placeholder = 'value'; v.type = 'password'; v.autocomplete = 'off'; v.spellcheck = false; v.setAttribute('aria-label', 'Value');
    show.type = x.type = 'button';
    show.onclick = () => { const hidden = v.type === 'password'; v.type = hidden ? 'text' : 'password'; show.textContent = hidden ? 'Hide' : 'Show'; };
    x.onclick = () => { row.remove(); $('#envadd').focus(); };
    n.onpaste = e => { const p = split(e.clipboardData.getData('text')); if (p) { e.preventDefault(); [n.value, v.value] = p; v.focus(); } };
    row.append(n, v, show, x); list.append(row); return n;
  }
  const say = text => { $('#envproblem').textContent = text; };
  $('#settings').onclick = async () => { const vars = await api.getenv(); list.replaceChildren(); for (const [n, v] of Object.entries(vars)) add(n, v); say(''); box.showModal(); };
  $('#envadd').onclick = () => add().focus();
  $('#setform').onsubmit = async e => {
    e.preventDefault(); const r = check([...list.children].map(row => [...row.querySelectorAll('input')].map(i => i.value)));
    if (r.problem) return say(r.problem);
    try { await api.setenv(r.vars); box.close(); } catch (err) { say('Could not save: ' + err.message); }
  };
  $('#setcancel').onclick = $('#setclose').onclick = () => box.close(); box.onclose = () => { list.replaceChildren(); refocus(); };
}
