// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app so the
// converter reads old .const/.conca bots exactly as the app did.
// Construct: the starter functions. One table serves both languages: `cc1` is the ConsCompact name ($name[a;b]),
// `conp` the Construct form (a property such as user.name, or a call such as upper(text)). Several cc1 names follow
// Bot Designer for Discord and aoi.js (Apache-2.0) so people moving over feel at home; the behaviour is our own.
//   kind: 'value' (gives a value) or 'action' (a statement that does something)
//   args: argument names; a trailing '?' marks an optional one, '...' a list.  target: the last optional argument is a user
//   (Construct writes it as user(<id>).name).  conp.stmt: a Construct statement of its own (split ... by ... as, remove).  idFirst: the first argument is a split id (written bare in Construct).  lazy: arguments arrive unevaluated (rt.eval them).
// No Electron or Node APIs here: the editor (in the window) and the runtime (in Node) both load this file.

export const toStr = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e9) / 1e9) : 'NaN';
  return String(v);
};
export const isNum = (v) => typeof v === 'number' || (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v));
export const toNum = (v, what = 'a number') => {
  if (typeof v === 'number') return v;
  if (v === '' || v === null || v === undefined) return 0; // a variable that was never set counts as 0 in sums
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isNum(v)) return Number(v);
  throw new RunError(`"${String(v).slice(0, 40)}" is not ${what}.`);
};
export const truthy = (v) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : !(v === '' || v === null || v === undefined || v === 'false' || v === '0'));
export class RunError extends Error { constructor(m) { super(m); this.name = 'RunError'; } }

const idOf = (v) => { const m = String(v ?? '').match(/\d{2,}/); return m ? m[0] : String(v ?? ''); };
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const who = async (rt, a) => (a === undefined || a === '' ? rt.ctx.author : rt.user(idOf(a)));
const titleCase = (t) => toStr(t).toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

const SPLIT_ID = /^[A-Za-z_][A-Za-z0-9_]*$/, MAX_PARTS = 2000;
const splitId = (id) => { const n = toStr(id).trim(); if (!SPLIT_ID.test(n)) throw new RunError(`"${n.slice(0, 30)}" is not a split id: use letters, digits and _, starting with a letter.`); return n; };
const splitOf = (t, sep) => { const text = toStr(t), s = toStr(sep), parts = s === '' ? [...text] : text.split(s); if (parts.length > MAX_PARTS) throw new RunError(`A split can have at most ${MAX_PARTS} parts (this one has ${parts.length}).`); return parts; };
const splitGet = (rt, id) => { const n = splitId(id), p = rt.splits?.[n]; if (!p) throw new RunError(`There is no split called "${n}". Make it first with split (or $split).`); return p; };

