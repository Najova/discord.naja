// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app so the
// converter reads old .const/.conca bots exactly as the app did.
// ConsCompact (.conca): Construct's compact $function[a;b] language. It reads top to bottom. Plain text lines (with
// $functions inside them) build the message to send, together with $title, $description, $addField, $addButton and the
// like; the message is sent where it ends: at the next statement line, at $reply, or at the end of the script.
// Statements ($if, $switch, $setUserVar, $onlyIf, $stop ...) each stand on their own line. Parses to the shared IR (ir.mjs).
// Variable ids come after the name (and value): $getMemberVar[apples;user_id;server_id], $setUserVar[apples;5;user1;user2]. Empty = the author / this server.
//
//   $slashCommand[daily;Collect your daily coins]
//   $cooldown[86400;Come back in $cooldownLeft seconds.]
//   $setUserVar[coins;$sum[$getUserVar[coins];100]]
//   You now have $getUserVar[coins] coins.
//
// The $name[a;b] form and several names come from Bot Designer for Discord and aoi.js (Apache-2.0); the functions and
// their behaviour are Construct's own. Escapes: \; \[ \] \$ \\ \n \s (a space that stays, as in $split[$message;\s;words]) and, inside conditions, \= \! \< \> \& \|.
import { ConstructError, EVENTS, OPTION_TYPES, BUTTON_STYLES, VAR_NAME, COMMAND_NAME, assignIds, blankEmbed } from './ir.mjs';
import { FUNCTIONS, BY_CC1 } from './functions.mjs';
import { COLOR_NAMES, checkOptionRefs } from './conp.mjs';

const ESC = '\\$[];=!<>&|ns';
const HEADERS = ['slashCommand', 'slashOption', 'prefixCommand', 'event'];
const CONTROL = ['if', 'elseIf', 'else', 'endif', 'switch', 'case', 'default', 'endswitch', 'onlyIf', 'stop', 'c'];
const SETTERS = ['setUserVar', 'setMemberVar', 'setServerVar', 'setGlobalVar', 'setVar', 'deleteUserVar', 'deleteMemberVar', 'deleteServerVar', 'deleteGlobalVar', 'deleteVar', 'deleteTempVar'];
const MESSAGE = ['title', 'description', 'color', 'addField', 'footer', 'thumbnail', 'image', 'author', 'addButton', 'ephemeral', 'sendTo', 'reply'];
const VALUES = ['getUserVar', 'getMemberVar', 'getServerVar', 'getGlobalVar', 'getVar', 'var', 'sum', 'sub', 'multi', 'divide', 'modulo', 'math', 'checkCondition', 'not', 'and', 'or'];
/** The language's own words (not in the function table), for the editor's word list and colours. */
export const CC1_WORDS = [...HEADERS, ...CONTROL, ...SETTERS, ...MESSAGE, ...VALUES];
const WORD = Object.fromEntries(CC1_WORDS.map((w) => [w.toLowerCase(), w]));
const ARITH_FN = { sum: '+', sub: '-', multi: '*', divide: '/', modulo: '%' }, FN_OF = Object.fromEntries(Object.entries(ARITH_FN).map(([k, v]) => [v, k]));
const EMBED_FN = { title: 'title', description: 'description', footer: 'footer', thumbnail: 'thumbnail', image: 'image', author: 'author' };
const EVENT_NAMES = Object.fromEntries(Object.keys(EVENTS).map((e) => [e.toLowerCase(), e]));

// ---------------------------------------------------------------- reading the text into calls and text
function scan(src) {
  src = src.replace(/\r\n?/g, '\n');
  const starts = [0]; for (let k = 0; k < src.length; k++) if (src[k] === '\n') starts.push(k + 1);
  const where = (at) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= at) lo = m; else hi = m - 1; } return { line: lo + 1, col: at - starts[lo] + 1 }; };
  const err = (m, at) => { const w = where(at); throw new ConstructError(m, w.line, w.col); };
  let i = 0;
  function seq(inArg) {
    const segs = []; let buf = '', bufAt = i;
    const flush = () => { if (buf) segs.push({ k: 'text', s: buf, at: bufAt }); buf = ''; };
    while (i < src.length) {
      const c = src[i];
      if (inArg && (c === ';' || c === ']')) break;
      if (c === '\\' && i + 1 < src.length && ESC.includes(src[i + 1])) { flush(); segs.push({ k: 'text', s: src[i + 1] === 'n' ? '\n' : src[i + 1] === 's' ? ' ' : src[i + 1], lit: true, at: i }); i += 2; bufAt = i; continue; }
      if (c === '$' && /[A-Za-z]/.test(src[i + 1] || '')) {
        flush(); const at = i; i++;
        const name = src.slice(i).match(/^[A-Za-z0-9_]+/)[0]; i += name.length;
        let args = null;
        if (src[i] === '[') {
          i++; args = [];
          while (true) {
            const a = seq(true); args.push(a);
            if (i >= src.length) err(`$${name}[ has no closing ].`, at);
            if (src[i] === ';') { i++; continue; }
            i++; break;
          }
          if (args.length === 1 && !args[0].length) args = [];
        }
        segs.push({ k: 'call', name, args, at }); bufAt = i; continue;
      }
      if (!buf) bufAt = i; buf += c; i++;
    }
    flush(); return segs;
  }
  const top = seq(false);
  if (i < src.length) err(`A ${src[i]} with nothing to close. Write \\${src[i]} for a plain ${src[i]}.`, i);
  return { top, where, err };
}

