// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// Converts the Construct app's bots (.construct projects, .const and .conca scripts) into one Construct
// (.naja) bot on discord:  node convert.mjs <bot.construct | script.const | script.conca> [--yes] [--out <folder>]
// It says what it will write and asks first (--yes skips the question), copies the old file to <file>.bak and
// keeps any file it would overwrite as <name>.bak, writes <bot>.naja and legacy.naja (helpers that keep the old
// rules for values, variables and cooldowns), and lists what it could not convert (also as $-- notes in the bot).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseConp } from './conp.mjs';
import { parseCc1, printCc1 } from './cc1.mjs';
import { triggerLabel } from './ir.mjs';
import { shortBlock, shortBot } from './short.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** A Construct text in quotes. */
const q = (s) => `"${String(s).replace(/[\\"$[\];]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t')}"`;
const safeName = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'x';

const EVENT_OF = { memberJoin: 'Join', memberLeave: 'Leave', messageCreate: 'Message', reactionAdd: 'Reaction', buttonClick: 'Button' };
const PERSON = { username: 'name', userMention: 'mention', displayName: 'nick', userAvatar: 'avatar', isBot: 'bot', creationDate: 'created', memberJoined: 'joined' };
const FIELD = {
  serverName: ['server', 'name'], serverId: ['server', 'id'], memberCount: ['server', 'members'], serverIcon: ['server', 'icon'],
  channelName: ['channel', 'name'], channelId: ['channel', 'id'], messageContent: ['text'], messageId: ['id'], buttonId: ['id'], emoji: ['emoji'],
};

/** The whole bot in one file in the short style (2b); convertBot is the older long form. */
export function convertShort(bot) {
  const { blocks, notes, legacy } = shortBot(bot);
  const st = bot.settings, options = [];
  if (st.prefix) options.push('prefix', q(st.prefix));
  if (st.guildId) options.push('server', q(st.guildId));
  if (Array.isArray(st.intents)) options.push('intents', `$list[${st.intents.map(q).join(';')}]`);
  if (st.status && st.status !== 'online') options.push('status', q(st.status));
  if (st.activity && st.activity.text) options.push('activity', q(st.activity.text), 'activityType', q(st.activity.type || 'Playing'));
  const head = [
    `$-- ${bot.name}: converted from the Construct app by discord's converter (${new Date().toISOString().slice(0, 10)}).`,
    '$-- Run it with: najova run <this file>. Each command is a block in the names the Construct app used.',
    ...(legacy ? ['$-- legacy.naja beside it keeps the old rules where Construct\'s own differ (marked with a $-- note).'] : []),
    '$-- date and clock now give local time (the old bots gave UTC).',
    ...notes.map((n) => `$-- Not converted: ${n}`),
    '$use[discord]',
    ...(legacy ? ['$use[legacy]'] : []),
    '',
  ];
  const start = ['$-- The bot token comes from the environment: set DISCORD_TOKEN before najova run.', `$start[$env[DISCORD_TOKEN]${options.length ? `;$table[${options.join(';')}]` : ''}]`];
  return { text: `${[...head, blocks.join('\n'), ...start].join('\n')}\n`, notes, legacy };
}

/** Reads a bot (or one script) into { name, settings, variables, scripts: [{ id, ir }] }. */
export function readBot(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file, path.extname(file));
  if (ext === '.const' || ext === '.conca') {
    const ir = ext === '.conca' ? parseCc1(text) : parseConp(text);
    return { name: base, settings: { prefix: '!' }, variables: [], scripts: [{ id: base, ir }], single: true };
  }
  const bot = JSON.parse(text);
  if (bot.format !== 'nylonlabs-construct') throw new Error(`${path.basename(file)} is not a Construct app bot (format "${bot.format}").`);
  return botFromProject(bot, base);
}

/** The same from a bot already read (the Construct app's move hands over its open bot). */
export function botFromProject(bot, base = 'bot') {
  const scripts = [];
  for (const s of bot.scripts || []) {
    try { scripts.push({ id: s.id, folder: s.folder, ir: s.lang === 'cc1' ? parseCc1(s.source) : parseConp(s.source) }); } catch (e) { scripts.push({ id: s.id, folder: s.folder, label: s.label, error: e.message, line: e.line || 0, source: s.source }); }
  }
  return { name: bot.name || base, settings: bot.settings || {}, variables: bot.variables || [], scripts, folders: bot.folders || [], testProfile: bot.testProfile || null, tabGroups: bot.tabGroups || [] };
}

