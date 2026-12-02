// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app so the
// converter reads old .const/.conca bots exactly as the app did.
// Construct (.const): Construct's own readable script language. Plain words, one statement per line, blocks by
// indentation. Parses to the shared IR (ir.mjs) and prints back from it.
//
//   when /give "Give coins to a member"
//     option member: user "Who gets the coins"
//     option amount: whole "How many"
//     require option.amount > 0 else "Give at least 1 coin."
//     if user.coins >= option.amount
//       set user.coins = user.coins - option.amount
//       set user(option.member).coins = user(option.member).coins + option.amount
//       reply "Sent {option.amount} coins to {user(option.member).mention}."
//     else
//       reply "You only have {user.coins} coins."
//         private
//
// Also: switch <value> with indented  case "a" or "b"  and  default  blocks; split <text> by "-" as sp1, sp1[0], remove sp1[1];
// variable ids: user(a, b).apples, member(<user>, <server>).apples, server(<id>).apples (several ids only after set and clear).
import { ConstructError, EVENTS, OPTION_TYPES, BUTTON_STYLES, VAR_NAME, COMMAND_NAME, assignIds, blankEmbed } from './ir.mjs';
import { FUNCTIONS, BY_PROP, BY_CALL, USER_PROPS, SERVER_PROPS } from './functions.mjs';

export const KEYWORDS = ['when', 'option', 'reply', 'send', 'dm', 'embed', 'title', 'description', 'color', 'field', 'footer', 'thumbnail', 'image', 'author', 'button', 'private', 'if', 'else', 'require', 'set', 'clear', 'stop', 'and', 'or', 'not', 'yes', 'no', 'true', 'false', 'inline', 'optional', 'id', 'style', 'link', 'switch', 'case', 'default', 'split', 'by', 'as', 'remove'];
export const COLOR_NAMES = { blurple: '#5865f2', green: '#57f287', yellow: '#fee75c', red: '#ed4245', pink: '#eb459e', white: '#ffffff', black: '#23272a', grey: '#99aab5', blue: '#3498db', orange: '#e67e22', purple: '#9b59b6' };
const EVENT_WORDS = { 'member joins': 'memberJoin', 'member leaves': 'memberLeave', 'message is sent': 'messageCreate', 'reaction is added': 'reactionAdd', 'any button is clicked': 'buttonClick', 'button is clicked': 'buttonClick' };
const EMBED_TEXT = ['title', 'description', 'footer', 'thumbnail', 'image', 'author'];

// ---------------------------------------------------------------- expressions
function lex(src, line, col0) {
  const toks = []; let i = 0;
  const err = (m, at = i) => { throw new ConstructError(m, line, col0 + at + 1); };
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    const at = i;
    if (/[0-9]/.test(c)) { const m = src.slice(i).match(/^\d+(\.\d+)?/); toks.push(m[0].length > 15 && !m[1] ? { k: 'str', v: [m[0]], at } : { k: 'num', v: Number(m[0]), at }); i += m[0].length; continue; } // a Discord id (17-20 digits) stays text: as a number it would lose its last digits
    if (/[A-Za-z_]/.test(c)) { const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/); toks.push({ k: 'id', v: m[0], at }); i += m[0].length; continue; }
    if (c === '"') { const r = readString(src, i, line, col0); toks.push({ k: 'str', v: r.parts, at }); i = r.end; continue; }
    if (c === '#') { const m = src.slice(i).match(/^#[0-9a-fA-F]{6}\b/); if (!m) err('A colour is written as # and six hex digits, like #5865f2.'); toks.push({ k: 'color', v: m[0].toLowerCase(), at }); i += 7; continue; }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>='].includes(two)) { toks.push({ k: 'op', v: two, at }); i += 2; continue; }
    if ('<>+-*/%='.includes(c)) { toks.push({ k: 'op', v: c, at }); i++; continue; }
    if ('(),.[]'.includes(c)) { toks.push({ k: c, v: c, at }); i++; continue; }
    if (c === '{' || c === '}') err('Curly brackets go inside text, like "Hi {user.name}".');
    if (c === "'") err('Text goes in double quotes: "like this".');
    err(`Unexpected "${c}".`);
  }
  toks.push({ k: 'end', at: src.length });
  return toks;
}

/** Reads "text with {expr}" from src[i] (the opening quote). */
function readString(src, i, line, col0) {
  const parts = []; let buf = '', j = i + 1;
  const err = (m, at) => { throw new ConstructError(m, line, col0 + at + 1); };
  while (true) {
    if (j >= src.length) err('This text has no closing quote (").', i);
    const c = src[j];
    if (c === '"') { j++; break; }
    if (c === '\\') {
      const n = src[j + 1];
      if (n === 'n') buf += '\n'; else if (['"', '\\', '{', '}'].includes(n)) buf += n; else err(`Unknown escape "\\${n ?? ''}". Use \\" \\\\ \\n \\{ or \\}.`, j);
      j += 2; continue;
    }
    if (c === '}') err('A } with no { before it. Write \\} for a plain }.', j);
    if (c === '{') {
      let depth = 1, k = j + 1, inStr = false;
      while (k < src.length && depth) {
        const d = src[k];
        if (inStr) { if (d === '\\') k++; else if (d === '"') inStr = false; } else if (d === '"') inStr = true; else if (d === '{') depth++; else if (d === '}') depth--;
        if (depth) k++;
      }
      if (depth) err('This { has no closing }.', j);
      const inner = src.slice(j + 1, k);
      if (!inner.trim()) err('Empty {} in text. Put a name inside, like {user.name}.', j);
      if (buf) { parts.push(buf); buf = ''; }
      parts.push(parseExprText(inner, line, col0 + j + 1));
      j = k + 1; continue;
    }
    buf += c; j++;
  }
  if (buf) parts.push(buf);
  return { parts, end: j };
}