// ---------------------------------------------------------------- calls and values
class Reader {
  constructor(sc) { this.where = sc.where; this.err = sc.err; }
  canon(seg) {
    const low = seg.name.toLowerCase();
    if (WORD[low]) return { word: WORD[low] };
    if (BY_CC1[low]) return { fn: BY_CC1[low] };
    const w = Object.keys(BY_CC1).concat(Object.keys(WORD)).filter((n) => low.startsWith(n) && n.length > 2).sort((a, b) => b.length - a.length)[0];
    const hint = w ? ` If you meant $${(BY_CC1[w]?.cc1 || WORD[w])} followed by text, write $${(BY_CC1[w]?.cc1 || WORD[w])}[]${seg.name.slice(w.length)}.` : '';
    return this.err(`Unknown function $${seg.name}.${hint}`, seg.at);
  }
  isStatement(seg) {
    const c = this.canon(seg);
    if (c.fn) return c.fn.kind === 'action';
    if (c.word === 'var') return (seg.args || []).length >= 2;
    return !VALUES.includes(c.word);
  }
  plain(segs, what, at) {
    if (segs.some((s) => s.k === 'call')) this.err(`${what} must be plain text, without $functions.`, segs.find((s) => s.k === 'call').at);
    return segs.map((s) => s.s).join('').trim();
  }
  argsOf(seg, min, max, label) {
    const a = seg.args || [];
    if (a.length < min || a.length > max) this.err(`$${label || seg.name} takes ${min === max ? min : max === Infinity ? `${min} or more` : `${min} to ${max}`} value${max === 1 ? '' : 's'}, not ${a.length}.`, seg.at);
    return a;
  }
  /** The ids after a variable's name: { target, server?, more? }. Blank = left out (the author / this server). */
  ids(scope, list) {
    const one = (x) => (x && trimSegs(x).length ? this.value(x) : null), out = { target: null };
    if (scope === 'user') { out.target = one(list[0]); list = list.slice(1); }
    else if (scope === 'member') { out.target = one(list[0]); const sv = one(list[1]); if (sv) out.server = sv; list = list.slice(2); }
    else { const sv = one(list[0]); if (sv) out.server = sv; list = list.slice(1); }
    if (list.length) out.more = list.map((x) => this.value(x));
    return out;
  }
  varName(segs, seg) { const n = this.plain(segs, 'A variable name', seg.at); if (!VAR_NAME.test(n)) this.err(`"${n}" is not a variable name: use letters, digits and _, starting with a letter.`, seg.at); return n; }
  value(segs) {
    const s = trimSegs(segs);
    if (!s.length) return { t: 'str', parts: [] };
    if (s.length === 1 && s[0].k === 'call') return this.call(s[0]);
    if (s.every((x) => x.k === 'text')) {
      const text = s.map((x) => x.s).join('');
      if (!s.some((x) => x.lit) && /^-?\d{1,15}(\.\d+)?$/.test(text)) return { t: 'num', v: Number(text) }; // longer: a Discord id, kept as text
      if (!s.some((x) => x.lit) && /^(true|false)$/.test(text)) return { t: 'bool', v: text === 'true' };
      return { t: 'str', parts: [text] };
    }
    return { t: 'str', parts: this.parts(s) };
  }
  parts(segs) {
    const out = [];
    for (const x of segs) {
      if (x.k === 'text') { if (typeof out[out.length - 1] === 'string') out[out.length - 1] += x.s; else out.push(x.s); continue; }
      if (this.isStatement(x)) this.err(`$${x.name} is a statement: put it on its own line.`, x.at);
      out.push(this.call(x));
    }
    return out;
  }
  call(seg) {
    const c = this.canon(seg), a = seg.args || [];
    if (c.fn) {
      if (c.fn.kind === 'action') this.err(`$${seg.name} is a statement: put it on its own line.`, seg.at);
      this.argsOf(seg, c.fn.min, c.fn.max, c.fn.cc1);
      return { t: 'call', fn: c.fn.name, args: a.map((x) => this.value(x)) };
    }
    const w = c.word;
    if (w === 'getUserVar' || w === 'getMemberVar' || w === 'getServerVar') { const sc = { getUserVar: 'user', getMemberVar: 'member', getServerVar: 'server' }[w]; this.argsOf(seg, 1, { user: 2, member: 3, server: 2 }[sc]); return { t: 'var', scope: sc, name: this.varName(a[0], seg), ...this.ids(sc, a.slice(1)) }; }
    if (w === 'getGlobalVar' || w === 'getVar' || w === 'var') { this.argsOf(seg, 1, 1); return { t: 'var', scope: { getServerVar: 'server', getGlobalVar: 'global', getVar: 'global', var: 'temp' }[w], name: this.varName(a[0], seg), target: null }; }
    if (ARITH_FN[w]) { this.argsOf(seg, 2, Infinity); return a.map((x) => this.value(x)).reduce((acc, b) => ({ t: 'bin', op: ARITH_FN[w], a: acc, b })); }
    if (w === 'math') { this.argsOf(seg, 1, 1); return this.math(a[0], seg); }
    if (w === 'checkCondition') { this.argsOf(seg, 1, 1); return this.cond(a[0]); }
    if (w === 'not') { this.argsOf(seg, 1, 1); return { t: 'not', a: this.cond(a[0]) }; }
    if (w === 'and' || w === 'or') { this.argsOf(seg, 2, Infinity); return a.map((x) => this.cond(x)).reduce((acc, b) => ({ t: 'bin', op: w, a: acc, b })); }
    return this.err(`$${seg.name} is a statement: put it on its own line.`, seg.at);
  }
  /** A condition: a || b, a && b, and one comparison (== != < > <= >=) between two values. */
  cond(segs) {
    const ors = splitBy(segs, '||'); if (ors.length > 1) return ors.map((x) => this.and(x)).reduce((a, b) => ({ t: 'bin', op: 'or', a, b }));
    return this.and(segs);
  }
  and(segs) { const ands = splitBy(segs, '&&'); if (ands.length > 1) return ands.map((x) => this.cmp(x)).reduce((a, b) => ({ t: 'bin', op: 'and', a, b })); return this.cmp(segs); }
  cmp(segs) {
    for (let k = 0; k < segs.length; k++) {
      const x = segs[k]; if (x.k !== 'text' || x.lit) continue;
      const m = x.s.match(/==|!=|>=|<=|>|</); if (!m) continue;
      const left = [...segs.slice(0, k), { ...x, s: x.s.slice(0, m.index) }], right = [{ ...x, s: x.s.slice(m.index + m[0].length), at: x.at + m.index + m[0].length }, ...segs.slice(k + 1)];
      if (right.some((r) => r.k === 'text' && !r.lit && /==|!=|>=|<=/.test(r.s))) this.err('Only one comparison fits between && or ||. Use $and[...] or $or[...] to join more.', x.at + m.index);
      return { t: 'bin', op: m[0], a: this.value(left), b: this.value(right) };
    }
    return this.value(segs);
  }
  math(segs, seg) {
    const toks = [];
    for (const x of segs) {
      if (x.k === 'call') { toks.push({ k: 'v', v: this.call(x), at: x.at }); continue; }
      const re = /\s*(\d+(?:\.\d+)?|[-+*/%()])/y; let p = 0;
      while (p < x.s.length) { if (/^\s*$/.test(x.s.slice(p))) break; re.lastIndex = p; const m = re.exec(x.s); if (!m) this.err(`$math only takes numbers, + - * / %, brackets and $functions (found "${x.s.slice(p).trim()[0]}").`, x.at + p); toks.push(/\d/.test(m[1]) ? { k: 'v', v: { t: 'num', v: Number(m[1]) }, at: x.at + p } : { k: m[1], at: x.at + p }); p = re.lastIndex; }
    }
    let q = 0; const peek = () => toks[q] || { k: 'end', at: seg.at };
    const prim = () => { const t = toks[q++]; if (!t) this.err('$math ends too early.', seg.at); if (t.k === 'v') return t.v; if (t.k === '(') { const e = add(); if (peek().k !== ')') this.err('A ( in $math has no closing ).', t.at); q++; return e; } if (t.k === '-') { const e = prim(); return e.t === 'num' ? { t: 'num', v: -e.v } : { t: 'bin', op: '-', a: { t: 'num', v: 0 }, b: e }; } return this.err(`Unexpected ${t.k} in $math.`, t.at); };
    const mul = () => { let a = prim(); while (['*', '/', '%'].includes(peek().k)) { const op = toks[q++].k; a = { t: 'bin', op, a, b: prim() }; } return a; };
    const add = () => { let a = mul(); while (['+', '-'].includes(peek().k)) { const op = toks[q++].k; a = { t: 'bin', op, a, b: mul() }; } return a; };
    const e = add(); if (q < toks.length) this.err(`Unexpected ${toks[q].k === 'v' ? 'value' : toks[q].k} in $math.`, toks[q].at); return e;
  }
}
function trimSegs(segs) {
  const s = segs.map((x) => ({ ...x }));
  while (s.length && s[0].k === 'text' && !s[0].lit && !s[0].s.trim()) s.shift();
  while (s.length && s[s.length - 1].k === 'text' && !s[s.length - 1].lit && !s[s.length - 1].s.trim()) s.pop();
  if (s.length && s[0].k === 'text' && !s[0].lit) s[0].s = s[0].s.replace(/^\s+/, '');
  if (s.length && s[s.length - 1].k === 'text' && !s[s.length - 1].lit) s[s.length - 1].s = s[s.length - 1].s.replace(/\s+$/, '');
  return s;
}
function splitBy(segs, tok) {
  const out = [[]];
  for (const x of segs) {
    if (x.k !== 'text' || x.lit || !x.s.includes(tok)) { out[out.length - 1].push(x); continue; }
    const pieces = x.s.split(tok); let at = x.at;
    pieces.forEach((p, n) => { if (n) out.push([]); if (p) out[out.length - 1].push({ ...x, s: p, at }); at += p.length + tok.length; });
  }
  return out;
}
/** Split the top level into lines (calls stay whole, even when their values run over several lines). */
function toLines(top, where) {
  const lines = [[]];
  for (const x of top) {
    if (x.k !== 'text' || x.lit || !x.s.includes('\n')) { lines[lines.length - 1].push(x); continue; }
    const pieces = x.s.split('\n'); let at = x.at;
    pieces.forEach((p, n) => { if (n) lines.push([]); if (p) lines[lines.length - 1].push({ ...x, s: p, at }); at += p.length + 1; });
  }
  return lines.map((segs) => ({ segs, line: segs.length ? where(segs[0].at).line : 0 })).filter((l) => l.segs.some((x) => x.k === 'call' || x.lit || x.s.trim()));
}