const F = [
  // ---- the person, the server, the channel and the message
  { name: 'username', cc1: 'username', conp: { prop: 'user.name' }, args: ['user?'], target: true, group: 'People', doc: 'The user name.', run: async (rt, [u]) => (await who(rt, u))?.username ?? '' },
  { name: 'authorId', cc1: 'authorID', conp: { prop: 'user.id' }, args: [], group: 'People', doc: 'The id of the person who used the command (or joined, clicked, reacted).', run: (rt) => rt.ctx.author?.id ?? '' },
  { name: 'userMention', cc1: 'userMention', conp: { prop: 'user.mention' }, args: ['user?'], target: true, group: 'People', doc: 'A mention (@name) of the person.', run: async (rt, [u]) => { const p = await who(rt, u); return p ? `<@${p.id}>` : ''; } },
  { name: 'displayName', cc1: 'displayName', conp: { prop: 'user.nick' }, args: ['user?'], target: true, group: 'People', doc: 'The name shown on this server (nickname, else display name).', run: async (rt, [u]) => (await who(rt, u))?.displayName ?? '' },
  { name: 'userAvatar', cc1: 'userAvatar', conp: { prop: 'user.avatar' }, args: ['user?'], target: true, group: 'People', doc: 'The link to the profile picture.', run: async (rt, [u]) => (await who(rt, u))?.avatar ?? '' },
  { name: 'isBot', cc1: 'isBot', conp: { prop: 'user.isBot' }, args: ['user?'], target: true, group: 'People', doc: 'true when the person is a bot.', run: async (rt, [u]) => !!(await who(rt, u))?.bot },
  { name: 'creationDate', cc1: 'creationDate', conp: { prop: 'user.created' }, args: ['user?'], target: true, group: 'People', doc: 'The day the account was made (YYYY-MM-DD).', run: async (rt, [u]) => day((await who(rt, u))?.createdAt) },
  { name: 'memberJoined', cc1: 'memberJoined', conp: { prop: 'user.joined' }, args: ['user?'], target: true, group: 'People', doc: 'The day the person joined this server (YYYY-MM-DD).', run: async (rt, [u]) => day((await who(rt, u))?.joinedAt) },
  { name: 'hasRole', cc1: 'hasRole', conp: { call: 'hasRole' }, args: ['role', 'user?'], target: true, group: 'People', doc: 'true when the person has the role (by name).', run: async (rt, [r, u]) => !!(await who(rt, u))?.roles?.some((x) => x.toLowerCase() === toStr(r).toLowerCase()) },
  { name: 'mentioned', cc1: 'mentioned', conp: { call: 'mentioned' }, args: ['n?'], group: 'People', doc: 'The id of the nth person mentioned in the message (1 = first).', run: (rt, [n]) => rt.ctx.mentions?.[toNum(n ?? 1) - 1] ?? '' },
  { name: 'serverName', cc1: 'serverName', conp: { prop: 'server.name' }, args: [], group: 'Server', doc: 'The server name.', run: (rt) => rt.ctx.guild?.name ?? '' },
  { name: 'serverId', cc1: 'guildID', conp: { prop: 'server.id' }, args: [], group: 'Server', doc: 'The server id.', run: (rt) => rt.ctx.guild?.id ?? '' },
  { name: 'memberCount', cc1: 'membersCount', conp: { prop: 'server.members' }, args: [], group: 'Server', doc: 'How many members the server has.', run: (rt) => rt.ctx.guild?.memberCount ?? 0 },
  { name: 'serverIcon', cc1: 'serverIcon', conp: { prop: 'server.icon' }, args: [], group: 'Server', doc: 'The link to the server icon.', run: (rt) => rt.ctx.guild?.icon ?? '' },
  { name: 'channelName', cc1: 'channelName', conp: { prop: 'channel.name' }, args: [], group: 'Server', doc: 'The channel name.', run: (rt) => rt.ctx.channel?.name ?? '' },
  { name: 'channelId', cc1: 'channelID', conp: { prop: 'channel.id' }, args: [], group: 'Server', doc: 'The channel id.', run: (rt) => rt.ctx.channel?.id ?? '' },
  { name: 'messageContent', cc1: 'messageContent', conp: { prop: 'message.text' }, args: [], group: 'Message', doc: 'The whole message text.', run: (rt) => rt.ctx.message?.content ?? '' },
  { name: 'args', cc1: 'message', conp: { prop: 'message.args', call: 'arg' }, args: ['n?'], group: 'Message', doc: 'What was typed after a prefix command; with n, the nth word of it.', run: (rt, [n]) => (n === undefined ? (rt.ctx.args || []).join(' ') : rt.ctx.args?.[toNum(n) - 1] ?? '') },
  { name: 'argCount', cc1: 'argCount', conp: { prop: 'message.argCount' }, args: [], group: 'Message', doc: 'How many words were typed after a prefix command.', run: (rt) => (rt.ctx.args || []).length },
  { name: 'messageId', cc1: 'messageID', conp: { prop: 'message.id' }, args: [], group: 'Message', doc: 'The message id.', run: (rt) => rt.ctx.message?.id ?? '' },
  { name: 'option', cc1: 'option', conp: { prop: 'option.*', call: 'option' }, args: ['name'], group: 'Message', doc: 'The value given for a slash command option (a user option gives the user id).', run: (rt, [n]) => { const o = rt.ctx.options?.[toStr(n)]; return o === undefined || o === null ? '' : o; } },
  { name: 'commandName', cc1: 'commandName', conp: { prop: 'command.name' }, args: [], group: 'Message', doc: 'The name of the command that ran.', run: (rt) => rt.ctx.commandName ?? '' },
  { name: 'buttonId', cc1: 'customID', conp: { prop: 'button.id' }, args: [], group: 'Message', doc: 'The id of the button that was clicked.', run: (rt) => rt.ctx.buttonId ?? '' },
  { name: 'emoji', cc1: 'emoji', conp: { prop: 'reaction.emoji' }, args: [], group: 'Message', doc: 'The emoji of the reaction that was added.', run: (rt) => rt.ctx.emoji ?? '' },
  { name: 'ping', cc1: 'ping', conp: { prop: 'bot.ping' }, args: [], group: 'Bot', doc: "The bot's ping to Discord in ms.", run: (rt) => rt.ctx.bot?.ping ?? 0 },
  { name: 'botName', cc1: 'botName', conp: { prop: 'bot.name' }, args: [], group: 'Bot', doc: "The bot's user name.", run: (rt) => rt.ctx.bot?.name ?? '' },
  { name: 'botId', cc1: 'botID', conp: { prop: 'bot.id' }, args: [], group: 'Bot', doc: "The bot's id.", run: (rt) => rt.ctx.bot?.id ?? '' },
  { name: 'cooldownLeft', cc1: 'cooldownLeft', conp: { prop: 'cooldown.left' }, args: [], group: 'Bot', doc: 'Seconds left on the cooldown (in a cooldown message).', run: (rt) => rt.cooldownLeft ?? 0 },
  // ---- text
  { name: 'upper', cc1: 'toUppercase', conp: { call: 'upper' }, args: ['text'], group: 'Text', doc: 'The text in capitals.', run: (rt, [t]) => toStr(t).toUpperCase() },
  { name: 'lower', cc1: 'toLowercase', conp: { call: 'lower' }, args: ['text'], group: 'Text', doc: 'The text in small letters.', run: (rt, [t]) => toStr(t).toLowerCase() },
  { name: 'titleCase', cc1: 'toTitleCase', conp: { call: 'titleCase' }, args: ['text'], group: 'Text', doc: 'Each word with a capital first letter.', run: (rt, [t]) => titleCase(t) },
  { name: 'length', cc1: 'charCount', conp: { call: 'length' }, args: ['text'], group: 'Text', doc: 'How many characters the text has.', run: (rt, [t]) => [...toStr(t)].length },
  { name: 'replace', cc1: 'replaceText', conp: { call: 'replace' }, args: ['text', 'find', 'with'], group: 'Text', doc: 'The text with every "find" replaced.', run: (rt, [t, a, b]) => toStr(t).split(toStr(a)).join(toStr(b)) },
  { name: 'trim', cc1: 'trimSpace', conp: { call: 'trim' }, args: ['text'], group: 'Text', doc: 'The text without spaces at the ends.', run: (rt, [t]) => toStr(t).trim() },
  { name: 'contains', cc1: 'checkContains', conp: { call: 'contains' }, args: ['text', 'part'], group: 'Text', doc: 'true when the text contains the part (any case).', run: (rt, [t, p]) => toStr(t).toLowerCase().includes(toStr(p).toLowerCase()) },
  { name: 'startsWith', cc1: 'startsWith', conp: { call: 'startsWith' }, args: ['text', 'part'], group: 'Text', doc: 'true when the text starts with the part (any case).', run: (rt, [t, p]) => toStr(t).toLowerCase().startsWith(toStr(p).toLowerCase()) },
  { name: 'crop', cc1: 'cropText', conp: { call: 'crop' }, args: ['text', 'n'], group: 'Text', doc: 'The first n characters of the text.', run: (rt, [t, n]) => [...toStr(t)].slice(0, toNum(n)).join('') },
  { name: 'repeat', cc1: 'repeatText', conp: { call: 'repeat' }, args: ['text', 'n'], group: 'Text', doc: 'The text n times (at most 2000 characters).', run: (rt, [t, n]) => toStr(t).repeat(Math.max(0, Math.min(toNum(n), 500))).slice(0, 2000) },
  { name: 'word', cc1: 'word', conp: { call: 'word' }, args: ['text', 'n'], group: 'Text', doc: 'The nth word of the text (1 = first).', run: (rt, [t, n]) => toStr(t).trim().split(/\s+/)[toNum(n) - 1] ?? '' },
  { name: 'wordCount', cc1: 'wordCount', conp: { call: 'wordCount' }, args: ['text'], group: 'Text', doc: 'How many words the text has.', run: (rt, [t]) => (toStr(t).trim() ? toStr(t).trim().split(/\s+/).length : 0) },
  { name: 'isNumber', cc1: 'isNumber', conp: { call: 'isNumber' }, args: ['text'], group: 'Text', doc: 'true when the text is a number.', run: (rt, [t]) => isNum(t) },
  { name: 'pick', cc1: 'randomText', conp: { call: 'pick' }, args: ['...texts'], group: 'Text', doc: 'One of the texts, picked at random.', run: (rt, list) => (list.length ? list[Math.floor(rt.random() * list.length)] : '') },
  { name: 'format', cc1: 'numberSeparator', conp: { call: 'format' }, args: ['number'], group: 'Text', doc: 'The number with thousands separators (1,234,567).', run: (rt, [n]) => { const [i, d] = toStr(toNum(n)).split('.'); return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? `.${d}` : ''); } },
  // ---- numbers
  { name: 'random', cc1: 'random', conp: { call: 'random' }, args: ['min', 'max'], group: 'Numbers', doc: 'A whole number from min to max, both included.', run: (rt, [a, b]) => { const lo = Math.ceil(Math.min(toNum(a), toNum(b))), hi = Math.floor(Math.max(toNum(a), toNum(b))); return lo + Math.floor(rt.random() * (hi - lo + 1)); } },
  { name: 'round', cc1: 'round', conp: { call: 'round' }, args: ['number', 'digits?'], group: 'Numbers', doc: 'The number rounded (to a number of decimal places).', run: (rt, [n, d]) => { const f = 10 ** toNum(d ?? 0); return Math.round(toNum(n) * f) / f; } },
  { name: 'floor', cc1: 'floor', conp: { call: 'floor' }, args: ['number'], group: 'Numbers', doc: 'The number rounded down.', run: (rt, [n]) => Math.floor(toNum(n)) },
  { name: 'ceil', cc1: 'ceil', conp: { call: 'ceil' }, args: ['number'], group: 'Numbers', doc: 'The number rounded up.', run: (rt, [n]) => Math.ceil(toNum(n)) },
  { name: 'abs', cc1: 'abs', conp: { call: 'abs' }, args: ['number'], group: 'Numbers', doc: 'The number without its minus sign.', run: (rt, [n]) => Math.abs(toNum(n)) },
  { name: 'min', cc1: 'min', conp: { call: 'min' }, args: ['...numbers'], group: 'Numbers', doc: 'The smallest of the numbers.', run: (rt, l) => Math.min(...l.map((x) => toNum(x))) },
  { name: 'max', cc1: 'max', conp: { call: 'max' }, args: ['...numbers'], group: 'Numbers', doc: 'The largest of the numbers.', run: (rt, l) => Math.max(...l.map((x) => toNum(x))) },
  // ---- time
  { name: 'now', cc1: 'getTimestamp', conp: { prop: 'time.now' }, args: [], group: 'Time', doc: 'The time now in seconds since 1970 (Unix time).', run: (rt) => Math.floor(rt.now() / 1000) },
  { name: 'date', cc1: 'date', conp: { prop: 'time.date' }, args: [], group: 'Time', doc: "Today's date (YYYY-MM-DD, UTC).", run: (rt) => new Date(rt.now()).toISOString().slice(0, 10) },
  { name: 'clock', cc1: 'time', conp: { prop: 'time.clock' }, args: [], group: 'Time', doc: 'The time of day (HH:MM, UTC).', run: (rt) => new Date(rt.now()).toISOString().slice(11, 16) },
  // ---- splits (a text cut into parts; kept for this run only, in rt.splits)
  { name: 'split', cc1: 'split', conp: { stmt: 'split' }, args: ['text', 'separator', 'id'], kind: 'action', group: 'Splits', doc: 'Cut the text into parts at every separator and keep them under the id (this run only). An empty separator cuts into single characters.', run: (rt, [t, sep, id]) => { const parts = splitOf(t, sep); (rt.splits ||= {})[splitId(id)] = parts; } },
  { name: 'grabSplit', cc1: 'grabSplit', conp: { call: 'grabSplit' }, args: ['id', 'index'], idFirst: true, group: 'Splits', doc: 'Part number index (the first is 0) of a split. -1 gives all the parts joined with nothing between. Out of range gives empty text.', run: (rt, [id, i]) => { const p = splitGet(rt, id), n = toNum(i, 'a part number'); return n === -1 ? p.join('') : Number.isInteger(n) ? p[n] ?? '' : ''; } },
  { name: 'splitPurge', cc1: 'splitPurge', conp: { stmt: 'remove' }, args: ['id', 'index', '...more'], kind: 'action', group: 'Splits', doc: 'Remove parts from a split. Later parts move down. With several indexes, all of them count the positions before anything was removed.', run: (rt, [id, ...ix]) => { const p = splitGet(rt, id), gone = new Set(ix.map((x) => toNum(x, 'a part number'))); rt.splits[splitId(id)] = p.filter((_, n) => !gone.has(n)); } },
  // ---- actions (statements)
  { name: 'react', cc1: 'addReaction', conp: { call: 'react' }, args: ['emoji'], kind: 'action', group: 'Actions', doc: 'Add a reaction to the message that started this.', run: (rt, [e]) => rt.io.react(toStr(e)) },
  { name: 'addRole', cc1: 'giveRole', conp: { call: 'addRole' }, args: ['role', 'user?'], kind: 'action', group: 'Actions', doc: 'Give the person a role (by name).', run: (rt, [r, u]) => rt.io.addRole(u === undefined ? rt.ctx.author?.id : idOf(u), toStr(r)) },
  { name: 'removeRole', cc1: 'takeRole', conp: { call: 'removeRole' }, args: ['role', 'user?'], kind: 'action', group: 'Actions', doc: 'Take a role (by name) from the person.', run: (rt, [r, u]) => rt.io.removeRole(u === undefined ? rt.ctx.author?.id : idOf(u), toStr(r)) },
  { name: 'deleteMessage', cc1: 'deleteCommand', conp: { call: 'deleteMessage' }, args: [], kind: 'action', group: 'Actions', doc: 'Delete the message that started this.', run: (rt) => rt.io.deleteMessage() },
  { name: 'setNick', cc1: 'changeNickname', conp: { call: 'setNick' }, args: ['name', 'user?'], kind: 'action', group: 'Actions', doc: "Change the person's nickname on this server.", run: (rt, [n, u]) => rt.io.setNick(u === undefined ? rt.ctx.author?.id : idOf(u), toStr(n)) },
  { name: 'wait', cc1: 'wait', conp: { call: 'wait' }, args: ['seconds'], kind: 'action', group: 'Actions', doc: 'Wait a number of seconds (at most 300).', run: (rt, [s]) => new Promise((r) => setTimeout(r, Math.max(0, Math.min(toNum(s), 300)) * 1000)) },
  { name: 'log', cc1: 'log', conp: { call: 'log' }, args: ['text'], kind: 'action', group: 'Actions', doc: "Write a line to the bot's log.", run: (rt, [t]) => rt.io.log(toStr(t)) },
  { name: 'cooldown', cc1: 'cooldown', conp: { call: 'cooldown' }, args: ['seconds', 'message?'], kind: 'action', lazy: true, group: 'Actions', doc: 'Let each person use this only once per number of seconds; else say the message and stop.', run: (rt, [s, m]) => rt.cooldown(s, m) },
];

export const FUNCTIONS = Object.fromEntries(F.map((f) => [f.name, { kind: 'value', ...f, min: f.args.filter((a) => !a.endsWith('?') && !a.startsWith('...')).length, max: f.args.some((a) => a.startsWith('...')) ? Infinity : f.args.length }]));
export const BY_CC1 = Object.fromEntries(F.map((f) => [f.cc1.toLowerCase(), FUNCTIONS[f.name]]));
export const BY_PROP = Object.fromEntries(F.filter((f) => f.conp.prop && f.conp.prop !== 'option.*').map((f) => [f.conp.prop, FUNCTIONS[f.name]]));
export const BY_CALL = Object.fromEntries(F.filter((f) => f.conp.call).map((f) => [f.conp.call.toLowerCase(), FUNCTIONS[f.name]]));
/** Words after user. that are built in, so they can't be names of user variables. */
export const USER_PROPS = Object.keys(BY_PROP).filter((p) => p.startsWith('user.')).map((p) => p.slice(5));
export const SERVER_PROPS = Object.keys(BY_PROP).filter((p) => p.startsWith('server.')).map((p) => p.slice(7));