class P {
  constructor(toks, line, col0) { this.t = toks; this.p = 0; this.line = line; this.col0 = col0; }
  get cur() { return this.t[this.p]; }
  err(m, tok = this.cur) { throw new ConstructError(m, this.line, this.col0 + (tok?.at ?? 0) + 1); }
  is(k, v) { const c = this.cur; return c.k === k && (v === undefined || c.v === v); }
  eat(k, v) { if (this.is(k, v)) return this.t[this.p++]; return null; }
  need(k, v, m) { const t = this.eat(k, v); if (!t) this.err(m || `Expected ${v || k} here.`); return t; }
  word(w) { return this.is('id', w) ? this.t[this.p++] : null; }
  done(m = 'Unexpected words at the end of this line.') { if (!this.is('end')) this.err(m); }
  expr() { return this.or(); }
  or() { let a = this.and(); while (this.word('or')) a = { t: 'bin', op: 'or', a, b: this.and() }; return a; }
  and() { let a = this.not(); while (this.word('and')) a = { t: 'bin', op: 'and', a, b: this.not() }; return a; }
  not() { if (this.word('not')) return { t: 'not', a: this.not() }; return this.cmp(); }
  cmp() {
    const a = this.add();
    if (this.is('op') && ['==', '!=', '<', '>', '<=', '>='].includes(this.cur.v)) { const op = this.t[this.p++].v; return { t: 'bin', op, a, b: this.add() }; }
    if (this.is('op', '=')) this.err('To compare, write == (two equals signs). One = is only for set.');
    return a;
  }
  add() { let a = this.mul(); while (this.is('op', '+') || this.is('op', '-')) { const op = this.t[this.p++].v; a = { t: 'bin', op, a, b: this.mul() }; } return a; }
  mul() { let a = this.unary(); while (this.is('op', '*') || this.is('op', '/') || this.is('op', '%')) { const op = this.t[this.p++].v; a = { t: 'bin', op, a, b: this.unary() }; } return a; }
  unary() {
    if (this.eat('op', '-')) { if (this.is('num')) return { t: 'num', v: -this.t[this.p++].v }; return { t: 'bin', op: '-', a: { t: 'num', v: 0 }, b: this.unary() }; }
    return this.primary();
  }
  primary() {
    const c = this.cur;
    if (this.eat('num')) return { t: 'num', v: c.v };
    if (this.eat('str')) return { t: 'str', parts: c.v };
    if (this.eat('(')) { const e = this.expr(); this.need(')', ')', 'This ( has no closing ).'); return e; }
    if (c.k === 'id') return this.name();
    if (c.k === 'end') this.err('Something is missing at the end of this line.');
    if (c.k === 'color') this.err('A colour can only follow the word color.');
    return this.err(`Unexpected "${c.v}".`);
  }
  args() { const out = []; if (this.eat(')')) return out; do out.push(this.expr()); while (this.eat(',')); this.need(')', ')', 'Expected , or ) here.'); return out; }
  bareId(m = 'Name the split with a plain word, like sp1.') {
    if (this.is('id')) return { t: 'str', parts: [this.t[this.p++].v] };
    const c = this.cur; if (this.eat('str')) return { t: 'str', parts: c.v };
    return this.err(m);
  }
  name() {
    const first = this.t[this.p++], segs = [first.v]; let callArgs = null;
    if (this.is('[')) { this.p++; const at = this.expr(); this.need(']', ']', 'This [ has no closing ].'); return { t: 'call', fn: 'grabSplit', args: [{ t: 'str', parts: [first.v] }, at] }; } // sp1[2]
    if (this.eat('(')) {
      const f = BY_CALL[first.v.toLowerCase()];
      if (f?.idFirst && this.is('id') && [',', ')'].includes(this.t[this.p + 1].k)) { callArgs = [this.bareId()]; if (this.eat(',')) callArgs.push(...this.args()); else this.need(')', ')', 'Expected , or ) here.'); } // grabSplit(sp1, 2)
      else callArgs = this.args();
    }
    while (this.eat('.')) segs.push(this.need('id', undefined, 'Expected a name after the dot.').v);
    return resolve(segs, callArgs, (m) => this.err(m, first), this.multi);
  }
}