// ---------------------------------------------------------------- parsing a script
/** Parse a whole .conca script. Throws ConstructError (line and column) on the first problem. */
export function parseCc1(src) {
  const sc = scan(src), r = new Reader(sc), err = sc.err;
  const lines = toLines(sc.top, sc.where);
  let trigger = null; const body = [], frames = [{ list: body }];
  let pending = null, started = false;
  const cur = () => { const f = frames[frames.length - 1]; if (!f.list) err('Put a $case[value] line before the lines inside a $switch.', f.at); return f.list; };
  const open = (at) => { if (!pending) pending = { node: { k: 'reply', to: 'reply', text: null, embed: null, buttons: [], ephemeral: false, line: sc.where(at).line }, lines: [], list: cur(), at }; return pending.node; };
  const embed = (at) => { const n = open(at); if (!n.embed) n.embed = blankEmbed(); return n.embed; };
  const flush = () => {
    if (!pending) return; const { node, lines: ls, list, at } = pending; pending = null;
    if (ls.length) { const parts = []; ls.forEach((p, n) => { if (n) parts.push('\n'); parts.push(...p); }); node.text = simplify(parts); }
    if (!node.text && !node.embed && !node.buttons.length) err('This message has nothing to say: add a text line, $title or $description.', at);
    list.push(node);
  };
  for (const ln of lines) {
    const segs = trimSegs(ln.segs), calls = segs.filter((x) => x.k === 'call');
    const isStmtLine = calls.length && segs.every((x) => (x.k === 'call' && r.isStatement(x)) || (x.k === 'text' && !x.lit && !x.s.trim()));
    if (!isStmtLine) {
      const bad = calls.find((x) => r.isStatement(x)); if (bad) err(`$${bad.name} is a statement: put it on its own line.`, bad.at);
      if (!trigger) err('A ConsCompact script starts with $slashCommand[...], $prefixCommand[...] or $event[...].', segs[0].at);
      started = true; open(segs[0].at); pending.lines.push(r.parts(segs)); continue;
    }
    for (const seg of calls) {
      const c = r.canon(seg), a = seg.args || [], w = c.word;
      if (HEADERS.includes(w)) {
        if (started) err(`$${w} goes at the top of the script, before anything else.`, seg.at);
        if (w === 'slashOption') {
          if (trigger?.type !== 'slash') err('$slashOption comes after $slashCommand.', seg.at);
          r.argsOf(seg, 2, 4); const [name, type, description = '', req = 'required'] = a.map((x, n) => r.plain(x, ['The option name', 'The option type', 'The description', 'required or optional'][n], seg.at));
          if (!/^[a-z0-9_-]{1,32}$/.test(name)) err('An option name is 1 to 32 small letters, digits, - or _.', seg.at);
          if (!OPTION_TYPES.includes(type)) err(`Unknown option type "${type}". Use one of: ${OPTION_TYPES.join(', ')}.`, seg.at);
          if (!['required', 'optional'].includes(req)) err('The last value of $slashOption is required or optional.', seg.at);
          if (trigger.options.some((o) => o.name === name)) err(`There is already an option called ${name}.`, seg.at);
          if (req === 'required' && trigger.options.some((o) => !o.required)) err('Required options must come before optional ones (Discord asks for this).', seg.at);
          trigger.options.push({ name, type, description, required: req === 'required' }); continue;
        }
        if (trigger) err('A script has one $slashCommand, $prefixCommand or $event. Make a new script for another one.', seg.at);
        if (w === 'slashCommand') { r.argsOf(seg, 1, 2); const name = r.plain(a[0], 'The command name', seg.at); if (!COMMAND_NAME.test(name)) err('A slash command name is 1 to 32 small letters, digits, - or _.', seg.at); trigger = { type: 'slash', name, description: a[1] ? r.plain(a[1], 'The description', seg.at) : '', options: [] }; }
        else if (w === 'prefixCommand') { r.argsOf(seg, 1, Infinity); const names = a.map((x) => r.plain(x, 'A command name', seg.at).toLowerCase()); for (const n of names) if (!/^[^\s!]{1,32}$/.test(n)) err(`"${n}" is not a command name (one word, up to 32 characters).`, seg.at); trigger = { type: 'prefix', name: names[0], aliases: names.slice(1) }; }
        else { r.argsOf(seg, 1, 2); const ev = EVENT_NAMES[r.plain(a[0], 'The event name', seg.at).toLowerCase()]; if (!ev) err(`Unknown event. Use one of: ${Object.keys(EVENTS).join(', ')}.`, seg.at); const filter = a[1] ? r.plain(a[1], 'The button id', seg.at) : null; if (filter && ev !== 'buttonClick') err('Only $event[buttonClick;id] takes a second value.', seg.at); trigger = { type: 'event', event: ev, filter: filter || null }; }
        continue;
      }
      if (!trigger) err('A ConsCompact script starts with $slashCommand[...], $prefixCommand[...] or $event[...].', seg.at);
      started = true;
      const line = sc.where(seg.at).line;
      if (w === 'c') { cur().push({ k: 'comment', text: a.map((x) => x.map((y) => (y.k === 'text' ? y.s : `$${y.name}`)).join('')).join(';').trim(), line }); continue; }
      if (MESSAGE.includes(w)) {
        if (EMBED_FN[w]) { r.argsOf(seg, 1, 1); const e = embed(seg.at); if (e[w]) err(`This message already has a $${w}.`, seg.at); e[w] = r.value(a[0]); }
        else if (w === 'color') { r.argsOf(seg, 1, 1); const v = r.plain(a[0], 'A colour', seg.at).toLowerCase(); const hex = /^#[0-9a-f]{6}$/.test(v) ? v : COLOR_NAMES[v]; if (!hex) err(`A colour is #rrggbb or one of: ${Object.keys(COLOR_NAMES).join(', ')}.`, seg.at); embed(seg.at).color = hex; }
        else if (w === 'addField') { r.argsOf(seg, 2, 3); const inl = a[2] ? r.plain(a[2], 'inline', seg.at).toLowerCase() : 'no'; if (!['yes', 'no', 'true', 'false', 'inline'].includes(inl)) err('The third value of $addField is yes or no (side by side).', seg.at); embed(seg.at).fields.push({ name: r.value(a[0]), value: r.value(a[1]), inline: ['yes', 'true', 'inline'].includes(inl) }); }
        else if (w === 'addButton') {
          r.argsOf(seg, 2, 3); const n = open(seg.at); if (n.buttons.length >= 5) err('A message can have at most 5 buttons.', seg.at);
          const style = a[2] ? r.plain(a[2], 'The button style', seg.at).toLowerCase() : 'blue'; if (!BUTTON_STYLES.includes(style)) err(`Unknown button style "${style}". Use ${BUTTON_STYLES.join(', ')}.`, seg.at);
          if (style === 'link') n.buttons.push({ label: r.value(a[1]), id: null, style, url: r.value(a[0]) });
          else { const id = r.plain(a[0], 'The button id', seg.at); if (!/^[A-Za-z0-9_]{1,80}$/.test(id)) err('A button id is one word: letters, digits and _.', seg.at); n.buttons.push({ label: r.value(a[1]), id, style, url: null }); }
        } else if (w === 'ephemeral') { r.argsOf(seg, 0, 0); open(seg.at).ephemeral = true; }
        else if (w === 'sendTo') { r.argsOf(seg, 1, 1); const t = r.plain(a[0], 'Where to send', seg.at).toLowerCase(); if (!['reply', 'channel', 'dm'].includes(t)) err('$sendTo takes reply, channel or dm.', seg.at); open(seg.at).to = t; }
        else if (w === 'reply') { r.argsOf(seg, 0, 1); open(seg.at); if (a.length) pending.lines.push(r.parts(trimSegs(a[0]))); flush(); }
        continue;
      }
      flush();
      if (w === 'if') { r.argsOf(seg, 1, 1); const node = { k: 'if', cond: r.cond(a[0]), then: [], else: null, line }; cur().push(node); frames.push({ list: node.then, node, kind: 'if', at: seg.at, inElse: false }); continue; }
      if (w === 'elseIf' || w === 'else' || w === 'endif') {
        const f = frames[frames.length - 1]; if (f.kind === 'switch') err(`Close the $switch with $endswitch before $${w}.`, seg.at); if (f.kind !== 'if') err(`$${w} has no $if before it.`, seg.at);
        if (!f.list.some((s) => s.k !== 'comment')) err(`This part of the $if is empty: put at least one line in it.`, seg.at);
        if (w === 'endif') { r.argsOf(seg, 0, 0); frames.pop(); continue; }
        if (f.inElse) err(`$${w} can't come after $else.`, seg.at);
        if (w === 'else') { r.argsOf(seg, 0, 0); f.node.else = []; f.list = f.node.else; f.inElse = true; continue; }
        r.argsOf(seg, 1, 1); const elif = { k: 'if', cond: r.cond(a[0]), then: [], else: null, elif: true, line }; f.node.else = [elif]; f.node = elif; f.list = elif.then; continue;
      }
      if (w === 'switch') { r.argsOf(seg, 1, 1); const node = { k: 'switch', value: r.value(a[0]), cases: [], default: null, line }; cur().push(node); frames.push({ list: null, node, kind: 'switch', at: seg.at, inDefault: false }); continue; }
      if (w === 'case' || w === 'default' || w === 'endswitch') {
        const f = frames[frames.length - 1];
        if (f.kind !== 'switch') err(frames.some((x) => x.kind === 'switch') ? `Close the $if with $endif before $${w}.` : `$${w} has no $switch before it.`, seg.at);
        if (f.list && !f.list.some((s) => s.k !== 'comment')) err(`This ${f.inDefault ? '$default' : '$case'} is empty: put at least one line in it.`, f.bodyAt);
        if (w === 'endswitch') { r.argsOf(seg, 0, 0); if (!f.node.cases.length) err('This $switch has no $case: add $case[value] lines before $endswitch.', f.at); frames.pop(); continue; }
        if (f.inDefault) err(w === 'default' ? 'A $switch has only one $default.' : `$case can't come after $default.`, seg.at);
        f.bodyAt = seg.at;
        if (w === 'default') { r.argsOf(seg, 0, 0); f.node.default = []; f.list = f.node.default; f.inDefault = true; continue; }
        if (!a.length) err('$case needs a value to match, like $case[1;2].', seg.at); if (a.some((x) => !trimSegs(x).length)) err('A $case value is empty: write the value to match, like $case[1;2].', seg.at);
        const c = { values: a.map((x) => r.value(x)), body: [] }; f.node.cases.push(c); f.list = c.body; continue;
      }
      if (w === 'onlyIf') { r.argsOf(seg, 1, 2); cur().push({ k: 'require', cond: r.cond(a[0]), error: a[1] ? r.value(a[1]) : null, line }); continue; }
      if (w === 'stop') { r.argsOf(seg, 0, 0); cur().push({ k: 'stop', line }); continue; }
      if (w === 'setUserVar' || w === 'setMemberVar' || w === 'setServerVar') { const sc = { setUserVar: 'user', setMemberVar: 'member', setServerVar: 'server' }[w]; r.argsOf(seg, 2, Infinity); cur().push({ k: 'set', v: { scope: sc, name: r.varName(a[0], seg), ...r.ids(sc, a.slice(2)) }, value: r.value(a[1]), line }); continue; }
      if (w === 'setGlobalVar' || w === 'setVar' || w === 'var') { r.argsOf(seg, 2, 2); cur().push({ k: 'set', v: { scope: { setServerVar: 'server', setGlobalVar: 'global', setVar: 'global', var: 'temp' }[w], name: r.varName(a[0], seg), target: null }, value: r.value(a[1]), line }); continue; }
      if (w === 'deleteUserVar' || w === 'deleteMemberVar' || w === 'deleteServerVar') { const sc = { deleteUserVar: 'user', deleteMemberVar: 'member', deleteServerVar: 'server' }[w]; r.argsOf(seg, 1, Infinity); cur().push({ k: 'unset', v: { scope: sc, name: r.varName(a[0], seg), ...r.ids(sc, a.slice(1)) }, line }); continue; }
      if (w === 'deleteGlobalVar' || w === 'deleteVar' || w === 'deleteTempVar') { r.argsOf(seg, 1, 1); cur().push({ k: 'unset', v: { scope: { deleteServerVar: 'server', deleteGlobalVar: 'global', deleteVar: 'global', deleteTempVar: 'temp' }[w], name: r.varName(a[0], seg), target: null }, line }); continue; }
      if (c.fn) { r.argsOf(seg, c.fn.min, c.fn.max, c.fn.cc1); cur().push({ k: 'do', fn: c.fn.name, args: a.map((x) => r.value(x)), line }); continue; }
      err(`$${seg.name} can't stand on its own line.`, seg.at);
    }
  }
  flush();
  if (!trigger) throw new ConstructError('This script is empty. Start it with $slashCommand[name;description], $prefixCommand[name] or $event[memberJoin].', 1, 1);
  if (frames.length > 1) { const f = frames[frames.length - 1]; err(f.kind === 'switch' ? 'This $switch has no $endswitch.' : 'This $if has no $endif.', f.at); }
  const script = { trigger, body };
  if (trigger.type === 'slash') checkOptionRefs(body, trigger);
  return assignIds(script);
}
function simplify(parts) {
  const p = []; for (const x of parts) { if (x === '') continue; if (typeof x === 'string' && typeof p[p.length - 1] === 'string') p[p.length - 1] += x; else p.push(x); }
  if (p.length === 1 && typeof p[0] === 'object') return p[0];
  return { t: 'str', parts: p };
}

// ---------------------------------------------------------------- printing
const esc = (s, { line = false, cond = false } = {}) => {
  let out = s.replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\n/g, '\\n');
  if (!line) out = out.replace(/;/g, '\\;');
  if (cond) out = out.replace(/[=!<>&|]/g, (c) => `\\${c}`);
  return out;
};
const followsWord = (next) => typeof next === 'string' && /^[A-Za-z0-9_]/.test(next);
function callText(name, args, next) { return args.length ? `$${name}[${args.join(';')}]` : `$${name}${followsWord(next) ? '[]' : ''}`; }
/** The id arguments of a variable, as text, with empty ones as '' and trailing empty ones left off. */
function idTexts(v) {
  const t = (x) => (x ? valueText(x) : ''), more = (v.more || []).map((x) => valueText(x));
  const list = v.scope === 'user' ? [t(v.target)] : v.scope === 'member' ? [t(v.target), t(v.server)] : v.scope === 'server' ? [t(v.server)] : [];
  list.push(...more); while (list.length && !list[list.length - 1]) list.pop();
  return list;
}
/** Print an expression as a cc1 value. o.cond: inside a condition (operators in text are escaped). */
export function valueText(e, o = {}, next) {
  const a = { cond: false, line: false, ...o }, arg = { cond: false, line: false };
  switch (e.t) {
    case 'num': return String(e.v);
    case 'bool': return e.v ? 'true' : 'false';
    case 'str': if (e.parts.length === 1 && /^ +$/.test(e.parts[0])) return '\\s'.repeat(e.parts[0].length); return e.parts.map((p, n) => (typeof p === 'string' ? esc(p, a) : valueText(p, arg, e.parts[n + 1]))).join('');
    case 'var': {
      return callText({ user: 'getUserVar', member: 'getMemberVar', server: 'getServerVar', global: 'getGlobalVar', temp: 'var' }[e.scope], [e.name, ...idTexts(e)], next);
    }
    case 'call': { const fn = FUNCTIONS[e.fn]; return callText(fn.cc1, e.args.map((x) => valueText(x)), next); }
    case 'not': return `$not[${condText(e.a)}]`;
    case 'bin':
      if (FN_OF[e.op]) return `$${FN_OF[e.op]}[${valueText(e.a)};${valueText(e.b)}]`;
      if (e.op === 'and' || e.op === 'or') return `$${e.op}[${condText(e.a)};${condText(e.b)}]`;
      return `$checkCondition[${condText(e)}]`;
    default: throw new ConstructError(`Unknown expression ${e.t}.`);
  }
}
/** Print an expression as a cc1 condition (a||b, a&&b, a==b). */
export function condText(e) {
  if (e.t === 'bin' && e.op === 'or') return `${condText(e.a)}||${andText(e.b)}`;
  return andText(e);
}
function andText(e) {
  if (e.t === 'bin' && e.op === 'and') return `${andText(e.a)}&&${cmpText(e.b)}`;
  return cmpText(e);
}
function cmpText(e) {
  if (e.t === 'bin' && ['==', '!=', '<', '>', '<=', '>='].includes(e.op)) return `${valueText(e.a, { cond: true })}${e.op}${valueText(e.b, { cond: true })}`;
  return valueText(e, { cond: true });
}
function textLines(e) {
  if (e.t !== 'str') return [valueText(e, { line: true })];
  // split at newlines when every line would survive being read back (no blank lines, no spaces at the ends)
  const whole = valueText(e, { line: true });
  const plain = []; let curr = [];
  for (const p of e.parts) { if (typeof p !== 'string') { curr.push(p); continue; } const bits = p.split('\n'); bits.forEach((b, n) => { if (n) { plain.push(curr); curr = []; } if (b) curr.push(b); }); }
  plain.push(curr);
  if (plain.length === 1) return [whole];
  const asText = plain.map((ps) => valueText({ t: 'str', parts: ps }, { line: true }));
  if (asText.some((t) => !t.trim() || t !== t.trim())) return [whole];
  return asText;
}
function printList(list, pad, out) {
  list.forEach((s, n) => {
    if (s.k === 'comment') out.push(`${pad}$c[${esc(s.text)}]`);
    else if (s.k === 'reply') {
      if (s.to !== 'reply') out.push(`${pad}$sendTo[${s.to}]`);
      if (s.text) for (const t of textLines(s.text)) out.push(`${pad}${t}`);
      if (s.embed) {
        const e = s.embed;
        for (const k of ['author', 'title', 'description']) if (e[k]) out.push(`${pad}$${k}[${valueText(e[k])}]`);
        if (e.color) out.push(`${pad}$color[${e.color}]`);
        for (const f of e.fields) out.push(`${pad}$addField[${valueText(f.name)};${valueText(f.value)}${f.inline ? ';yes' : ''}]`);
        for (const k of ['thumbnail', 'image', 'footer']) if (e[k]) out.push(`${pad}$${k}[${valueText(e[k])}]`);
      }
      for (const b of s.buttons) out.push(b.style === 'link' ? `${pad}$addButton[${valueText(b.url)};${valueText(b.label)};link]` : `${pad}$addButton[${b.id};${valueText(b.label)}${b.style !== 'blue' ? `;${b.style}` : ''}]`);
      if (s.ephemeral) out.push(`${pad}$ephemeral`);
      const next = list[n + 1]; if (next && (next.k === 'reply' || next.k === 'comment')) out.push(`${pad}$reply`);
    } else if (s.k === 'if') {
      out.push(`${pad}$if[${condText(s.cond)}]`); printList(s.then, `${pad}  `, out);
      let e = s.else;
      while (e && e.length === 1 && e[0].k === 'if') { out.push(`${pad}$elseIf[${condText(e[0].cond)}]`); printList(e[0].then, `${pad}  `, out); e = e[0].else; }
      if (e) { out.push(`${pad}$else`); printList(e, `${pad}  `, out); }
      out.push(`${pad}$endif`);
    } else if (s.k === 'switch') {
      out.push(`${pad}$switch[${valueText(s.value)}]`);
      for (const c of s.cases) { out.push(`${pad}$case[${c.values.map((x) => valueText(x)).join(';')}]`); printList(c.body, `${pad}  `, out); }
      if (s.default) { out.push(`${pad}$default`); printList(s.default, `${pad}  `, out); }
      out.push(`${pad}$endswitch`);
    } else if (s.k === 'require') out.push(`${pad}$onlyIf[${condText(s.cond)}${s.error ? `;${valueText(s.error)}` : ''}]`);
    else if (s.k === 'set') {
      const { scope, name } = s.v;
      if (scope === 'user' || scope === 'member' || scope === 'server') out.push(`${pad}$${{ user: 'setUserVar', member: 'setMemberVar', server: 'setServerVar' }[scope]}[${[name, valueText(s.value), ...idTexts(s.v)].join(';')}]`);
      else out.push(`${pad}$${{ server: 'setServerVar', global: 'setGlobalVar', temp: 'var' }[scope]}[${name};${valueText(s.value)}]`);
    } else if (s.k === 'unset') {
      const { scope, name } = s.v;
      out.push(`${pad}$${{ user: 'deleteUserVar', member: 'deleteMemberVar', server: 'deleteServerVar', global: 'deleteGlobalVar', temp: 'deleteTempVar' }[scope]}[${[name, ...idTexts(s.v)].join(';')}]`);
    } else if (s.k === 'stop') out.push(`${pad}$stop`);
    else if (s.k === 'do') { const fn = FUNCTIONS[s.fn]; out.push(`${pad}${callText(fn.cc1, s.args.map((x) => valueText(x)))}`); }
    else throw new ConstructError(`Unknown statement ${s.k}.`);
  });
}
/** Print an IR script as ConsCompact text. */
export function printCc1(script) {
  const tr = script.trigger, out = [];
  if (tr.type === 'slash') { out.push(`$slashCommand[${tr.name}${tr.description ? `;${esc(tr.description)}` : ''}]`); for (const o of tr.options) out.push(`$slashOption[${o.name};${o.type};${esc(o.description || '')}${o.required ? '' : ';optional'}]`); }
  else if (tr.type === 'prefix') out.push(`$prefixCommand[${[tr.name, ...tr.aliases].join(';')}]`);
  else out.push(`$event[${tr.event}${tr.filter ? `;${tr.filter}` : ''}]`);
  printList(script.body, '', out);
  return `${out.join('\n')}\n`;
}

/** Parse a piece of cc1 as used in one field of the chart: kind 'value', 'cond' (a condition) or 'text' (message text). */
export function parseCc1Text(text, kind = 'value') {
  const sc = scan(String(text)), r = new Reader(sc);
  if (sc.top.some((x) => x.k === 'text' && !x.lit && x.s.includes('\n'))) throw new ConstructError('Keep this on one line (write \n for a new line).', 1, 1);
  if (kind === 'cond') return r.cond(sc.top);
  if (kind === 'text') { const segs = trimSegs(sc.top); if (!segs.length) return { t: 'str', parts: [] }; return simplify(r.parts(segs)); }
  return r.value(sc.top);
}