/** The .naja text of a bot, and the notes on what did not convert. With part, the text of one script of a project:
 * no log-in, and a script for every message works on its own copy (other files listen to the same message). */
export function convertBot(bot, { part = false } = {}) {
  const notes = [];
  const defaults = Object.fromEntries(bot.variables.map((v) => [v.name, v.default ?? '']));
  const out = [];
  const line = (depth, s) => out.push(`${'  '.repeat(depth)}${s}`);

  for (const s of bot.scripts) {
    if (s.error) { notes.push(`${s.id}: could not be read (${s.error}); it is left out.`); continue; }
    const fn = `s_${safeName(s.id)}`;
    const temps = new Set(), splits = new Set(), body = [];
    let switches = 0;
    const note = (what, lineNo) => notes.push(`${s.id}${lineNo ? ` line ${lineNo}` : ''}: ${what}`);

    const expr = (e) => {
      if (e === null || e === undefined) return '""';
      switch (e.t) {
        case 'num': return e.v < 0 ? `(${e.v})` : String(e.v);
        case 'bool': return e.v ? 'true' : 'false';
        case 'str': {
          const parts = [];
          for (const p of e.parts) { if (typeof p === 'string' && typeof parts[parts.length - 1] === 'string') parts[parts.length - 1] += p; else if (p !== '') parts.push(p); }
          if (!parts.length) return '""';
          const codes = parts.map((p) => (typeof p === 'string' ? q(p) : expr(p)));
          return codes.length === 1 ? codes[0] : `$join[${codes.join(';')}]`;
        }
        case 'var': return readVar(e);
        case 'call': return callOf(e);
        case 'bin': {
          if (e.op === 'and' || e.op === 'or') return `(${cond(e.a)}) ${e.op === 'and' ? '&&' : '||'} (${cond(e.b)})`;
          if (e.op === '+') return `$call[legacy.plus;${expr(e.a)};${expr(e.b)}]`;
          if (e.op === '%') return `$mod[${expr(e.a)};${expr(e.b)}]`;
          if (['-', '*', '/'].includes(e.op)) return `(${expr(e.a)}) ${e.op} (${expr(e.b)})`;
          return `$call[legacy.cmp;${expr(e.a)};${q(e.op)};${expr(e.b)}]`;
        }
        case 'not': return `!(${cond(e.a)})`;
        default: note(`an expression of kind ${e.t} is not known; it became "".`); return '""';
      }
    };
    const cond = (e) => (e && ((e.t === 'bin' && !['+', '-', '*', '/', '%'].includes(e.op)) || e.t === 'not' || e.t === 'bool') ? expr(e) : `$call[legacy.truthy;${expr(e)}]`);
    const opt = (e) => (e === undefined || e === null ? 'nil' : expr(e));

    const readVar = (v) => {
      if (v.scope === 'temp') { temps.add(v.name); return `$get[v_${safeName(v.name)}]`; }
      if (!(v.name in defaults)) note(`the variable ${v.name} is not in the bot's variable list; it starts as "".`);
      return `$call[legacy.var;$get[ctx];${v.scope};${q(v.name)};${defaults[v.name] === undefined ? '""' : typeof defaults[v.name] === 'number' ? defaults[v.name] : q(defaults[v.name])};${opt(v.target)};${opt(v.server)}]`;
    };
    const writeVar = (d, v, value) => {
      if (v.scope === 'temp') { temps.add(v.name); line(d, `$set[v_${safeName(v.name)};${value}]`); return; }
      const targets = [v.target, ...(v.more || [])];
      for (const t of targets) line(d, `$call[legacy.setVar;$get[ctx];${v.scope};${q(v.name)};${value};${opt(t)};${opt(v.server)}]`);
    };
    const splitName = (idExpr) => {
      const id = idExpr?.t === 'str' && idExpr.parts.length === 1 && typeof idExpr.parts[0] === 'string' ? idExpr.parts[0].trim() : null;
      if (!id) return null;
      splits.add(id); return `split_${safeName(id)}`;
    };

    const callOf = (e) => {
      const a = e.args.map(expr);
      const person = PERSON[e.fn];
      if (person) return e.args.length ? `$call[legacy.about;$get[ctx];${a[0]};${person}]` : `$call[legacy.about;$get[ctx];nil;${person}]`;
      if (FIELD[e.fn]) return `$call[legacy.field;$get[ctx];${FIELD[e.fn].join(';')}]`;
      switch (e.fn) {
        case 'authorId': return '$get[ctx.user.id]';
        case 'hasRole': return `$call[legacy.hasRole;$get[ctx];${a[0]};${a[1] ?? 'nil'}]`;
        case 'mentioned': return `$call[legacy.mentioned;$get[ctx];${a[0] ?? 'nil'}]`;
        case 'args': return a.length ? `$call[legacy.arg;$get[ctx];${a[0]}]` : '$call[legacy.argsText;$get[ctx]]';
        case 'argCount': return '$call[legacy.argCount;$get[ctx]]';
        case 'option': return `$call[legacy.option;$get[ctx];${a[0]}]`;
        case 'commandName': return '$call[legacy.commandName;$get[ctx]]';
        case 'ping': return '$call[discord.ping]';
        case 'botName': return '$item[$call[discord.bot];name]';
        case 'botId': return '$item[$call[discord.bot];id]';
        case 'cooldownLeft': return '$call[legacy.cooldownLeft]';
        case 'upper': return `$upper[$text[${a[0]}]]`;
        case 'lower': return `$lower[$text[${a[0]}]]`;
        case 'titleCase': return `$call[legacy.titleCase;${a[0]}]`;
        case 'length': return `$count[$text[${a[0]}]]`;
        case 'replace': return `$replace[$text[${a[0]}];$text[${a[1]}];$text[${a[2]}]]`;
        case 'trim': return `$trim[$text[${a[0]}]]`;
        case 'contains': return `$contains[$lower[$text[${a[0]}]];$lower[$text[${a[1]}]]]`;
        case 'startsWith': return `$startsWith[$lower[$text[${a[0]}]];$lower[$text[${a[1]}]]]`;
        case 'crop': return `$slice[$text[${a[0]}];1;${a[1]}]`;
        case 'repeat': return `$call[legacy.repeatText;${a[0]};${a[1]}]`;
        case 'word': return `$call[legacy.word;${a[0]};${a[1]}]`;
        case 'wordCount': return `$count[$split[$text[${a[0]}]]]`;
        case 'isNumber': return `$call[legacy.isNumber;${a[0]}]`;
        case 'pick': if (a.length > 10) note('pick has more than 10 texts; only the first 10 are kept.'); return `$call[legacy.pick;${a.slice(0, 10).join(';')}]`;
        case 'format': return `$call[legacy.thousands;${a[0]}]`;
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
          return `$call[legacy.grab;$get[${n}];${a[1]}]`;
        }
        default: note(`${e.fn} gives no value in the old bots either; it became "".`); return '""';
      }
    };

    const message = (st) => {
      const simple = !st.embed && !st.buttons.length && !st.ephemeral;
      if (simple) return expr(st.text);
      const t = [];
      if (st.text) t.push('content', expr(st.text));
      if (st.embed) {
        const e = st.embed, em = [];
        for (const k of ['title', 'description', 'footer', 'thumbnail', 'image', 'author']) if (e[k]) em.push(k, expr(e[k]));
        if (e.color) em.push('color', q(e.color));
        if (e.fields.length) em.push('fields', `$list[${e.fields.map((f) => `$table[name;${expr(f.name)};value;${expr(f.value)};inline;${f.inline ? 'true' : 'false'}]`).join(';')}]`);
        t.push('embed', `$table[${em.join(';')}]`);
      }
      if (st.buttons.length) {
        t.push('buttons', `$list[${st.buttons.map((b) => (b.url ? `$table[label;${expr(b.label)};url;${expr(b.url)}]` : `$table[label;${expr(b.label)};id;${q(b.id ?? '')};style;${b.style || 'blue'}]`)).join(';')}]`);
      }
      if (st.ephemeral) t.push('private', 'true');
      return `$table[${t.join(';')}]`;
    };
    const say = (d, st) => line(d, `$call[discord.${st.to === 'dm' ? 'dm' : st.to === 'channel' ? 'send' : 'reply'};$get[ctx];${message(st)}]`);

    const action = (d, st) => {
      const a = st.args.map(expr);
      switch (st.fn) {
        case 'react': line(d, `$call[discord.react;$get[ctx];${a[0]}]`); return;
        case 'addRole': case 'removeRole': line(d, `$call[discord.${st.fn};$get[ctx];${a[1] ?? '$get[ctx.user.id]'};${a[0]}]`); return;
        case 'setNick': line(d, `$call[discord.setNick;$get[ctx];${a[1] ?? '$get[ctx.user.id]'};${a[0]}]`); return;
        case 'deleteMessage': line(d, '$call[discord.deleteMessage;$get[ctx]]'); return;
        case 'wait': line(d, `$wait[$max[0;$min[${a[0]};300]]]`); return;
        case 'log': line(d, `$print[$text[${a[0]}]]`); return;
        case 'cooldown':
          line(d, `$if[$call[legacy.cooled;$get[ctx];${q(s.id)};${a[0]}]]`);
          if (st.args[1]) line(d + 1, `$call[discord.reply;$get[ctx];$table[content;${a[1]};private;true]]`);
          line(d + 1, '$return'); line(d, '$endif'); return;
        case 'split': {
          const n = splitName(st.args[2]);
          if (!n) { note('split needs its id written out; it was left out.', st.line); return; }
          line(d, `$set[${n};$split[$text[${a[0]}];$text[${a[1]}]]]`); return;
        }
        case 'splitPurge': {
          const n = splitName(st.args[0]);
          if (!n) { note('remove (splitPurge) needs the split id written out; it was left out.', st.line); return; }
          if (a.length > 9) note('remove (splitPurge) takes at most 8 places here; the rest are left out.', st.line);
          line(d, `$set[${n};$call[legacy.purge;$get[${n}];${a.slice(1, 9).join(';')}]]`); return;
        }
        default: note(`${st.fn} is not known; it was left out.`, st.line);
      }
    };

    const block = (d, list) => { for (const st of list) stmt(d, st); };
    const stmt = (d, st) => {
      switch (st.k) {
        case 'comment': for (const l of String(st.text).split(/\r?\n/)) line(d, `$-- ${l}`); return;
        case 'reply': say(d, st); return;
        case 'if': {
          line(d, `$if[${cond(st.cond)}]`); block(d + 1, st.then);
          let rest = st.else;
          while (rest && rest.length === 1 && rest[0].k === 'if') { line(d, `$elseif[${cond(rest[0].cond)}]`); block(d + 1, rest[0].then); rest = rest[0].else; }
          if (rest && rest.length) { line(d, '$else'); block(d + 1, rest); }
          line(d, '$endif'); return;
        }
        case 'require':
          line(d, `$if[!(${cond(st.cond)})]`);
          if (st.error) line(d + 1, `$call[discord.reply;$get[ctx];$table[content;${expr(st.error)};private;true]]`);
          line(d + 1, '$return'); line(d, '$endif'); return;
        case 'set': writeVar(d, st.v, expr(st.value)); return;
        case 'unset': writeVar(d, st.v, '""'); return;
        case 'switch': {
          const v = `sw_${++switches}`;
          temps.add(`\0${v}`);
          line(d, `$set[${v};${expr(st.value)}]`);
          const cases = st.cases.filter((c) => c.values.length);
          cases.forEach((c, i) => {
            line(d, `$${i ? 'elseif' : 'if'}[${c.values.map((x) => `$call[legacy.cmp;$get[${v}];"==";${expr(x)}]`).join(' || ')}]`);
            block(d + 1, c.body);
          });
          if (st.default && st.default.length) {
            if (cases.length) { line(d, '$else'); block(d + 1, st.default); line(d, '$endif'); } else block(d, st.default);
          } else if (cases.length) line(d, '$endif');
          return;
        }
        case 'stop': line(d, '$return'); return;
        case 'do': action(d, st); return;
        default: note(`a statement of kind ${st.k} is not known; it was left out.`, st.line);
      }
    };

    const saved = out.length;
    block(1, s.ir.body);
    body.push(...out.splice(saved));
    const tr = s.ir.trigger;
    const what = tr.type === 'slash' ? `/${tr.name}` : tr.type === 'prefix' ? `${bot.settings.prefix || '!'}${tr.name}` : `when ${tr.event}${tr.filter ? ` "${tr.filter}"` : ''}`;
    line(0, `$-- ${s.id} (${what})`);
    line(0, `$function[${fn};ctx]`);
    for (const t of temps) line(1, t.startsWith('\0') ? `$let[${t.slice(1)};""]` : `$let[v_${safeName(t)};""]`);
    for (const sp of splits) line(1, `$let[split_${safeName(sp)};nil]`);
    out.push(...body);
    line(0, '$endfunction');
    line(0, '');
    s.fn = fn;
  }

  // ---- What starts each script.
  const ok = bot.scripts.filter((s) => s.fn);
  const run = (d, s, ctx) => {
    line(d, '$try'); line(d + 1, `$call[${s.fn};${ctx}]`);
    line(d, '$catch[e]'); line(d + 1, `$print[$join[${q(`${s.id} stopped: `)};$get[e]]]`); line(d, '$endtry');
  };
  const slash = ok.filter((s) => s.ir.trigger.type === 'slash');
  for (const s of slash) {
    const t = s.ir.trigger;
    if (t.options.length > 8) notes.push(`${s.id}: /${t.name} has ${t.options.length} options; discord.slash takes 8, the rest are left out.`);
    const opts = t.options.slice(0, 8).map((o) => q(`${o.name}:${o.type}${o.required ? '' : '?'}${o.description ? `:${o.description}` : ''}`));
    line(0, `$call[discord.slash;${q(t.name)};${q(t.description || t.name)}${opts.map((o) => `;${o}`).join('')}]`);
  }
  if (slash.length) {
    line(0, '$on[discord.Slash;cmd]');
    for (const s of slash) { line(1, `$if[$get[cmd.name] == ${q(s.ir.trigger.name)}]`); run(2, s, '$get[cmd]'); line(1, '$endif'); }
    line(0, '$endon');
  }
  const prefix = ok.filter((s) => s.ir.trigger.type === 'prefix');
  const onMessage = ok.filter((s) => s.ir.trigger.type === 'event' && s.ir.trigger.event === 'messageCreate');
  if (prefix.length || onMessage.length) {
    line(0, '$on[discord.Message;msg]');
    for (const s of prefix) {
      const names = [s.ir.trigger.name, ...(s.ir.trigger.aliases || [])].map((n) => `$get[msg.command] == ${q(String(n).toLowerCase())}`);
      line(1, `$if[${names.join(' || ')}]`); run(2, s, '$get[msg]'); line(1, '$endif');
    }
    if (onMessage.length) {
      line(1, '$-- Scripts for every message see all its words (not only those after a command).');
      if (part) line(1, '$let[whole;$call[legacy.wholeMessage;$get[msg]]]');
      else { line(1, '$insert[$get[msg];args;$split[$get[msg.text]]]'); line(1, '$insert[$get[msg];command;""]'); }
      for (const s of onMessage) run(1, s, part ? '$get[whole]' : '$get[msg]');
    }
    line(0, '$endon');
  }
  for (const [ev, name] of Object.entries(EVENT_OF)) {
    if (ev === 'messageCreate') continue;
    const list = ok.filter((s) => s.ir.trigger.type === 'event' && s.ir.trigger.event === ev);
    if (!list.length) continue;
    line(0, `$on[discord.${name};ev]`);
    for (const s of list) {
      if (ev === 'buttonClick' && s.ir.trigger.filter) { line(1, `$if[$get[ev.id] == ${q(s.ir.trigger.filter)}]`); run(2, s, '$get[ev]'); line(1, '$endif'); } else run(1, s, '$get[ev]');
    }
    line(0, '$endon');
  }

  if (part) {
    const body = out.join('\n');
    const head = ['$use[discord]', ...(body.includes('legacy.') ? ['$use[legacy]'] : []), '', ...notes.map((n) => `$-- Not converted: ${n}`)];
    return { text: `${[...head, ...out].join('\n').trimEnd()}\n`, notes };
  }

  // ---- Log in.
  const st = bot.settings, options = [];
  if (st.prefix) options.push('prefix', q(st.prefix));
  if (st.guildId) options.push('server', q(st.guildId));
  if (Array.isArray(st.intents)) options.push('intents', `$list[${st.intents.map(q).join(';')}]`);
  if (st.status && st.status !== 'online') options.push('status', q(st.status));
  if (st.activity && st.activity.text) options.push('activity', q(st.activity.text), 'activityType', q(st.activity.type || 'Playing'));
  line(0, '$-- The bot token comes from the environment: set DISCORD_TOKEN before najova run.');
  line(0, `$call[discord.start;$env[DISCORD_TOKEN]${options.length ? `;$table[${options.join(';')}]` : ''}]`);

  const head = [
    `$-- ${bot.name}: converted from the Construct app by discord's converter (${new Date().toISOString().slice(0, 10)}).`,
    '$-- Run it with: najova run <this file>. legacy.naja beside it keeps the old rules for values, variables and cooldowns.',
    '$-- date and clock now give local time (the old bots gave UTC).',
    ...notes.map((n) => `$-- Not converted: ${n}`),
    '$use[discord]',
    '$use[legacy]',
    '',
  ];
  return { text: `${[...head, ...out].join('\n')}\n`, notes };
}