function checkArity(fn, n, err) {
  if (n < fn.min || n > fn.max) err(`${fn.conp.call || fn.conp.prop} takes ${fn.min === fn.max ? fn.min : fn.max === Infinity ? `${fn.min} or more` : `${fn.min} to ${fn.max}`} value${fn.max === 1 ? '' : 's'} (${fn.args.join(', ') || 'none'}), not ${n}.`);
}
const isCall = (e, fn) => e && e.t === 'call' && e.fn === fn && !e.args.length;
/** The ids in user(...), member(...) or server(...): { target, server?, more? }. Several ids are only for set and clear. */
function varIds(scope, a, multi, err) {
  const out = { target: null }, many = scope === 'member' ? a.length > 2 : a.length > 1;
  if (many && !multi) err(`${scope}(...) with several ids can only be used after set or clear. To read, give ${scope === 'member' ? 'a user id and a server id' : 'one id'}.`);
  if (scope === 'user') { out.target = a.length > 1 && isCall(a[0], 'authorId') ? null : a[0]; if (a.length > 1) out.more = a.slice(1); }
  else if (scope === 'member') {
    out.target = a.length > 1 && isCall(a[0], 'authorId') ? null : a[0];
    if (a.length > 1 && !(a.length > 2 && isCall(a[1], 'serverId'))) out.server = a[1];
    if (a.length > 2) out.more = a.slice(2);
  } else { if (!(a.length > 1 && isCall(a[0], 'serverId'))) out.server = a[0]; if (a.length > 1) out.more = a.slice(1); }
  return out;
}
function resolve(segs, callArgs, err, multi = false) {
  const [head, ...rest] = segs;
  if (!rest.length) {
    if (callArgs) {
      if (head === 'user') err('user(...) needs a name after it, like user(option.member).name or user(option.member).coins.');
      if (head === 'member') err('member(...) needs a name after it, like member(option.member).coins.');
      if (head === 'server') err('server(...) needs a name after it, like server(option.id).coins.');
      const fn = BY_CALL[head.toLowerCase()]; if (!fn) err(`Unknown function ${head}(). See the function list for what is built in.`);
      if (fn.kind === 'action') err(`${head} is a statement: put it on its own line, like  ${head} ${fn.args.map((a) => a.replace(/\W/g, '')).join(', ')}`);
      checkArity(fn, callArgs.length, err); return { t: 'call', fn: fn.name, args: callArgs };
    }
    if (['yes', 'true'].includes(head)) return { t: 'bool', v: true };
    if (['no', 'false'].includes(head)) return { t: 'bool', v: false };
    if (KEYWORDS.includes(head)) err(`"${head}" is a word of the language and can't be used as a name here.`);
    if (['user', 'member', 'server', 'global', 'option'].includes(head)) err(`${head} needs a name after it, like ${head}.coins.`);
    if (BY_CALL[head.toLowerCase()]) err(`${head} is a function: write ${head}(...)`);
    return { t: 'var', scope: 'temp', name: head, target: null };
  }
  if (callArgs && !['user', 'member', 'server'].includes(head)) err(`Only user(...), member(...) and server(...) can be followed by a dot (${head}(...).${rest.join('.')}).`);
  if (callArgs && !callArgs.length) err(`${head}(...) needs at least one id inside the brackets.`);
  if (rest.length > 1) err(`${segs.join('.')} has too many parts: write it as ${head}.${rest[0]}.`);
  const prop = rest[0];
  if (head === 'user') {
    const fn = BY_PROP[`user.${prop}`];
    if (callArgs) {
      if (fn) { if (callArgs.length !== 1) err('user(...) takes one value for a built-in name: the user id or mention.'); if (fn.target) return { t: 'call', fn: fn.name, args: callArgs }; if (fn.name === 'authorId') return callArgs[0]; }
      return { t: 'var', scope: 'user', name: prop, ...varIds('user', callArgs, multi, err) };
    }
    if (fn) return { t: 'call', fn: fn.name, args: [] };
    return { t: 'var', scope: 'user', name: prop, target: null };
  }
  if (head === 'member') {
    return { t: 'var', scope: 'member', name: prop, ...(callArgs ? varIds('member', callArgs, multi, err) : { target: null }) };
  }
  if (head === 'server') {
    const fn = BY_PROP[`server.${prop}`];
    if (callArgs) { if (fn) err(`${prop} is built in: write server.${prop}. server(...) is for your own server variables.`); return { t: 'var', scope: 'server', name: prop, ...varIds('server', callArgs, multi, err) }; }
    return fn ? { t: 'call', fn: fn.name, args: [] } : { t: 'var', scope: 'server', name: prop, target: null };
  }
  if (head === 'global') return { t: 'var', scope: 'global', name: prop, target: null };
  if (head === 'option') return { t: 'call', fn: 'option', args: [{ t: 'str', parts: [prop] }] };
  const fn = BY_PROP[segs.join('.')]; if (fn) return { t: 'call', fn: fn.name, args: [] };
  return err(`Unknown name ${segs.join('.')}.`);
}

/** Parse one expression (as written in Construct). line/col only place error messages. */
export function parseExprText(text, line = 1, col0 = 0) {
  const p = new P(lex(text, line, col0), line, col0); const e = p.expr(); p.done(); return e;
}

// ---------------------------------------------------------------- lines and blocks
function lines(src) {
  const out = [];
  src.replace(/\r\n?/g, '\n').split('\n').forEach((raw, n) => {
    const text = raw.replace(/\s+$/, ''); if (!text.trim()) return;
    const m = text.match(/^[ \t]*/)[0]; const indent = [...m].reduce((a, c) => a + (c === '\t' ? 4 : 1), 0);
    out.push({ line: n + 1, indent, col: m.length, text: text.slice(m.length), kids: [] });
  });
  // a comment line sits at the level of the line after it, so it never swallows or breaks a block
  for (let i = out.length - 1, next = 0; i >= 0; i--) { if (out[i].text.startsWith('#')) out[i].indent = next; else next = out[i].indent; }
  return out;
}
/** Nest lines by indentation: each line gets the lines indented under it as kids. */
function nest(list) {
  const root = { indent: -1, kids: [] }, stack = [root];
  for (const l of list) {
    while (stack.length > 1 && stack[stack.length - 1].indent >= l.indent) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent.kids.length && parent.kids[0].indent !== l.indent && !l.text.startsWith('#')) throw new ConstructError('This line is indented differently from the lines above it at the same level.', l.line, l.col + 1);
    parent.kids.push(l); stack.push(l);
  }
  return root.kids;
}

