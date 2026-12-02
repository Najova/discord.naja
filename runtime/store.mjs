// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app, so
// discord keeps bot variables and intents exactly as the app does.
// Construct: the bot's variables, kept in one local JSON file. A user variable is kept once per person (the same on every
// server), a member variable per person on each server, a server variable per server, a global variable once for the whole bot. Node only (no Electron), so an exported bot or a
// server host can use it as it is. Writes are batched and atomic (a .tmp file renamed over the old one).
import fs from 'node:fs';
import path from 'node:path';

export const SCOPES = ['user', 'member', 'server', 'global'];
const empty = () => ({ user: {}, member: {}, server: {}, global: {} });

/** file: where to keep the data (null = memory only). */
export function createStore(file = null, { delay = 250 } = {}) {
  let data = empty(), timer = null;
  if (file && fs.existsSync(file)) {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Older files (before member variables) kept 'user' per server and person as "server/person": those are member variables now.
      data = d.member ? { user: d.user || {}, member: d.member, server: d.server || {}, global: d.global || {} } : { user: {}, member: d.user || {}, server: d.server || {}, global: d.global || {} };
    }
    catch (e) { fs.copyFileSync(file, `${file}.unreadable-${Date.now()}`); } // a damaged file is kept aside, never lost
  }
  const bucket = (scope, { guild = 'dm', user = 'unknown' } = {}, make = false) => {
    if (scope === 'global') return data.global;
    const key = scope === 'member' ? `${guild}/${user}` : scope === 'user' ? user : guild, root = data[scope];
    if (!root) throw new Error(`Unknown variable scope ${scope}.`);
    if (!root[key] && make) root[key] = {};
    return root[key] || null;
  };
  const write = () => {
    timer = null; if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1)); fs.renameSync(`${file}.tmp`, file);
  };
  const later = () => { if (!file) return; if (timer) clearTimeout(timer); timer = setTimeout(write, delay); timer.unref?.(); };
  const listeners = new Set();
  const changed = (row) => { later(); for (const f of listeners) f(row); };
  return {
    file,
    has(scope, name, keys) { const b = bucket(scope, keys); return !!b && Object.prototype.hasOwnProperty.call(b, name); },
    get(scope, name, keys) { const b = bucket(scope, keys); return b && Object.prototype.hasOwnProperty.call(b, name) ? b[name] : ''; },
    set(scope, name, value, keys) { bucket(scope, keys, true)[name] = value; changed({ scope, name, value, ...keys }); },
    del(scope, name, keys) {
      const b = bucket(scope, keys); if (!b || !(name in b)) return false; delete b[name];
      if (scope !== 'global' && !Object.keys(b).length) delete data[scope][scope === 'member' ? `${keys.guild ?? 'dm'}/${keys.user ?? 'unknown'}` : scope === 'user' ? (keys.user ?? 'unknown') : (keys.guild ?? 'dm')];
      changed({ scope, name, value: undefined, ...keys }); return true;
    },
    /** Every variable as a row: { scope, guild, user, name, value }. */
    list() {
      const rows = [];
      for (const [user, vars] of Object.entries(data.user)) for (const [name, value] of Object.entries(vars)) rows.push({ scope: 'user', guild: null, user, name, value });
      for (const [k, vars] of Object.entries(data.member)) { const [guild, user] = k.split('/'); for (const [name, value] of Object.entries(vars)) rows.push({ scope: 'member', guild, user, name, value }); }
      for (const [guild, vars] of Object.entries(data.server)) for (const [name, value] of Object.entries(vars)) rows.push({ scope: 'server', guild, user: null, name, value });
      for (const [name, value] of Object.entries(data.global)) rows.push({ scope: 'global', guild: null, user: null, name, value });
      return rows;
    },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    flush() { if (timer) { clearTimeout(timer); write(); } else if (file && !fs.existsSync(file)) write(); },
    raw: () => data,
  };
}
