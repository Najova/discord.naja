// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app so the
// converter reads old .const/.conca bots exactly as the app did.
// Construct: the shared IR (intermediate form). Both script languages (Construct .const and ConsCompact .conca) parse to
// it and print from it; the chart and the runtime work only from it. Plain data (JSON-safe), no Electron, no Node APIs.
//
// Script     { trigger, body: Stmt[] }
// Trigger    { type: 'slash', name, description, options: [{ name, type, description, required }] }
//            { type: 'prefix', name, aliases: [] }
//            { type: 'event', event: 'memberJoin'|'memberLeave'|'messageCreate'|'reactionAdd'|'buttonClick', filter: string|null }
// Stmt       { k: 'reply', to: 'reply'|'channel'|'dm', text: Expr|null, embed: Embed|null, buttons: Button[], ephemeral }
//            { k: 'if', cond: Expr, then: Stmt[], else: Stmt[]|null }
//            { k: 'require', cond: Expr, error: Expr|null }       (only go on when cond holds; else say error and stop)
//            { k: 'set', v: VarRef, value: Expr }  { k: 'unset', v: VarRef }
//            { k: 'switch', value: Expr, cases: [{ values: Expr[], body: Stmt[] }], default: Stmt[]|null, line }   (first case that lists a value equal to `value` runs, no fall-through; equal like ==)
//            { k: 'stop' }  { k: 'do', fn, args: Expr[] }  { k: 'comment', text }
// Embed      { title, description, color ('#rrggbb'|null), fields: [{ name, value, inline }], footer, thumbnail, image, author }
// Button     { label: Expr, id: string|null, style: 'blue'|'grey'|'green'|'red'|'link', url: Expr|null }
// VarRef     { scope: 'temp'|'user'|'member'|'server'|'global', name, target?: Expr|null, server?: Expr|null, more?: Expr[] }
//             Ids (all optional, left out when empty; empty or missing = the author / the server the script ran in):
//               user:   target = user id,  more = extra user ids (set and clear only: the same change for each)
//               member: target = user id, server = server id,  more = extra user ids (on that server)
//               server: server = server id,  more = extra server ids (set and clear only)
// Expr       { t: 'num', v } { t: 'bool', v } { t: 'str', parts: (string|Expr)[] } { t: 'var', ...VarRef }
//            { t: 'call', fn, args: Expr[] } { t: 'bin', op, a, b } { t: 'not', a }
// Statements get an `id` (their path: n0, n1.t0, n1.e2) after parsing; the chart and the run trace use it.

export class ConstructError extends Error {
  constructor(message, line = 0, col = 0) {
    super(line ? `Line ${line}, column ${col}: ${message}` : message);
    this.name = 'ConstructError'; this.plain = message; this.line = line; this.col = col;
  }
}

export const EVENTS = {
  memberJoin: 'member joins', memberLeave: 'member leaves', messageCreate: 'message is sent', reactionAdd: 'reaction is added', buttonClick: 'button is clicked',
};
export const OPTION_TYPES = ['text', 'number', 'whole', 'yesno', 'user', 'channel', 'role'];
export const BUTTON_STYLES = ['blue', 'grey', 'green', 'red', 'link'];
export const ARITH = ['+', '-', '*', '/', '%'], COMPARE = ['==', '!=', '<', '>', '<=', '>='], LOGIC = ['and', 'or'];
export const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const COMMAND_NAME = /^[a-z0-9_-]{1,32}$/;

export const num = (v) => ({ t: 'num', v: Number(v) });
export const str = (...parts) => ({ t: 'str', parts: parts.filter((p) => p !== '') });
export const call = (fn, ...args) => ({ t: 'call', fn, args });
export const blankEmbed = () => ({ title: null, description: null, color: null, fields: [], footer: null, thumbnail: null, image: null, author: null });
export const reply = (text, more = {}) => ({ k: 'reply', to: 'reply', text, embed: null, buttons: [], ephemeral: false, ...more });

/** Give each statement its path id (n0, n1.t0 ...). Returns the script. */
export function assignIds(script) {
  const walk = (list, pre) => list.forEach((s, i) => {
    s.id = `${pre}${i}`;
    if (s.k === 'if') { walk(s.then, `${s.id}.t`); if (s.else) walk(s.else, `${s.id}.e`); }
    if (s.k === 'switch') { s.cases.forEach((c, n) => walk(c.body, `${s.id}.c${n}.`)); if (s.default) walk(s.default, `${s.id}.d`); }
  });
  walk(script.body, 'n');
  return script;
}

/** Every statement with its parent list and index, depth first. */
export function* statements(list, parent = null) {
  for (let i = 0; i < list.length; i++) {
    const s = list[i]; yield { s, list, i, parent };
    if (s.k === 'if') { yield* statements(s.then, s); if (s.else) yield* statements(s.else, s); }
    if (s.k === 'switch') { for (const c of s.cases) yield* statements(c.body, s); if (s.default) yield* statements(s.default, s); }
  }
}
export const findStmt = (script, id) => { for (const x of statements(script.body)) if (x.s.id === id) return x; return null; };

/** A canonical copy for comparing two IRs: no ids, a numeric one-part string becomes a number, empty texts become null. */
export function canonical(node) {
  if (Array.isArray(node)) return node.map(canonical);
  if (!node || typeof node !== 'object') return node;
  if (node.t === 'str') {
    const parts = []; for (const p of node.parts) { if (typeof p === 'string') { if (typeof parts[parts.length - 1] === 'string') parts[parts.length - 1] += p; else if (p) parts.push(p); } else parts.push(canonical(p)); }
    if (parts.length === 1 && typeof parts[0] === 'string' && /^-?\d{1,15}(\.\d+)?$/.test(parts[0])) return { t: 'num', v: Number(parts[0]) };
    if (parts.length === 1 && typeof parts[0] === 'string' && /^(true|false)$/.test(parts[0])) return { t: 'bool', v: parts[0] === 'true' };
    if (parts.length === 1 && typeof parts[0] === 'object') return parts[0];
    return { t: 'str', parts };
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) { if (k === 'id' || k === 'lang' || k === 'line' || k === 'elif' || k === 'top') continue; out[k] = canonical(v); }
  if (node.k === 'reply' && out.text && out.text.t === 'str' && !out.text.parts.length) out.text = null;
  return out;
}

export const clone = (x) => JSON.parse(JSON.stringify(x));

/** A short label of a trigger for the tree and the chart. */
export function triggerLabel(tr, prefix = '!') {
  if (!tr) return '(no trigger)';
  if (tr.type === 'slash') return `/${tr.name}`;
  if (tr.type === 'prefix') return `${prefix}${tr.name}`;
  if (tr.type === 'event') return tr.event === 'buttonClick' && tr.filter ? `button "${tr.filter}" is clicked` : EVENTS[tr.event] || tr.event;
  return '?';
}