const fileStem = (s) => String(s).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'script';

/**
 * A bot as a project in folders, the layout of ide/project: one file per script in slash/, prefix/ and events/ (an old
 * script folder becomes a folder there), index.naja that starts it, legacy.naja in modules/. Reads and writes nothing:
 * { files: [{ path, text }], settings: the project's settings, report: [{ file, what, state: 'ok'|'notes'|'fix', notes }], general }.
 * A script that could not be read goes to to-fix/ as comments, so nothing is lost.
 */
export function convertProject(bot) {
  const folders = new Map((bot.folders || []).map((f) => [f.id, f]));
  const taken = new Set(), files = [], report = [], uses = [];
  const place = (top, stem) => {
    for (let n = 1; ; n++) {
      const file = `${top}/${stem}${n > 1 ? `-${n}` : ''}`;
      if (!taken.has(file)) { taken.add(file); return file; }
    }
  };
  for (const s of bot.scripts) {
    const inside = folders.get(s.folder)?.name ? `/${fileStem(folders.get(s.folder).name)}` : '';
    if (s.error) {
      const file = place('to-fix', fileStem(s.label || s.id));
      const lines = String(s.source ?? '').split(/\r?\n/).map((l) => `$-- ${l}`);
      files.push({ path: `${file}.naja`, text: `${[`$-- This script could not be read: ${s.error}`, '$-- Its old text is below. Write it again in slash/, prefix/ or events/.', ...lines].join('\n')}\n` });
      report.push({ file: `${file}.naja`, what: s.label || s.id, state: 'fix', notes: [`${s.line ? `Line ${s.line}: ` : ''}${s.error}`] });
      continue;
    }
    const tr = s.ir.trigger;
    const top = tr.type === 'slash' ? 'slash' : tr.type === 'prefix' ? 'prefix' : 'events';
    const stem = tr.type === 'event' ? fileStem(EVENT_OF[tr.event] || tr.event) : fileStem(tr.name);
    const file = place(`${top}${inside}`, stem);
    const what = tr.type === 'event' ? `When ${triggerLabel(tr)}` : triggerLabel(tr, bot.settings.prefix || '!');
    // 2b: the script as one block in the ConsCompact names
    const block = shortBlock(bot, { ...s, id: file.split('/').pop() });
    const notes = block.notes;
    const head = [`$-- ${what}: moved from the Construct app`, '$use[discord]', ...(block.legacy ? ['$use[legacy]'] : []), ...notes.map((n) => `$-- Not converted: ${n}`), ''];
    files.push({ path: `${file}.naja`, text: `${head.join('\n')}\n${block.text}` });
    report.push({ file: `${file}.naja`, what, state: notes.length ? 'notes' : 'ok', notes });
    uses.push(file);
  }

  const st = bot.settings, options = [];
  if (Array.isArray(st.intents)) options.push('intents', `$list[${st.intents.map(q).join(';')}]`);
  if (st.status && st.status !== 'online') options.push('status', q(st.status));
  if (st.activity && st.activity.text) options.push('activity', q(st.activity.text), 'activityType', q(st.activity.type || 'Playing'));
  const order = (f) => ['slash', 'prefix', 'events'].indexOf(f.split('/')[0]);
  files.push({ path: 'index.naja', text: `${[
    `$-- ${bot.name}: moved from the Construct app (${new Date().toISOString().slice(0, 10)}). The bot starts here.`,
    '$-- Najova IDE keeps the $use lines: one for each script in slash/, prefix/ and events/.',
    '$use[discord]',
    ...uses.sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((f) => `$use[${f}]`),
    `$start[$env[DISCORD_TOKEN]${options.length ? `;$table[${options.join(';')}]` : ''}]`,
  ].join('\n')}\n` });
  files.push({ path: 'modules/legacy.naja', text: fs.readFileSync(path.join(HERE, 'legacy.naja'), 'utf8') });
  for (const f of ['modules/README.txt', 'packages/README.txt']) files.push({ path: f, text: fs.readFileSync(path.join(HERE, '..', 'ide', 'project', f), 'utf8') });

  const fields = {};
  if (st.prefix) fields.prefix = String(st.prefix);
  if (st.guildId) fields.server = String(st.guildId);
  const tp = bot.testProfile;
  if (tp?.userName) fields.simPerson = String(tp.userName);
  if (tp?.serverName) fields.simServer = String(tp.serverName);
  if (tp?.channelName) fields.simChannel = String(tp.channelName);
  const general = ['Date and clock now give the time on your computer (they gave UTC before).'];
  if (tp) general.push('The test profile keeps its names. Its ids are new ones in the simulation.');
  if (bot.tabGroups?.length) general.push('Tab groups stay in the old bot file.');
  return { files, settings: { extensions: { 'discord': fields } }, report, general };
}

