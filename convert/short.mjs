// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// The short style (discord 0.0.5): a moved script is one block
// ($slash[give;...] ... $endslash) in the ConsCompact names, in the order the old lines had. Legacy helpers stay only
// where the old rule really differs from Construct's (comparing "5" with 5, + on texts, old yes/no values), each place
// marked once per script with a $-- note.
import { triggerLabel } from './ir.mjs';

// "..." for Construct (the same escapes as convert.mjs).
export const q = (s) => `"${String(s).replace(/[\\"$[\];]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t')}"`;
// Text written as it is, inside [ ]: only $ [ ] ; \ and line breaks need a \ .
const plain = (s) => String(s).replace(/[\\$[\];]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t');
// Text that Construct would read as something else when written plainly: a number or a sum, yes/no, nil, or spaces at the ends.
const needsQuotes = (s) => s === '' || /^\s|\s$/.test(s) || /^(true|false|nil)$/i.test(s) || (/\d/.test(s) && /^[\s\d.+\-*/%()<>=!&|]+$/.test(s)) || /^"/.test(s);
const safeName = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'x';

const PERSON = { username: 'username', userMention: 'userMention', displayName: 'displayName', userAvatar: 'userAvatar' };
const PERSON_OLD = { isBot: 'bot', creationDate: 'created', memberJoined: 'joined' };
const FIELD_SHORT = { serverName: '$serverName', serverId: '$guildID', channelName: '$channelName', channelId: '$channelID', buttonId: '$customID', emoji: '$emoji' };
const FIELD_OLD = { memberCount: ['server', 'members'], serverIcon: ['server', 'icon'], messageContent: ['text'], messageId: ['id'] };
const EVENT_BLOCK = { memberJoin: 'join', memberLeave: 'leave', messageCreate: 'message', reactionAdd: 'reaction', buttonClick: 'button' };
const VAR_FN = { member: 'MemberVar', user: 'UserVar', server: 'ServerVar', global: 'GlobalVar' };
const NUMERIC_FNS = new Set(['random', 'round', 'floor', 'ceil', 'abs', 'min', 'max', 'now', 'length', 'wordCount', 'argCount', 'ping', 'cooldownLeft']);
const TEXT_FNS = new Set(['emoji', 'buttonId', 'messageContent', 'upper', 'lower', 'titleCase', 'replace', 'trim', 'crop', 'repeat', 'username', 'displayName', 'userMention', 'userAvatar', 'serverName', 'channelName', 'commandName', 'date', 'clock', 'botName']);
const ID_FNS = new Set(['authorId', 'serverId', 'channelId', 'messageId', 'botId']);

/** One script of a bot as a short-style block; { text, notes, legacy } (legacy: whether it needs $use[legacy]). */
export function shortBlock(bot, s) {
  const notes = [];
  const defaults = Object.fromEntries(bot.variables.map((v) => [v.name, v.default ?? '']));
  const optionTypes = Object.fromEntries((s.ir.trigger.options || []).map((o) => [o.name, o.type]));
  const out = [];
  const line = (d, t) => out.push(`${'  '.repeat(d)}${t}`);
  const note = (what, n) => notes.push(`${s.id}${n ? ` line ${n}` : ''}: ${what}`);
  let ctx = false, legacy = false, rule = false, switches = 0;
  const told = new Set();
  const explain = (d, key, text) => { if (!told.has(key)) { told.add(key); line(d, `$-- ${text}`); } };
  const useCtx = () => { ctx = true; return '$get[ctx]'; };
  const temps = new Set(), splits = new Set();
  // What each temporary variable holds, when every value set into it is the same kind (a dice roll is a number).
  const tempKinds = new Map();
  const seen = new Map();
  const scan = (list) => { for (const st of list || []) { if (st.k === 'set' && st.v.scope === 'temp') { const k = kind(st.value); seen.set(st.v.name, [...(seen.get(st.v.name) || []), k]); } if (st.k === 'unset' && st.v.scope === 'temp') seen.set(st.v.name, [...(seen.get(st.v.name) || []), 'any']); scan(st.then); scan(st.else); for (const c of st.cases || []) scan(c.body); scan(st.default); } };

  // What a value is known to be: 'num', 'text', 'id' (a Discord id, compared as text) or 'any'.
  const kind = (e) => {
    if (!e) return 'text';
    if (e.t === 'num') return 'num';
    if (e.t === 'bool') return 'bool';
    if (e.t === 'str') {
      const lit = e.parts.every((p) => typeof p === 'string');
      if (lit) return /^\s*-?\d+(\.\d+)?\s*$/.test(e.parts.join('')) ? 'any' : 'text';
      return e.parts.length === 1 ? kind(e.parts[0]) : 'text';
    }
    if (e.t === 'bin') return ['-', '*', '/', '%'].includes(e.op) ? 'num' : e.op === '+' ? (kind(e.a) === 'num' && kind(e.b) === 'num' ? 'num' : 'any') : 'bool';
    if (e.t === 'not') return 'bool';
    if (e.t === 'var') return e.scope === 'temp' ? (tempKinds.get(e.name) || 'any') : typeof defaults[e.name] === 'number' ? 'num' : 'any';
    if (e.t === 'call') {
      if (e.fn === 'option') {
        const name = e.args[0]?.t === 'str' && e.args[0].parts.length === 1 ? String(e.args[0].parts[0]) : null;
        const ty = optionTypes[name];
        return ty === 'whole' || ty === 'number' ? 'num' : ['user', 'channel', 'role'].includes(ty) ? 'id' : 'any';
      }
      if (NUMERIC_FNS.has(e.fn)) return 'num';
      if (ID_FNS.has(e.fn)) return 'id';
      if (TEXT_FNS.has(e.fn)) return 'text';
    }
    return 'any';
  };

  // A value as it goes inside [ ]: plain text with the calls in it, like Give $option[amount] coins.
  const value = (e) => {
    if (e === null || e === undefined) return '""';
    if (e.t === 'str') {
      const parts = [];
      for (const p of e.parts) { if (typeof p === 'string' && typeof parts[parts.length - 1] === 'string') parts[parts.length - 1] += p; else if (p !== '') parts.push(p); }
      if (!parts.length) return '""';
      const shape = parts.map((p) => (typeof p === 'string' ? p : 'x')).join('');
      const mathsLike = parts.length > 1 && /[+\-*/%<>=]/.test(shape) && /^[\sx\d.+\-*/%()<>=!&|]+$/.test(shape);
      const edges = typeof parts[0] === 'string' && /^\s/.test(parts[0]) || typeof parts[parts.length - 1] === 'string' && /\s$/.test(parts[parts.length - 1]);
      if (parts.length === 1 && typeof parts[0] === 'string') return needsQuotes(parts[0]) ? q(parts[0]) : plain(parts[0]);
      if (parts.length === 1) return value(parts[0]);
      if (mathsLike || edges) return `$join[${parts.map((p) => (typeof p === 'string' ? q(p) : value(p))).join(';')}]`;
      // a call written without [ ] that text follows straight on ($ping ms) gets [ ] so the name ends there
      return parts.map((p, i) => { if (typeof p === 'string') return plain(p); const c = value(p); return /\$[A-Za-z_][A-Za-z0-9_]*$/.test(c) && typeof parts[i + 1] === 'string' && /^[A-Za-z0-9_]/.test(parts[i + 1]) ? `${c}[]` : c; }).join('');
    }
    return expr(e);
  };

  const expr = (e) => {
    if (e === null || e === undefined) return '""';
    switch (e.t) {
      case 'num': return String(e.v);
      case 'bool': return e.v ? 'true' : 'false';
      case 'str': return value(e);
      case 'var': return readVar(e);
      case 'call': return callOf(e);
      case 'bin': {
        if (e.op === 'and' || e.op === 'or') return `${cond(e.a, true)} ${e.op === 'and' ? '&&' : '||'} ${cond(e.b, true)}`;
        const ka = kind(e.a), kb = kind(e.b);
        if (e.op === '+') {
          if (ka === 'num' && kb === 'num') return `${side(e.a)} + ${side(e.b)}`;
          legacy = rule = true; return `$call[legacy.plus;${expr(e.a)};${expr(e.b)}]`;
        }
        if (e.op === '%') return `$mod[${expr(e.a)};${expr(e.b)}]`;
        if (['-', '*', '/'].includes(e.op)) return `${side(e.a)} ${e.op} ${side(e.b)}`;
        // == != < > as the old bots did: numbers as numbers, else as text. Construct's own do the same when both sides are
        // known numbers, or both texts or ids.
        const same = (ka === 'num' && kb === 'num') || (['text', 'id'].includes(ka) && ['text', 'id'].includes(kb));
        if (same) return `${side(e.a)} ${e.op} ${side(e.b)}`;
        legacy = rule = true; return `$call[legacy.cmp;${expr(e.a)};${q(e.op)};${expr(e.b)}]`;
      }
      case 'not': return `!${cond(e.a, true)}`;
      default: note(`an expression of kind ${e.t} is not known; it became "".`); return '""';
    }
  };
  // One side of an operator: a sum inside a sum gets ( ).
  const side = (e) => (e && e.t === 'bin' && !['==', '!=', '<', '>', '<=', '>='].includes(e.op) ? `(${expr(e)})` : e && e.t === 'str' && e.parts.every((p) => typeof p === 'string') ? q(e.parts.join('')) : expr(e));
  // A condition; inner ones (beside && || !) get ( ) when they are comparisons.
  const cond = (e, inner = false) => {
    if (e && ((e.t === 'bin' && !['+', '-', '*', '/', '%'].includes(e.op)) || e.t === 'not' || e.t === 'bool')) {
      const c = expr(e);
      return inner && e.t === 'bin' ? `(${c})` : c;
    }
    legacy = rule = true; return `$call[legacy.truthy;${expr(e)}]`;
  };
  const opt = (e) => (e === undefined || e === null ? '' : expr(e));

  const readVar = (v) => {
    if (v.scope === 'temp') { temps.add(v.name); return `$get[${safeName(v.name)}]`; }
    if (!(v.name in defaults)) note(`the variable ${v.name} is not in the bot's variable list; it starts as 0.`);
    const def = defaults[v.name];
    const tail = def === undefined || def === 0 || def === '0' ? '' : `;${typeof def === 'number' ? def : q(def)}`;
    if (v.server && v.scope !== 'global') {
      legacy = true;
      return `$call[legacy.var;${useCtx()};${v.scope};${q(v.name)};${def === undefined ? '""' : typeof def === 'number' ? def : q(def)};${v.target ? expr(v.target) : 'nil'};${expr(v.server)}]`;
    }
    const name = plain(v.name);
    if (v.scope === 'member' || v.scope === 'user') {
      if (!v.target && !tail) return `$get${VAR_FN[v.scope]}[${name}]`;
      return `$get${VAR_FN[v.scope]}[${name};${opt(v.target)}${tail}]`;
    }
    return `$get${VAR_FN[v.scope]}[${name}${tail}]`;
  };
  const writeVar = (d, v, val) => {
    if (v.scope === 'temp') { temps.add(v.name); line(d, `$set[${safeName(v.name)};${val}]`); return; }
    const name = plain(v.name);
    if (v.server && v.scope !== 'global') {
      legacy = true;
      for (const t of [v.target, ...(v.more || [])]) line(d, `$call[legacy.setVar;${useCtx()};${v.scope};${q(v.name)};${val};${t ? expr(t) : 'nil'};${expr(v.server)}]`);
      return;
    }
    if (v.scope === 'member' || v.scope === 'user') {
      for (const t of [v.target, ...(v.more || [])]) line(d, `$set${VAR_FN[v.scope]}[${name};${val}${t ? `;${expr(t)}` : ''}]`);
      return;
    }
    if (v.more?.length) note('a server variable set for several servers: only this server is set now.');
    line(d, `$set${VAR_FN[v.scope]}[${name};${val}]`);
  };
  const splitName = (idExpr) => {
    const id = idExpr?.t === 'str' && idExpr.parts.length === 1 && typeof idExpr.parts[0] === 'string' ? idExpr.parts[0].trim() : null;
    if (!id) return null;
    splits.add(id); return `split_${safeName(id)}`;
  };

  const callOf = (e) => {
    const a = e.args.map(expr);
    if (PERSON[e.fn]) return e.args.length ? `$${PERSON[e.fn]}[${a[0]}]` : `$${PERSON[e.fn]}`;
    if (PERSON_OLD[e.fn]) { legacy = true; return `$call[legacy.about;${useCtx()};${e.args.length ? a[0] : 'nil'};${PERSON_OLD[e.fn]}]`; }
    if (FIELD_SHORT[e.fn]) return FIELD_SHORT[e.fn];
    if (FIELD_OLD[e.fn]) { legacy = true; return `$call[legacy.field;${useCtx()};${FIELD_OLD[e.fn].join(';')}]`; }
    switch (e.fn) {
      case 'authorId': return '$authorID';
      case 'hasRole': legacy = true; return `$call[legacy.hasRole;${useCtx()};${a[0]};${a[1] ?? 'nil'}]`;
      case 'mentioned': legacy = true; return `$call[legacy.mentioned;${useCtx()};${a[0] ?? 'nil'}]`;
      case 'args': return a.length ? `$message[${a[0]}]` : '$message';
      case 'argCount': return '$argCount';
      case 'option': return `$option[${e.args[0]?.t === 'str' ? value(e.args[0]) : a[0]}]`;
      case 'commandName': return '$commandName';
      case 'ping': return '$ping';
      case 'botName': return '$item[$bot;name]';
      case 'botId': return '$item[$bot;id]';
      case 'cooldownLeft': legacy = true; return '$call[legacy.cooldownLeft]';
      case 'upper': return `$upper[$text[${a[0]}]]`;
      case 'lower': return `$lower[$text[${a[0]}]]`;
      case 'titleCase': legacy = true; return `$call[legacy.titleCase;${a[0]}]`;
      case 'length': return `$count[$text[${a[0]}]]`;
      case 'replace': return `$replace[$text[${a[0]}];$text[${a[1]}];$text[${a[2]}]]`;
      case 'trim': return `$trim[$text[${a[0]}]]`;
      case 'contains': return `$contains[$lower[$text[${a[0]}]];$lower[$text[${a[1]}]]]`;
      case 'startsWith': return `$startsWith[$lower[$text[${a[0]}]];$lower[$text[${a[1]}]]]`;
      case 'crop': return `$slice[$text[${a[0]}];1;${a[1]}]`;
      case 'repeat': legacy = true; return `$call[legacy.repeatText;${a[0]};${a[1]}]`;
      case 'word': legacy = true; return `$call[legacy.word;${a[0]};${a[1]}]`;
      case 'wordCount': return `$count[$split[$text[${a[0]}]]]`;
      case 'isNumber': legacy = true; return `$call[legacy.isNumber;${a[0]}]`;
      case 'pick': legacy = true; if (a.length > 10) note('pick has more than 10 texts; only the first 10 are kept.'); return `$call[legacy.pick;${a.slice(0, 10).join(';')}]`;
      case 'format': legacy = true; return `$call[legacy.thousands;${a[0]}]`;
      case 'random': return `$random[${a[0]};${a[1]}]`;
      case 'round': return a.length > 1 ? `$round[${a[0]};${a[1]}]` : `$round[${a[0]}]`;
      case 'floor': case 'ceil': case 'abs': return `$${e.fn}[${a[0]}]`;
      case 'min': case 'max': return `$${e.fn}[${a.join(';')}]`;
      case 'now': return '$floor[$now]';
      case 'date': return '$date["YYYY-MM-DD"]';
      case 'clock': return '$date["hh:mm"]';
      case 'grabSplit': {
        const n = splitName(e.args[0]);
        if (!n) { note('grabSplit needs the split id written out; it became "".'); return '""'; }
        legacy = true; return `$call[legacy.grab;$get[${n}];${a[1]}]`;
      }
      default: note(`${e.fn} gives no value in the old bots either; it became "".`); return '""';
    }
  };

  const message = (st) => {
    if (!st.embed && !st.buttons.length) return value(st.text);
    const t = [];
    if (st.text) t.push('content', value(st.text));
    if (st.embed) {
      const em = [], e = st.embed;
      for (const k of ['title', 'description', 'footer', 'thumbnail', 'image', 'author']) if (e[k]) em.push(k, value(e[k]));
      if (e.color) em.push('color', q(e.color));
      if (e.fields.length) em.push('fields', `$list[${e.fields.map((f) => `$table[name;${value(f.name)};value;${value(f.value)};inline;${f.inline ? 'true' : 'false'}]`).join(';')}]`);
      t.push('embed', `$table[${em.join(';')}]`);
    }
    if (st.buttons.length) t.push('buttons', `$list[${st.buttons.map((b) => (b.url ? `$table[label;${value(b.label)};url;${value(b.url)}]` : `$table[label;${value(b.label)};id;${q(b.id ?? '')};style;${b.style || 'blue'}]`)).join(';')}]`);
    return `$table[${t.join(';')}]`;
  };
  const say = (d, st) => {
    if (st.to === 'dm' || st.to === 'channel') {
      const m = message(st);
      line(d, `$call[discord.${st.to === 'dm' ? 'dm' : 'send'};${useCtx()};${st.ephemeral ? `$table[content;${m}]` : m}]`);
      return;
    }
    line(d, `$reply[${message(st)}]`);
    if (st.ephemeral) line(d, '$ephemeral');
  };

  const action = (d, st) => {
    const a = st.args.map(expr);
    switch (st.fn) {
      case 'react': line(d, `$call[discord.react;${useCtx()};${a[0]}]`); return;
      case 'addRole': case 'removeRole': line(d, `$call[discord.${st.fn};${useCtx()};${a[1] ?? '$authorID'};${a[0]}]`); return;
      case 'setNick': line(d, `$call[discord.setNick;${useCtx()};${a[1] ?? '$authorID'};${a[0]}]`); return;
      case 'deleteMessage': line(d, `$call[discord.deleteMessage;${useCtx()}]`); return;
      case 'wait': line(d, `$wait[$max[0;$min[${a[0]};300]]]`); return;
      case 'log': line(d, `$print[${a[0]}]`); return;
      case 'cooldown':
        legacy = true;
        line(d, `$onlyIf[!$call[legacy.cooled;${useCtx()};${q(s.id)};${a[0]}]${st.args[1] ? `;${value(st.args[1])}` : ''}]`);
        return;
      case 'split': {
        const n = splitName(st.args[2]);
        if (!n) { note('split needs its id written out; it was left out.', st.line); return; }
        line(d, `$set[${n};$split[$text[${a[0]}];$text[${a[1]}]]]`); return;
      }
      case 'splitPurge': {
        const n = splitName(st.args[0]);
        if (!n) { note('remove (splitPurge) needs the split id written out; it was left out.', st.line); return; }
        if (a.length > 9) note('remove (splitPurge) takes at most 8 places here; the rest are left out.', st.line);
        legacy = true; line(d, `$set[${n};$call[legacy.purge;$get[${n}];${a.slice(1, 9).join(';')}]]`); return;
      }
      default: note(`${st.fn} is not known; it was left out.`, st.line);
    }
  };

  const block = (d, list) => { for (const st of list) stmt(d, st); };
  const stmt = (d, st) => {
    const mark = rule;
    const at = out.length;
    switch (st.k) {
      case 'comment': for (const l of String(st.text).split(/\r?\n/)) line(d, `$-- ${l}`); break;
      case 'reply': say(d, st); break;
      case 'if': {
        line(d, `$if[${cond(st.cond)}]`); block(d + 1, st.then);
        let rest = st.else;
        while (rest && rest.length === 1 && rest[0].k === 'if') { line(d, `$elseif[${cond(rest[0].cond)}]`); block(d + 1, rest[0].then); rest = rest[0].else; }
        if (rest && rest.length) { line(d, '$else'); block(d + 1, rest); }
        line(d, '$endif'); break;
      }
      case 'require': line(d, `$onlyIf[${cond(st.cond)}${st.error ? `;${value(st.error)}` : ''}]`); break;
      case 'set': writeVar(d, st.v, expr(st.value)); break;
      case 'unset': writeVar(d, st.v, '""'); break;
      case 'switch': {
        const v = `choice${++switches > 1 ? switches : ''}`;
        temps.add(`\0${v}`);
        line(d, `$set[${v};${expr(st.value)}]`);
        const cases = st.cases.filter((c) => c.values.length);
        const ks = kind(st.value);
        cases.forEach((c, i) => {
          const tests = c.values.map((x) => {
            const kx = kind(x);
            if ((ks === 'num' && kx === 'num') || (['text', 'id'].includes(ks) && ['text', 'id'].includes(kx))) return `$get[${v}] == ${side(x)}`;
            legacy = rule = true; return `$call[legacy.cmp;$get[${v}];"==";${expr(x)}]`;
          });
          line(d, `$${i ? 'elseif' : 'if'}[${tests.join(' || ')}]`);
          block(d + 1, c.body);
        });
        if (st.default && st.default.length) {
          if (cases.length) { line(d, '$else'); block(d + 1, st.default); line(d, '$endif'); } else block(d, st.default);
        } else if (cases.length) line(d, '$endif');
        break;
      }
      case 'stop': line(d, '$return'); break;
      case 'do': action(d, st); break;
      default: note(`a statement of kind ${st.k} is not known; it was left out.`, st.line);
    }
    // the first line in this script that needs a legacy helper says why, once
    if (!mark && rule && !told.has('legacy')) {
      told.add('legacy');
      out.splice(at, 0, `${'  '.repeat(d)}$-- legacy.naja keeps an old rule here (comparing "5" with 5, + on texts, or yes/no values).`);
    }
  };

  scan(s.ir.body);
  for (let pass = 0; pass < 3; pass++) { seen.clear(); scan(s.ir.body); for (const [n, ks] of seen) tempKinds.set(n, ks.every((k) => k === ks[0]) && ks[0] !== 'bool' ? ks[0] : 'any'); }
  block(1, s.ir.body);
  const body = out.splice(0);
  const tr = s.ir.trigger;
  if (tr.type === 'slash') {
    line(0, `$slash[${plain(tr.name)}${tr.description ? `;${plain(tr.description)}` : ''}]`);
    if (tr.options.length > 25) note(`/${tr.name} has ${tr.options.length} options; Discord takes 25, the rest are left out.`);
    for (const o of tr.options.slice(0, 25)) line(1, `$slashOption[${plain(o.name)};${o.type}${o.description || !o.required ? `;${o.description ? plain(o.description) : plain(o.name)}` : ''}${o.required ? '' : ';optional'}]`);
  } else if (tr.type === 'prefix') {
    line(0, `$prefix[${plain(String(tr.name).toLowerCase())}]`);
    for (const al of tr.aliases || []) line(1, `$prefixAlias[${plain(String(al).toLowerCase())}]`);
  } else {
    line(0, `$event[${EVENT_BLOCK[tr.event] || tr.event}]`);
    if (tr.event === 'buttonClick' && tr.filter) line(1, `$onlyIf[$customID == ${q(tr.filter)}]`);
  }
  if (ctx) line(1, '$let[ctx;$item[$context;event]]');
  for (const t of temps) line(1, t.startsWith('\0') ? `$let[${t.slice(1)};""]` : `$let[${safeName(t)};""]`);
  for (const sp of splits) line(1, `$let[split_${safeName(sp)};nil]`);
  out.push(...body);
  line(0, `$end${tr.type === 'slash' ? 'slash' : tr.type === 'prefix' ? 'prefix' : 'event'}`);
  return { text: `${out.join('\n')}\n`, notes, legacy };
}

/** A whole bot in the short style: one file with every block, then the start. */
export function shortBot(bot) {
  const notes = [], blocks = [];
  let legacy = false;
  for (const s of bot.scripts) {
    if (s.error) { notes.push(`${s.id}: could not be read (${s.error}); it is left out.`); continue; }
    const tr = s.ir.trigger;
    const what = tr.type === 'event' ? `When ${triggerLabel(tr)}` : triggerLabel(tr, bot.settings.prefix || '!');
    const r = shortBlock(bot, s);
    notes.push(...r.notes);
    legacy = legacy || r.legacy;
    blocks.push(`$-- ${what}\n${r.text}`);
  }
  return { blocks, notes, legacy };
}