function lineParser(l, from) { // a parser over the rest of a line after its first `from` characters
  const rest = l.text.slice(from);
  return new P(lex(rest, l.line, l.col + from), l.line, l.col + from);
}
const firstWord = (l) => (l.text.match(/^[A-Za-z_][A-Za-z0-9_]*/) || [''])[0];

function parseHeader(l) {
  const err = (m, at = 0) => { throw new ConstructError(m, l.line, l.col + at + 1); };
  const rest = l.text.slice(4).trim(), off = l.text.indexOf(rest, 4);
  if (!rest) err('After "when", say what starts this: /name, !name, or an event like "member joins".');
  if (rest.startsWith('/')) {
    const m = rest.match(/^\/([^\s"]+)\s*(.*)$/); const name = m[1];
    if (!COMMAND_NAME.test(name)) err('A slash command name is 1 to 32 small letters, digits, - or _.', off + 1);
    let description = '';
    if (m[2]) { const p = lineParser(l, l.text.length - m[2].length); const d = p.need('str', undefined, 'The description goes in quotes after the name: when /ping "Check the bot"'); p.done(); description = textOnly(d.v, l); }
    return { type: 'slash', name, description, options: [] };
  }
  if (rest.startsWith('!')) {
    const names = rest.split(/\s+or\s+/).map((x) => x.trim());
    for (const n of names) if (!/^![^\s!]{1,32}$/.test(n)) err(`Write prefix commands as !name, and more names with "or": when !ping or !p (got "${n}").`, off);
    const [name, ...aliases] = names.map((n) => n.slice(1).toLowerCase());
    return { type: 'prefix', name, aliases };
  }
  const ev = rest.toLowerCase().replace(/\s+/g, ' ');
  if (EVENT_WORDS[ev]) return { type: 'event', event: EVENT_WORDS[ev], filter: null };
  const b = rest.match(/^button\s+"([A-Za-z0-9_]{1,80})"\s+is\s+clicked$/i);
  if (b) return { type: 'event', event: 'buttonClick', filter: b[1] };
  return err(`Unknown trigger "${rest}". Use /name, !name, or one of: ${Object.keys(EVENT_WORDS).slice(0, 4).join(', ')}, button "id" is clicked.`, off);
}
const textOnly = (parts, l) => { if (parts.some((p) => typeof p !== 'string')) throw new ConstructError('This text is fixed: it cannot have {...} in it.', l.line, l.col + 1); return parts.join(''); };

function parseOption(l) {
  const m = l.text.match(/^option\s+([A-Za-z0-9_-]+)\s*:\s*([A-Za-z]+)\s*(.*)$/);
  if (!m) throw new ConstructError('Write an option as: option name: type "description" (types: text, number, whole, yesno, user, channel, role).', l.line, l.col + 1);
  const [, name, type, tail] = m;
  if (!/^[a-z0-9_-]{1,32}$/.test(name)) throw new ConstructError('An option name is 1 to 32 small letters, digits, - or _.', l.line, l.col + 8);
  if (!OPTION_TYPES.includes(type)) throw new ConstructError(`Unknown option type "${type}". Use one of: ${OPTION_TYPES.join(', ')}.`, l.line, l.col + l.text.indexOf(type) + 1);
  const p = lineParser(l, l.text.length - tail.length); let description = '', required = true;
  if (p.is('str')) description = textOnly(p.eat('str').v, l);
  if (p.word('optional')) required = false;
  p.done('After the description, only the word optional can follow.');
  return { name, type, description, required };
}

function parseColor(l, p) {
  if (p.is('color')) return p.eat('color').v;
  const w = p.eat('id'); if (w && COLOR_NAMES[w.v]) return COLOR_NAMES[w.v];
  return p.err(`A colour is #rrggbb or one of: ${Object.keys(COLOR_NAMES).join(', ')}.`);
}

function parseButton(l) {
  const p = lineParser(l, 6); const label = p.expr(); const b = { label, id: null, style: 'blue', url: null };
  if (p.word('link')) { b.style = 'link'; b.url = p.expr(); p.done(); return b; }
  p.need('id', 'id', 'After the label write id and a name: button "Claim" id claim');
  const id = p.need('id', undefined, 'The button id is one word (letters, digits, _).'); b.id = id.v;
  if (p.word('style')) { const s = p.need('id', undefined, `A style is one of: ${BUTTON_STYLES.filter((x) => x !== 'link').join(', ')}.`); if (!BUTTON_STYLES.includes(s.v) || s.v === 'link') p.err(`Unknown style "${s.v}". Use ${BUTTON_STYLES.filter((x) => x !== 'link').join(', ')}.`, s); b.style = s.v; }
  p.done(); return b;
}

function parseEmbedInto(embed, l, reply) {
  const w = firstWord(l);
  if (EMBED_TEXT.includes(w)) { if (embed[w]) throw new ConstructError(`This embed already has a ${w}.`, l.line, l.col + 1); const p = lineParser(l, w.length); embed[w] = p.expr(); p.done(); return true; }
  if (w === 'color') { const p = lineParser(l, 5); embed.color = parseColor(l, p); p.done(); return true; }
  if (w === 'field') { const p = lineParser(l, 5); const name = p.expr(); p.need(',', ',', 'Write a field as: field "Name", "Value" (and inline at the end to put it beside the next).'); const value = p.expr(); const inline = !!p.word('inline'); p.done(); embed.fields.push({ name, value, inline }); return true; }
  return parseMessagePart(reply, l);
}
function parseMessagePart(reply, l) {
  const w = firstWord(l);
  if (w === 'button') { if (reply.buttons.length >= 5) throw new ConstructError('A message can have at most 5 buttons.', l.line, l.col + 1); reply.buttons.push(parseButton(l)); return true; }
  if (w === 'private' && l.text === 'private') { reply.ephemeral = true; return true; }
  return false;
}
function noKids(l) { if (l.kids.length) throw new ConstructError('Nothing can be indented under this line.', l.kids[0].line, l.kids[0].col + 1); }

function parseStmt(l, list) {
  const w = firstWord(l), err = (m, at = 0) => { throw new ConstructError(m, l.line, l.col + at + 1); };
  if (l.text.startsWith('#')) { list.push({ k: 'comment', text: l.text.replace(/^#\s?/, ''), line: l.line }); for (const k of l.kids) parseStmt(k, list); return; }
  if (w === 'reply' || w === 'send' || w === 'dm') {
    const r = { k: 'reply', to: w === 'reply' ? 'reply' : w === 'send' ? 'channel' : 'dm', text: null, embed: null, buttons: [], ephemeral: false, line: l.line };
    const p = lineParser(l, w.length); if (!p.is('end')) r.text = p.expr(); p.done();
    for (const k of l.kids) {
      if (k.text.startsWith('#')) continue;
      if (firstWord(k) === 'embed' && k.text === 'embed') { if (r.embed) err('This message already has an embed.'); r.embed = blankEmbed(); for (const e of k.kids) if (!e.text.startsWith('#') && !parseEmbedInto(r.embed, e, r)) throw new ConstructError(`"${firstWord(e) || e.text}" can't go in an embed. An embed has title, description, color, field, footer, thumbnail, image and author.`, e.line, e.col + 1); continue; }
      if (!parseMessagePart(r, k)) throw new ConstructError(`"${firstWord(k) || k.text}" can't go under ${w}. Under it go: embed, button and private.`, k.line, k.col + 1);
      noKids(k);
    }
    if (!r.text && !r.embed && !r.buttons.length) err(`${w} needs something to say, like ${w} "Hello!"`);
    if (r.to === 'dm' && r.ephemeral) err('A direct message is private already: leave out private.');
    list.push(r); return;
  }
  if (w === 'embed') {
    if (l.text !== 'embed') err('Put the parts of the embed on the lines under it (title, description, color, field ...).', 6);
    const r = { k: 'reply', to: 'reply', text: null, embed: blankEmbed(), buttons: [], ephemeral: false, line: l.line };
    for (const e of l.kids) if (!e.text.startsWith('#') && !parseEmbedInto(r.embed, e, r)) throw new ConstructError(`"${firstWord(e) || e.text}" can't go in an embed. An embed has title, description, color, field, footer, thumbnail, image, author, and button or private.`, e.line, e.col + 1);
    if (!l.kids.length) err('This embed is empty: put a title or description on the lines under it.');
    list.push(r); return;
  }
  if (w === 'switch') {
    const p = lineParser(l, 6); if (p.is('end')) err('After switch, say what to look at, like: switch option.choice', 7); const value = p.expr(); p.done();
    const s = { k: 'switch', value, cases: [], default: null, line: l.line }; let held = [];
    const body = (k) => { const b = block(k.kids, k); b.unshift(...held); held = []; return b; };
    for (const k of l.kids) {
      if (k.text.startsWith('#')) { held.push({ k: 'comment', text: k.text.replace(/^#\s?/, ''), line: k.line }); continue; }
      const kw = firstWord(k);
      if (kw === 'case') {
        if (s.default) throw new ConstructError("case can't come after default.", k.line, k.col + 1);
        const q = lineParser(k, 4); if (q.is('end')) throw new ConstructError('case needs a value to match, like: case "a" or "b"', k.line, k.col + 5);
        const values = []; do values.push(q.add()); while (q.word('or')); q.done('Write the values with or between them: case "a" or "b"');
        s.cases.push({ values, body: body(k) });
      } else if (kw === 'default' && k.text === 'default') {
        if (s.default) throw new ConstructError('A switch has only one default.', k.line, k.col + 1);
        s.default = body(k);
      } else throw new ConstructError(`"${kw || k.text}" can't go directly under switch. Under it go case blocks and one default block.`, k.line, k.col + 1);
    }
    if (!s.cases.length) err('This switch has no case. Indent a case line under it, like:  case "a" or "b"');
    list.push(s); return;
  }
  if (w === 'case' || w === 'default') err(`${w} goes under a switch line.`);
  if (w === 'split') {
    const p = lineParser(l, 5); const text = p.expr(); p.need('id', 'by', 'Write: split <text> by <separator> as <name>'); const sep = p.expr(); p.need('id', 'as', 'Write: split <text> by <separator> as <name>');
    const id = p.bareId(); p.done(); noKids(l); list.push({ k: 'do', fn: 'split', args: [text, sep, id], line: l.line }); return;
  }
  if (w === 'remove') {
    const p = lineParser(l, 6); const id = p.bareId('Write: remove <name>[index], for example remove sp1[1]'); p.need('[', '[', 'Write: remove <name>[index], for example remove sp1[1]');
    const ix = []; do ix.push(p.expr()); while (p.eat(',')); p.need(']', ']', 'This [ has no closing ].'); p.done(); noKids(l); list.push({ k: 'do', fn: 'splitPurge', args: [id, ...ix], line: l.line }); return;
  }
  if (w === 'if') {
    const p = lineParser(l, 2); const cond = p.expr(); p.done();
    const s = { k: 'if', cond, then: block(l.kids, l), else: null, line: l.line }; list.push(s); return;
  }
  if (w === 'else') {
    const prev = list[list.length - 1]; let host = prev?.k === 'if' ? prev : null;
    while (host && host.else && host.else.length === 1 && host.else[0].k === 'if' && host.else[0].elif) host = host.else[0];
    if (!host || host.else) err('else must come right after an if block (at the same indentation).');
    if (/^else\s+if\b/.test(l.text)) { const p = lineParser(l, l.text.indexOf('if') + 2); const cond = p.expr(); p.done(); host.else = [{ k: 'if', cond, then: block(l.kids, l), else: null, elif: true, line: l.line }]; return; }
    if (l.text !== 'else') err('else stands alone on its line (or else if <condition>).', 5);
    host.else = block(l.kids, l); return;
  }
  if (w === 'require') {
    const p = lineParser(l, 7); const cond = p.expr(); let error = null;
    if (p.word('else')) error = p.expr(); p.done('Write: require <condition> else "message"');
    noKids(l); list.push({ k: 'require', cond, error, line: l.line }); return;
  }
  if (w === 'set' || w === 'clear') {
    const p = lineParser(l, w.length); const start = p.cur; if (!p.is('id')) err(`After ${w}, name a variable: user.coins, member.coins, server.count, global.total, or a word for this run only.`, w.length + 1);
    p.multi = true; const v = p.name(); p.multi = false;
    if (v.t !== 'var') p.err(`${exprText(v)} is built in, so it can't be ${w === 'set' ? 'set' : 'cleared'}. Pick another name.`, start);
    if (!VAR_NAME.test(v.name)) p.err('A variable name is letters, digits and _, starting with a letter.', start);
    const ref = { scope: v.scope, name: v.name, target: v.target, ...(v.server ? { server: v.server } : {}), ...(v.more ? { more: v.more } : {}) };
    if (w === 'set') { p.need('op', '=', `Write: set ${exprText(v)} = <value>`); const value = p.expr(); p.done(); noKids(l); list.push({ k: 'set', v: ref, value, line: l.line }); return; }
    p.done(); noKids(l); list.push({ k: 'unset', v: ref, line: l.line }); return;
  }
  if (w === 'stop') { if (l.text !== 'stop') err('stop stands alone on its line.', 5); noKids(l); list.push({ k: 'stop', line: l.line }); return; }
  if (w === 'option') err('Options go right under a "when /name" line, before anything else.');
  if (w === 'when') err('A script has one "when" line, at the top. Make a new script for another command or event.');
  if (['title', 'description', 'color', 'field', 'footer', 'thumbnail', 'image', 'author'].includes(w)) err(`${w} goes under an embed line.`);
  if (w === 'button' || w === 'private') err(`${w} goes under a reply, send, dm or embed line.`);
  const fn = BY_CALL[w.toLowerCase()];
  if (fn && fn.kind === 'action') {
    const p = lineParser(l, w.length); const args = [];
    if (!p.is('end')) { do args.push(p.expr()); while (p.eat(',')); } p.done('Separate the values with commas.');
    checkArity(fn, args.length, err); noKids(l); list.push({ k: 'do', fn: fn.name, args, line: l.line }); return;
  }
  if (fn) err(`${w}(...) gives a value; use it inside a statement, like reply "{${w}(...)}" or set x = ${w}(...).`);
  if (w && /^\s*=/.test(l.text.slice(w.length))) err(`To set a variable, start the line with set: set ${l.text}`);
  return err(`Unknown statement "${w || l.text.split(/\s/)[0]}". A line starts with reply, send, dm, embed, if, else, switch, require, set, clear, split, remove, stop, or an action such as react or addRole.`);
}
function block(kids, parentLine) {
  const list = []; for (const k of kids) parseStmt(k, list);
  if (!list.some((s) => s.k !== 'comment')) throw new ConstructError(`Indent at least one line under this ${firstWord(parentLine)}.`, parentLine.line, parentLine.col + 1);
  return list;
}

/** Parse a whole .const script. Throws ConstructError (line and column) on the first problem. */
export function parseConp(src) {
  const all = nest(lines(src)); const lead = [];
  let i = 0; while (i < all.length && all[i].text.startsWith('#')) lead.push(all[i++]);
  const head = all[i];
  if (!head) throw new ConstructError('This script is empty. Start it with a "when" line, like: when /ping', 1, 1);
  if (firstWord(head) !== 'when') throw new ConstructError('A script starts with a "when" line, like: when /ping "Check the bot"', head.line, head.col + 1);
  const trigger = parseHeader(head);
  const bodyLines = [...head.kids, ...all.slice(i + 1)];
  const body = []; for (const c of lead) body.push({ k: 'comment', text: c.text.replace(/^#\s?/, ''), line: c.line, top: true }); // notes above the when line stay above it
  let j = 0;
  for (; j < bodyLines.length && (firstWord(bodyLines[j]) === 'option' || bodyLines[j].text.startsWith('#')); j++) {
    const l = bodyLines[j]; if (l.text.startsWith('#')) { body.push({ k: 'comment', text: l.text.replace(/^#\s?/, ''), line: l.line }); continue; }
    if (trigger.type !== 'slash') throw new ConstructError('Only slash commands (when /name) have options. Prefix commands read message.args.', l.line, l.col + 1);
    const o = parseOption(l); noKids(l);
    if (trigger.options.some((x) => x.name === o.name)) throw new ConstructError(`There is already an option called ${o.name}.`, l.line, l.col + 1);
    if (o.required && trigger.options.some((x) => !x.required)) throw new ConstructError('Required options must come before optional ones (Discord asks for this).', l.line, l.col + 1);
    if (trigger.options.length >= 25) throw new ConstructError('A command can have at most 25 options.', l.line, l.col + 1);
    trigger.options.push(o);
  }
  for (; j < bodyLines.length; j++) parseStmt(bodyLines[j], body);
  if (trigger.type === 'slash') checkOptionRefs(body, trigger);
  return assignIds({ trigger, body });
}

function* exprs(list) {
  const inExpr = function* (e) { if (!e || typeof e !== 'object') return; yield e; if (e.t === 'str') for (const p of e.parts) if (typeof p === 'object') yield* inExpr(p); if (e.args) for (const a of e.args) yield* inExpr(a); if (e.a) yield* inExpr(e.a); if (e.b) yield* inExpr(e.b); if (e.target) yield* inExpr(e.target); if (e.server) yield* inExpr(e.server); if (e.more) for (const x of e.more) yield* inExpr(x); };
  for (const s of list) {
    for (const k of ['text', 'cond', 'error', 'value']) yield* inExpr(s[k]);
    for (const x of [s.v?.target, s.v?.server, ...(s.v?.more || []), s.value && s.k === 'switch' ? null : null]) if (x) yield* inExpr(x);
    if (s.k === 'switch') { yield* inExpr(s.value); for (const c of s.cases) { for (const x of c.values) yield* inExpr(x); yield* exprs(c.body); } if (s.default) yield* exprs(s.default); }
    if (s.args) for (const a of s.args) yield* inExpr(a);
    if (s.embed) { for (const k of ['title', 'description', 'footer', 'thumbnail', 'image', 'author']) yield* inExpr(s.embed[k]); for (const f of s.embed.fields) { yield* inExpr(f.name); yield* inExpr(f.value); } }
    for (const b of s.buttons || []) { yield* inExpr(b.label); yield* inExpr(b.url); }
    if (s.then) yield* exprs(s.then); if (s.else) yield* exprs(s.else);
  }
}
export function checkOptionRefs(body, trigger) {
  for (const e of exprs(body)) if (e.t === 'call' && e.fn === 'option' && e.args[0]?.t === 'str' && e.args[0].parts.length === 1 && typeof e.args[0].parts[0] === 'string') {
    const n = e.args[0].parts[0]; if (!trigger.options.some((o) => o.name === n)) throw new ConstructError(`option.${n} is used, but /${trigger.name} has no option called ${n}. Add: option ${n}: text "..."`, findLine(body, e), 1);
  }
}
function findLine(body, target) { for (const s of body) { for (const e of exprs([s])) if (e === target) return s.line || 1; } return 1; }
export { exprs as allExprs };

// ---------------------------------------------------------------- printing
const PREC = { or: 1, and: 2, '==': 4, '!=': 4, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
const precOf = (e) => (e.t === 'bin' ? PREC[e.op] : e.t === 'not' ? 3 : e.t === 'num' && e.v < 0 ? 5.5 : 9);
const escText = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
/** The ids of a user, member or server variable as Construct texts, or null when it has none (a missing user or server is written user.id or server.id). */
function idArgs(v) {
  const t = (x) => exprText(x), more = (v.more || []).map(t);
  if (v.scope === 'user') return v.target || more.length ? [v.target ? t(v.target) : 'user.id', ...more] : null;
  if (v.scope === 'member') return v.target || v.server || more.length ? [v.target ? t(v.target) : 'user.id', ...(v.server || more.length ? [v.server ? t(v.server) : 'server.id'] : []), ...more] : null;
  if (v.scope === 'server') return v.server || more.length ? [v.server ? t(v.server) : 'server.id', ...more] : null;
  return null;
}
export function exprText(e) {
  switch (e.t) {
    case 'num': return String(e.v);
    case 'bool': return e.v ? 'yes' : 'no';
    case 'str': return `"${e.parts.map((p) => (typeof p === 'string' ? escText(p) : `{${exprText(p)}}`)).join('')}"`;
    case 'var': { if (e.scope === 'temp') return e.name; const ids = idArgs(e); return ids ? `${e.scope}(${ids.join(', ')}).${e.name}` : `${e.scope}.${e.name}`; }
    case 'not': return `not ${wrap(e.a, 3)}`;
    case 'bin': { const p = PREC[e.op]; return `${wrap(e.a, p)} ${e.op} ${wrap(e.b, p + 0.5)}`; }
    case 'call': {
      const fn = FUNCTIONS[e.fn]; if (!fn) throw new ConstructError(`Unknown function ${e.fn}.`);
      if (fn.name === 'grabSplit' && e.args.length === 2 && e.args[0].t === 'str' && e.args[0].parts.length === 1 && typeof e.args[0].parts[0] === 'string' && VAR_NAME.test(e.args[0].parts[0])) return `${e.args[0].parts[0]}[${exprText(e.args[1])}]`;
      if (fn.name === 'option' && e.args.length === 1 && e.args[0].t === 'str' && e.args[0].parts.length === 1 && typeof e.args[0].parts[0] === 'string' && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(e.args[0].parts[0]) && !e.args[0].parts[0].includes('-')) return `option.${e.args[0].parts[0]}`;
      if (fn.conp.prop && fn.conp.prop !== 'option.*' && !e.args.length) return fn.conp.prop;
      if (fn.target && fn.conp.prop && e.args.length === 1) return `user(${exprText(e.args[0])}).${fn.conp.prop.slice(5)}`;
      if (fn.conp.call) return `${fn.conp.call}(${e.args.map(exprText).join(', ')})`;
      throw new ConstructError(`${fn.conp.prop} can't take values in Construct.`);
    }
    default: throw new ConstructError(`Unknown expression ${e.t}.`);
  }
}
const wrap = (e, need) => (precOf(e) < need ? `(${exprText(e)})` : exprText(e));

const splitIdText = (id) => (id.t === 'str' && id.parts.length === 1 && typeof id.parts[0] === 'string' && VAR_NAME.test(id.parts[0]) ? id.parts[0] : exprText(id));
function printMsgParts(r, pad, out) {
  for (const b of r.buttons) out.push(`${pad}button ${exprText(b.label)} ${b.style === 'link' ? `link ${exprText(b.url)}` : `id ${b.id}${b.style !== 'blue' ? ` style ${b.style}` : ''}`}`);
  if (r.ephemeral) out.push(`${pad}private`);
}
function printEmbed(e, pad, out) {
  for (const k of ['author', 'title', 'description']) if (e[k]) out.push(`${pad}${k} ${exprText(e[k])}`);
  if (e.color) out.push(`${pad}color ${Object.entries(COLOR_NAMES).find(([, v]) => v === e.color)?.[0] ?? e.color}`);
  for (const f of e.fields) out.push(`${pad}field ${exprText(f.name)}, ${exprText(f.value)}${f.inline ? ' inline' : ''}`);
  for (const k of ['thumbnail', 'image', 'footer']) if (e[k]) out.push(`${pad}${k} ${exprText(e[k])}`);
}
function printStmts(list, pad, out) {
  for (const s of list) {
    if (s.k === 'comment') out.push(`${pad}# ${s.text}`.replace(/# $/, '#'));
    else if (s.k === 'reply') {
      const w = { reply: 'reply', channel: 'send', dm: 'dm' }[s.to];
      if (!s.text && s.embed && s.to === 'reply') { out.push(`${pad}embed`); printEmbed(s.embed, `${pad}  `, out); printMsgParts(s, `${pad}  `, out); continue; }
      out.push(`${pad}${w}${s.text ? ` ${exprText(s.text)}` : ''}`);
      if (s.embed) { out.push(`${pad}  embed`); printEmbed(s.embed, `${pad}    `, out); }
      printMsgParts(s, `${pad}  `, out);
    } else if (s.k === 'if') {
      out.push(`${pad}if ${exprText(s.cond)}`); printStmts(s.then, `${pad}  `, out);
      let e = s.else;
      while (e && e.length === 1 && e[0].k === 'if') { out.push(`${pad}else if ${exprText(e[0].cond)}`); printStmts(e[0].then, `${pad}  `, out); e = e[0].else; }
      if (e) { out.push(`${pad}else`); printStmts(e, `${pad}  `, out); }
    } else if (s.k === 'switch') {
      out.push(`${pad}switch ${exprText(s.value)}`);
      for (const c of s.cases) { out.push(`${pad}  case ${c.values.map((x) => wrap(x, 5)).join(' or ')}`); printStmts(c.body, `${pad}    `, out); }
      if (s.default) { out.push(`${pad}  default`); printStmts(s.default, `${pad}    `, out); }
    } else if (s.k === 'require') out.push(`${pad}require ${exprText(s.cond)}${s.error ? ` else ${exprText(s.error)}` : ''}`);
    else if (s.k === 'set') out.push(`${pad}set ${exprText({ t: 'var', ...s.v })} = ${exprText(s.value)}`);
    else if (s.k === 'unset') out.push(`${pad}clear ${exprText({ t: 'var', ...s.v })}`);
    else if (s.k === 'stop') out.push(`${pad}stop`);
    else if (s.k === 'do' && s.fn === 'split') { const [t, sep, id] = s.args; out.push(`${pad}split ${exprText(t)} by ${exprText(sep)} as ${splitIdText(id)}`); }
    else if (s.k === 'do' && s.fn === 'splitPurge') { const [id, ...ix] = s.args; out.push(`${pad}remove ${splitIdText(id)}[${ix.map(exprText).join(', ')}]`); }
    else if (s.k === 'do') { const fn = FUNCTIONS[s.fn]; out.push(`${pad}${fn.conp.call}${s.args.length ? ` ${s.args.map(exprText).join(', ')}` : ''}`); }
    else throw new ConstructError(`Unknown statement ${s.k}.`);
  }
}
function headerText(tr) {
  if (tr.type === 'slash') return `when /${tr.name}${tr.description ? ` "${escText(tr.description)}"` : ''}`;
  if (tr.type === 'prefix') return `when ${[tr.name, ...tr.aliases].map((n) => `!${n}`).join(' or ')}`;
  if (tr.event === 'buttonClick') return tr.filter ? `when button "${tr.filter}" is clicked` : 'when any button is clicked';
  return `when ${EVENTS[tr.event]}`;
}
/** Print an IR script as Construct text. */
export function printConp(script) {
  const out = [], body = [...script.body];
  while (body[0]?.k === 'comment' && body[0].top) out.push(`# ${body.shift().text}`.replace(/# $/, '#'));
  out.push(headerText(script.trigger));
  for (const o of script.trigger.options || []) out.push(`  option ${o.name}: ${o.type}${o.description ? ` "${escText(o.description)}"` : ''}${o.required ? '' : ' optional'}`);
  printStmts(body, '  ', out);
  return `${out.join('\n')}\n`;
}