/** Writes convertProject's result into a folder that is empty or new. Never over anything. */
export function writeProject(result, folder) {
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw new Error(`${folder} already has files in it. Pick an empty folder.`);
  for (const f of result.files) {
    const to = path.join(folder, ...f.path.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, f.text);
  }
  // config.NAIL switches discord on; the
  // Bot tab's prefix and server go to the run as DISCORD_PREFIX / DISCORD_SERVER
  fs.writeFileSync(path.join(folder, 'config.NAIL'), 'extensions:\n  discord: on\n');
}

// ---- The command line.
async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await new Promise((r) => rl.question(question, r));
  rl.close();
  return /^y(es)?$/i.test(a.trim());
}
const backupOf = (file) => { let b = `${file}.bak`, n = 2; while (fs.existsSync(b)) b = `${file}.bak${n++}`; return b; };

async function main(argv) {
  const yes = argv.includes('--yes');
  const outAt = argv.indexOf('--out');
  const outDir = outAt >= 0 ? argv[outAt + 1] : null;
  const file = argv.filter((a, i) => !a.startsWith('--') && !(outAt >= 0 && i === outAt + 1))[0];
  if (!file || !fs.existsSync(file)) {
    console.log('Use: node convert.mjs <bot.construct | script.const | script.conca> [--yes] [--out <folder>]');
    return file ? 1 : 0;
  }
  const bot = readBot(file);
  const { text, notes } = convertShort(bot);
  const folder = path.resolve(outDir || path.dirname(file));
  const target = path.join(folder, `${bot.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'bot'}.naja`);
  const legacy = path.join(folder, 'legacy.naja');
  console.log(`${bot.scripts.length} script${bot.scripts.length === 1 ? '' : 's'} in ${path.basename(file)}. This writes:`);
  console.log(`  ${target}\n  ${legacy}`);
  console.log(`and keeps a copy of ${path.basename(file)} as ${path.basename(backupOf(file))}${[target, legacy].some((f) => fs.existsSync(f)) ? ' (files it replaces are kept as .bak too)' : ''}.`);
  if (!yes && !(await ask('Convert? (y/n) '))) { console.log('Nothing was changed.'); return 0; }
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(file, backupOf(file));
  for (const f of [target, legacy]) if (fs.existsSync(f)) fs.renameSync(f, backupOf(f));
  fs.writeFileSync(target, text);
  fs.copyFileSync(path.join(HERE, 'legacy.naja'), legacy);
  console.log(`Done: ${path.basename(target)}.`);
  if (notes.length) { console.log(`Could not convert (${notes.length}, also noted at the top of the bot):`); for (const n of notes) console.log(`  - ${n}`); } else console.log('Everything converted.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
}
