// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// discord's helper: a Discord bot on discord.js (Apache-2.0) that Najova drives over
// stdin/stdout, one JSON object a line. Events
// (Ready, Message, Slash, Button, Join, Leave, Reaction) go to the script; the script's calls (start, slash,
// reply, send, dm, react, roles, variables ...) come back here. Messages, interactions and members the script
// may answer are kept by a `ref` for 15 minutes.
//
// Checks: CONSTRUCT_DISCORD_MOCK=<path to the Construct app's check/mock-gateway.mjs> runs on the mock gateway
// (no network), CONSTRUCT_DISCORD_PLAY=<play.json> plays people after the bot is ready and prints what the bot
// sent. Never real Discord in checks.
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createStore, SCOPES } from './runtime/store.mjs';
import { intentsOf, presenceOf } from './runtime/intents.mjs';

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const log = (text) => send({ type: 'log', text: String(text) });
const event = (name, data) => send({ type: 'event', name, data });

const OPTION_TYPE = { text: 3, whole: 4, yesno: 5, user: 6, channel: 7, role: 8, number: 10 };
const BUTTON_STYLE = { blue: 1, grey: 2, gray: 2, green: 3, red: 4, link: 5 };
const EPHEMERAL = 64;
const KEEP_MS = 15 * 60 * 1000;
const KEEP_MAX = 5000;

let djs = null, gw = null, client = null, store = null;
const parts = {}; // packages' Node parts, by package name
// DISCORD_PREFIX / DISCORD_SERVER: the Bot tab's boxes in Najova IDE; discord.start's options win over them
let settings = { prefix: process.env.DISCORD_PREFIX || '!', guild: /^\d{15,22}$/.test(process.env.DISCORD_SERVER || '') ? process.env.DISCORD_SERVER : '', intents: null, status: 'online', activity: { type: 'Playing', text: '' }, shards: process.env.DISCORD_SHARDS || '' };
// Sharding : Discord needs a bot in 2,500 servers or more to split its
// connection into shards. discord.js runs them all in this one process. auto (or empty) asks Discord how many; a number
// fixes the count. The Sharding page on Home in Najova IDE sets DISCORD_SHARDS; discord.start's shards option wins.
export function shardPlan(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t || t === 'auto') return 'auto';
  const n = Number(t);
  if (Number.isInteger(n) && n >= 1 && n <= 64) return n;
  throw new Error(`Shards is auto or a whole number from 1 to 64, not "${v}".`);
}
const shardOptions = (plan) => (plan === 'auto' ? { shards: 'auto' } : { shards: [...Array(plan).keys()], shardCount: plan });
const SHARD_STATE = ['ready', 'connecting', 'reconnecting', 'idle', 'nearly', 'disconnected', 'waiting for servers', 'identifying', 'resuming'];
const commands = new Map(); // slash commands, by name
const refs = new Map(); // ref -> { at, message, interaction, member, guild, channel, user, answered }
let nextRef = 1;

function keep(where) {
  const ref = `r${nextRef++}`;
  refs.set(ref, { at: Date.now(), ...where });
  if (refs.size > KEEP_MAX) refs.delete(refs.keys().next().value);
  return ref;
}
// A ref, or the event table that holds one ($get[cmd] as well as $get[cmd.ref]).
const refKey = (x) => String((x && typeof x === 'object' ? x.ref : x) ?? '');
function refOf(ref, what = 'This') {
  const r = refs.get(refKey(ref));
  if (!r || Date.now() - r.at > KEEP_MS) throw new Error(`${what} needs a message, command or click the bot got in the last 15 minutes (its ref).`);
  return r;
}
setInterval(() => { const old = Date.now() - KEEP_MS; for (const [k, v] of refs) if (v.at < old) refs.delete(k); }, 60000).unref();

const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const person = (user, member) => (user ? {
  id: user.id, name: user.username, nick: member?.displayName ?? user.globalName ?? user.username,
  mention: `<@${user.id}>`, created: day(user.createdTimestamp), joined: day(member?.joinedTimestamp), avatar: typeof user.displayAvatarURL === 'function' ? user.displayAvatarURL() : '', bot: !!user.bot,
  roles: member?.roles?.cache ? [...member.roles.cache.values()].map((r) => r.name).filter((n) => n !== '@everyone') : [],
} : null);
const serverOf = (g) => (g ? { id: g.id, name: g.name, members: g.memberCount ?? 0, icon: typeof g.iconURL === 'function' ? g.iconURL() || '' : '', shard: g.shardId ?? 0 } : null);
const channelOf = (c) => (c ? { id: c.id, name: c.name ?? 'direct message' } : null);

// Colour names for embeds (test run 72: "purple" was sent as NaN). Also #rrggbb, rrggbb or a number.
const COLOURS = { red: 0xed4245, green: 0x57f287, blue: 0x3498db, blurple: 0x5865f2, purple: 0x9b59b6, pink: 0xeb459e, yellow: 0xfee75c, orange: 0xe67e22, gold: 0xf1c40f, grey: 0x95a5a6, gray: 0x95a5a6, black: 0x23272a, white: 0xffffff, teal: 0x1abc9c };
const colourOf = (c) => { if (typeof c === 'number') return c; const t = String(c).trim().toLowerCase(); if (t in COLOURS) return COLOURS[t]; const h = t.replace(/^#/, ''); return /^[0-9a-f]{6}$/.test(h) ? parseInt(h, 16) : undefined; };

/** Discord's refusals in plain words (test run 72: "Invalid Form Body" reached people as it was). */
const FIELD = { content: 'the text', 'embeds.title': "the embed's title", 'embeds.description': "the embed's description", 'embeds.fields.name': 'an embed field name', 'embeds.fields.value': 'an embed field value', 'embeds.footer.text': "the embed's footer", 'embeds.color': "the embed's colour", 'components.components.label': 'a button label', 'components.components.url': 'a link button address', 'components.components.custom_id': 'a button id' };
export function plainError(e) {
  const m = String(e?.message || e);
  if (/Missing Permissions/i.test(m)) return 'The bot does not have the permission for that in this server or channel (check its role).';
  if (/Missing Access/i.test(m)) return 'The bot cannot see that channel (check its role and the channel permissions).';
  if (/Unknown interaction/i.test(m)) return 'Discord no longer takes an answer to that command (answer within 3 seconds, or answer once).';
  if (/Cannot send messages to this user/i.test(m)) return 'That person does not take direct messages from this bot.';
  if (/Unknown Channel/i.test(m)) return 'There is no channel with that id (or the bot cannot see it).';
  if (/Invalid Form Body/i.test(m)) {
    const what = { BASE_TYPE_REQUIRED: 'is missing', BASE_TYPE_MAX_LENGTH: 'is too long', BASE_TYPE_MIN_LENGTH: 'is too short', NUMBER_TYPE_COERCE: 'needs a number', COLOR_TYPE_INVALID: 'is not a colour' };
    const parts = m.split('\n').slice(1).map((l) => { const x = /^([\w.\[\]]+)\[(\w+)\]/.exec(l.trim()); const name = x[1].replace(/\[\d+\]/g, ''); return x ? `${FIELD[name] || name} ${what[x[2]] || l.split(':').slice(1).join(':').trim().toLowerCase()}` : l.trim(); }).filter(Boolean);
    return `Discord did not accept the message: ${parts.join('; ') || 'something in it is not allowed'}.`;
  }
  return m;
}

/** A message from the script (text, or a table with content, embed, buttons, private) -> what discord.js sends. */
function payload(m, { interaction = false } = {}) {
  const p = typeof m === 'object' && m !== null && !Array.isArray(m) ? m : { content: m === null || m === undefined ? '' : String(m) };
  const out = { allowedMentions: { parse: ['users'] } };
  if (p.content !== undefined && p.content !== '') out.content = String(p.content).slice(0, 2000);
  if (p.embed) {
    // $call[discord.embed;...] makes a whole message ($table[embed;...]): take its embed when it is put in a message's embed
    const e = p.embed.embed && typeof p.embed.embed === 'object' ? p.embed.embed : p.embed, em = {};
    if (e.title) em.title = String(e.title).slice(0, 256);
    if (e.description) em.description = String(e.description).slice(0, 4096);
    const colour = e.color ?? e.colour; if (colour !== undefined && colour !== null && colour !== '') { em.color = colourOf(colour); if (em.color === undefined) throw new Error(`${colour} is not a colour: use a name like purple, or #9b59b6.`); }
    if (Array.isArray(e.fields) && e.fields.length) em.fields = e.fields.slice(0, 25).map((f) => ({ name: String(f.name ?? '').slice(0, 256) || '​', value: String(f.value ?? '').slice(0, 1024) || '​', inline: !!f.inline }));
    if (e.footer) em.footer = { text: String(e.footer).slice(0, 2048) };
    if (e.author) em.author = { name: String(e.author).slice(0, 256) };
    if (e.thumbnail) em.thumbnail = { url: String(e.thumbnail) };
    if (e.image) em.image = { url: String(e.image) };
    if (!em.title && !em.description && !em.fields && !em.image && !em.thumbnail && !em.author) throw new Error('An embed needs a title or a description.');
    out.embeds = [em];
  }
  if (Array.isArray(p.buttons) && p.buttons.length) {
    out.components = [{ type: 1, components: p.buttons.slice(0, 5).map((b) => (b.url ? { type: 2, style: 5, label: String(b.label ?? 'Open').slice(0, 80), url: String(b.url) } : { type: 2, style: BUTTON_STYLE[b.style] || 1, label: String(b.label ?? b.id).slice(0, 80), custom_id: String(b.id ?? b.label) })) }];
  }
  // files: a list of files in the bot's folder (pictures from the canvas package, say); an embed can show one as attachment://NAME
  const files = (Array.isArray(p.files) ? p.files : p.file ? [p.file] : []).slice(0, 10).map((f) => {
    const full = path.resolve(String(f));
    const inside = path.relative(process.cwd(), full);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`A file sent with a message must be in the bot's folder: ${f} is not.`);
    if (!fs.existsSync(full)) throw new Error(`There is no file ${f} to send.`);
    return { attachment: full, name: path.basename(full) };
  });
  if (files.length) out.files = files;
  if (!out.content && !out.embeds && !out.components && !out.files) throw new Error('A message needs some text, an embed, buttons or a file.');
  if (p.private && interaction) out.flags = EPHEMERAL;
  return out;
}

/** "amount:whole?" -> a slash option. */
function optionOf(spec) {
  const m = String(spec).match(/^([a-z0-9_-]{1,32}):(text|whole|yesno|user|channel|role|number)(\?)?(?::(.*))?$/);
  if (!m) throw new Error(`"${spec}" is not a slash option: write name:type, like member:user or amount:whole? (types text, whole, yesno, user, channel, role, number; ? when it may be left out).`);
  return { name: m[1], type: OPTION_TYPE[m[2]], required: !m[3], description: (m[4] || m[1]).slice(0, 100) };
}
const definitions = () => [...commands.values()].map((c) => ({ name: c.name, description: c.description, options: [...c.options].sort((a, b) => b.required - a.required) }));
async function register() {
  if (!client?.application) return;
  const defs = definitions();
  try {
    if (settings.guild) await client.application.commands.set(defs, settings.guild); else await client.application.commands.set(defs);
    if (defs.length) log(`${defs.length} slash command${defs.length === 1 ? '' : 's'} registered ${settings.guild ? `to server ${settings.guild} (ready at once)` : 'for every server (Discord can take up to an hour to show them)'}.`);
  } catch (e) { log(`The slash commands could not be registered: ${e.message}`); }
}

// One registration however many files name commands: every slash, and the start, ask for it; it goes out once they are done.
let registerTimer = null, registering = Promise.resolve();
function registerSoon() {
  clearTimeout(registerTimer);
  registering = new Promise((done) => { registerTimer = setTimeout(() => { registerTimer = null; register().finally(done); }, 150); });
}

async function memberOf(guild, id) {
  if (!guild) throw new Error('Roles and nicknames only work on a server, not in direct messages.');
  try { return await guild.members.fetch(String(id)); } catch { throw new Error(`There is no member with the id ${id} on this server.`); }
}
function roleOf(guild, name) {
  const r = guild.roles.cache.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (!r) throw new Error(`This server has no role called "${name}".`);
  return r;
}
const idOf = (v) => { const m = String(v ?? '').match(/\d{2,}/); return m ? m[0] : String(v ?? ''); };
// A where: a ref or an event table; a table may also name another person (user) or server (server) by id.
const keysOf = (where) => {
  const r = refOf(where, 'A variable of a person or server');
  const o = where && typeof where === 'object' ? where : {};
  return { guild: typeof o.server === 'string' && o.server ? idOf(o.server) : r.guild?.id ?? 'dm', user: typeof o.user === 'string' && o.user ? idOf(o.user) : r.user?.id ?? 'unknown' };
};

// ---- what the script can call
const calls = {
  async start(token, options = {}) {
    if (client) throw new Error('The bot is already started.');
    if (!token) throw new Error('discord.start needs the bot token: $call[discord.start;$env[DISCORD_TOKEN]] (never write the token in a script).');
    if (options && typeof options === 'object') {
      if (options.prefix !== undefined) settings.prefix = String(options.prefix);
      if (options.server !== undefined) settings.guild = idOf(options.server);
      if (Array.isArray(options.intents)) settings.intents = options.intents.map(String);
      if (options.status) settings.status = String(options.status);
      if (options.activity) settings.activity = { type: String(options.activityType || 'Playing'), text: String(options.activity) };
      if (options.shards !== undefined && options.shards !== null && options.shards !== '') settings.shards = String(options.shards);
    }
    const plan = shardPlan(settings.shards);
    const { Client, GatewayIntentBits: G, Partials: P, Events: E } = djs;
    const presence = presenceOf(settings);
    client = new Client({ intents: intentsOf(settings).map((n) => G[n]), partials: [P.Message, P.Channel, P.Reaction, P.GuildMember, P.User], ...shardOptions(plan), ...(presence ? { presence } : {}) });
    const safe = (f) => (...a) => Promise.resolve().then(() => f(...a)).catch((e) => log(`Something went wrong: ${plainError(e)}`));
    client.on(E.MessageCreate, safe(onMessage));
    client.on(E.InteractionCreate, safe(onInteraction));
    client.on(E.GuildMemberAdd, safe((m) => event('Join', { user: person(m.user, m), server: serverOf(m.guild), ref: keep({ member: m, guild: m.guild, user: m.user }) })));
    client.on(E.GuildMemberRemove, safe((m) => event('Leave', { user: person(m.user, null), server: serverOf(m.guild), ref: keep({ guild: m.guild, user: m.user }) })));
    client.on(E.MessageReactionAdd, safe(onReaction));
    client.on('error', (e) => log(e.message));
    // each shard's state in the Log (one connection: only when it drops)
    const many = () => (client?.ws?.shards?.size ?? 1) > 1;
    if (E.ShardReady) client.on(E.ShardReady, (id) => { if (many()) log(`Shard ${id} ready.`); });
    if (E.ShardDisconnect) client.on(E.ShardDisconnect, (_ev, id) => log(many() ? `Shard ${id} lost its connection.` : 'The connection to Discord dropped.'));
    if (E.ShardReconnecting) client.on(E.ShardReconnecting, (id) => log(many() ? `Shard ${id} is reconnecting.` : 'Reconnecting to Discord.'));
    if (E.ShardError) client.on(E.ShardError, (e, id) => log(`Shard ${id}: ${e.message}`));
    const ready = new Promise((res) => client.once(E.ClientReady || 'ready', res));
    try { await client.login(String(token)); } catch (e) { const c = client; client = null; try { await c.destroy(); } catch { /* not connected */ } throw new Error(`Discord did not accept the bot: ${e.message}`); }
    await ready;
    registerSoon();
    send({ type: 'keepOpen', value: true });
    const bot = { id: client.user.id, name: client.user.username };
    const count = client.ws?.shards?.size ?? 1;
    log(`Online as ${bot.name}${count > 1 ? ` on ${count} shards` : ''}.`);
    event('Ready', bot);
    if (gw) setTimeout(play, 20);
    return bot;
  },
  async stop() {
    const c = client; client = null;
    if (c) { try { await c.destroy(); } catch { /* already gone */ } }
    store?.flush?.();
    send({ type: 'keepOpen', value: false });
    return null;
  },
  async slash(name, description, ...options) {
    const n = String(name).toLowerCase();
    if (!/^[a-z0-9_-]{1,32}$/.test(n)) throw new Error(`"${name}" is not a slash command name: small letters, digits, - and _, up to 32.`);
    commands.set(n, { name: n, description: String(description || 'A Construct command').slice(0, 100), options: options.flat().filter((o) => o !== null && o !== '').map(optionOf) });
    if (client) registerSoon();
    return null;
  },
  async reply(ref, message) {
    const r = refOf(ref, 'discord.reply');
    if (r.interaction) {
      const pl = payload(message, { interaction: true });
      if (!r.answered && !r.interaction.replied && !r.interaction.deferred) { r.answered = true; await r.interaction.reply(pl); } else await r.interaction.followUp(pl);
      return null;
    }
    if (r.message) { await r.message.reply(payload(message)); return null; }
    return calls.send(ref, message);
  },
  async send(to, message) {
    const r = refs.get(refKey(to));
    let channel = r ? (r.channel || r.interaction?.channel || r.message?.channel || r.guild?.systemChannel) : null;
    if (!r) {
      const id = idOf(to);
      channel = client.channels?.cache?.get?.(id) || (client.channels?.fetch ? await client.channels.fetch(id).catch(() => null) : null);
      if (!channel) for (const g of client.guilds.cache.values()) { channel = g.channels?.cache?.get?.(id) || null; if (channel) break; }
    }
    if (!channel) throw new Error(`There is no channel ${to} the bot can send to.`);
    await channel.send(payload(message));
    return null;
  },
  async dm(to, message) {
    const r = refs.get(refKey(to));
    const user = r ? r.user : await client.users.fetch(idOf(to)).catch(() => null);
    if (!user) throw new Error('There is nobody to send a direct message to.');
    await user.send(payload(message));
    return null;
  },
  async react(ref, emoji) {
    const r = refOf(ref, 'discord.react');
    const m = r.message || r.reaction?.message;
    if (!m) throw new Error('discord.react needs a message (from Message or Reaction).');
    await m.react(String(emoji));
    return null;
  },
  async deleteMessage(ref) {
    const r = refOf(ref, 'discord.deleteMessage');
    const m = r.message || r.reaction?.message;
    if (!m) throw new Error('discord.deleteMessage needs a message (from Message or Reaction).');
    await m.delete();
    return null;
  },
  async addRole(ref, user, role) { const r = refOf(ref, 'discord.addRole'); const m = await memberOf(r.guild, idOf(user)); await m.roles.add(roleOf(r.guild, role)); return null; },
  async removeRole(ref, user, role) { const r = refOf(ref, 'discord.removeRole'); const m = await memberOf(r.guild, idOf(user)); await m.roles.remove(roleOf(r.guild, role)); return null; },
  async setNick(ref, user, nick) { const r = refOf(ref, 'discord.setNick'); const m = await memberOf(r.guild, idOf(user)); await m.setNickname(String(nick ?? '').slice(0, 32) || null); return null; },
  async user(id, ref) {
    const r = ref ? refs.get(refKey(ref)) : null;
    if (r?.guild?.members?.fetch) { try { const m = await r.guild.members.fetch(idOf(id)); if (m) return person(m.user, m); } catch { /* not a member */ } }
    try { return person(await client.users.fetch(idOf(id)), null); } catch { return null; }
  },
  async getVar(scope, name, ref, fallback) { const v = variables().get(scopeOf(scope), String(name), scope === 'global' ? {} : keysOf(ref)); return v === '' || v === undefined || v === null ? (fallback ?? '') : v; },
  async setVar(scope, name, value, ref) { variables().set(scopeOf(scope), String(name), value ?? '', scope === 'global' ? {} : keysOf(ref)); return null; },
  async bot() { return { id: client.user?.id ?? '', name: client.user?.username ?? '' }; },
  // 0.0.2 (for packages): may the person of this event do it? perm is a Discord permission name, like ModerateMembers or ManageMessages
  async can(ref, perm, user) {
    const r = refOf(ref, 'discord.can');
    if (!r.guild) return false;
    const m = await memberOf(r.guild, idOf(user || r.user?.id));
    return !!m.permissions?.has?.(String(perm));
  },
  // 0.0.2: a timeout (the person cannot write or talk) for some minutes; 0 ends it
  async timeout(ref, user, minutes, reason) {
    const r = refOf(ref, 'discord.timeout');
    const m = await memberOf(r.guild, idOf(user));
    const min = Math.max(0, Math.min(40320, Number(minutes) || 0));
    await m.timeout(min ? min * 60000 : null, reason ? String(reason).slice(0, 400) : undefined);
    return null;
  },
  // 0.0.2: a package's Node part (packages/NAME/helper-part.mjs, our own packages only), loaded once when first called
  async part(pkg, name, ...args) {
    const p = String(pkg);
    if (!/^[a-z0-9_-]{1,40}$/.test(p)) throw new Error(`"${pkg}" is not a package name.`);
    const file = new URL(`./packages/${p}/helper-part.mjs`, import.meta.url);
    if (!fs.existsSync(file)) throw new Error(`The ${p} package has no Node part (packages/${p}/helper-part.mjs).`);
    parts[p] ||= await import(file.href);
    const f = Object.prototype.hasOwnProperty.call(parts[p].calls || {}, name) ? parts[p].calls[name] : null;
    if (!f) throw new Error(`The ${p} package has no ${name}.`);
    return f({ refOf, memberOf, idOf, log, client: () => client, person }, ...args);
  },
  async ping() { return Math.max(0, Math.round(client?.ws?.ping ?? 0)); },
  // the bot's shards: id, state, ping and how many servers each one carries
  async shards() {
    const servers = (id) => { let n = 0; for (const g of client.guilds.cache.values()) if ((g.shardId ?? 0) === id) n++; return n; };
    const list = client.ws?.shards?.size ? [...client.ws.shards.values()] : [{ id: 0, status: 0, ping: client.ws?.ping ?? 0 }];
    return list.map((s) => ({ id: s.id, state: SHARD_STATE[s.status] ?? 'unknown', ping: Math.max(0, Math.round(s.ping ?? 0)), servers: servers(s.id) }));
  },
};
const scopeOf = (s) => { if (!SCOPES.includes(s)) throw new Error(`A variable is kept per ${SCOPES.join(', ')}; "${s}" is none of these.`); return s; };
const variables = () => (store ||= createStore(path.resolve(process.env.CONSTRUCT_DISCORD_DATA || 'discord-variables.json')));

async function onMessage(message) {
  if (!message?.author || message.author.bot) return;
  const content = message.content || '';
  const data = { ref: keep({ message, guild: message.guild, channel: message.channel, user: message.author }), id: message.id, text: content, user: person(message.author, message.member), server: serverOf(message.guild), channel: channelOf(message.channel), mentions: message.mentions?.users ? [...message.mentions.users.values()].map((u) => u.id) : [] };
  if (content.startsWith(settings.prefix)) {
    const words = content.slice(settings.prefix.length).trim().split(/\s+/).filter(Boolean);
    data.command = (words.shift() || '').toLowerCase();
    data.args = words;
  } else {
    data.command = '';
    data.args = content.trim().split(/\s+/).filter(Boolean);
  }
  event('Message', data);
}
async function onInteraction(i) {
  const base = { user: person(i.user, i.member), server: serverOf(i.guild), channel: channelOf(i.channel) };
  if (i.isChatInputCommand?.()) {
    const options = Object.fromEntries((i.options?.data || []).map((o) => [o.name, o.value]));
    event('Slash', { ref: keep({ interaction: i, guild: i.guild, channel: i.channel, user: i.user }), name: i.commandName, options, ...base });
  } else if (i.isButton?.()) {
    event('Button', { ref: keep({ interaction: i, guild: i.guild, channel: i.channel, user: i.user }), id: i.customId, ...base });
  }
}
async function onReaction(reaction, user) {
  if (user?.bot) return;
  try { if (reaction.partial) await reaction.fetch(); if (reaction.message?.partial) await reaction.message.fetch(); } catch (e) { return log(`A reaction could not be read: ${e.message}`); }
  const msg = reaction.message, guild = msg?.guild || null;
  let member = null; if (guild) { try { member = await guild.members.fetch(user.id); } catch { /* left */ } }
  event('Reaction', { ref: keep({ message: msg, reaction, guild, channel: msg?.channel, user }), emoji: reaction.emoji?.id ? reaction.emoji.toString() : reaction.emoji?.name || '', user: person(user, member), server: serverOf(guild), channel: channelOf(msg?.channel), text: msg?.content || '' });
}

// what the bot did, as one line (the checks' log and the Simulation tab)
const sentText = (r) => `${r.content || ''}${r.embeds?.length ? ` [embed ${r.embeds[0].title || ''}]` : ''}${r.components?.length ? ` [${r.components[0].components.map((b) => b.label).join(', ')}]` : ''}${r.ephemeral ? ' (private)' : ''}${r.role ? `${r.user} +${r.role}` : ''}${r.emoji || ''}${r.files?.length ? ` [file ${r.files.join(', ')}]` : ''}${r.kind === 'timeout' ? `${r.user} timed out ${r.minutes} min` : ''}`;
// ---- the mock gateway (checks, and Simulate in Najova IDE): play people, then print what the bot sent
async function play() {
  while (registerTimer) await new Promise((r) => setTimeout(r, 10)); // the commands are there before anyone uses them
  await registering;
  const file = process.env.CONSTRUCT_DISCORD_PLAY;
  const steps = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const waitFor = async (count) => { for (let t = 0; t < 100 && gw.sent.length < count; t++) await new Promise((r) => setTimeout(r, 20)); };
  const simLog = process.env.CONSTRUCT_DISCORD_SIMLOG;
  for (const s of steps) {
    const before = gw.sent.length;
    if (s.message) await gw.message(s.message, s.user);
    else if (s.slash) await gw.slash(s.slash, Object.fromEntries(Object.entries(s.options || {}).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('@') ? (gw.users.find((u) => u.username === v.slice(1)) || gw.makeUser(v.slice(1))).id : v])), s.user);
    else if (s.click) await gw.click(s.click, s.user);
    else if (s.join) await gw.join(s.join);
    else if (s.react) await gw.react(s.react, s.user);
    else if (s.leave) await gw.leave(s.leave);
    else if (s.give) { gw.giveRole(s.user, s.give); continue; }
    await waitFor(before + (s.answers ?? 1));
    if (simLog) {
      await new Promise((r) => setTimeout(r, 150));
      const says = s.message ?? (s.slash ? `/${s.slash}${Object.entries(s.options || {}).map(([k, v]) => ` ${k}:${v}`).join('')}` : s.click ? `clicks ${s.click}` : s.join ? `${s.join} joins` : s.react ? `reacts ${s.react}` : s.leave ? `${s.leave} leaves` : '');
      fs.appendFileSync(simLog, JSON.stringify({ who: s.user || process.env.DISCORD_SIM_PERSON || 'alice', server: gw.guild.name, channel: gw.general.name, says, bot: gw.sent.slice(before).map(sentText) }) + '\n');
    }
  }
  await new Promise((r) => setTimeout(r, 300)); // let the scripts finish what they print
  await registering;
  for (const r of gw.sent) log(`sent ${r.kind}${r.to ? ` to ${r.to}` : ''}${r.channel ? ` in #${r.channel}` : ''}: ${sentText(r)}`);
  log(`registered: ${gw.registered.map((d) => `/${d.name}(${d.options.map((o) => o.name).join(',')})`).join(' ')}`);
  if (process.env.CONSTRUCT_DISCORD_STAY === '1') return; // checks only: keep running like a real bot (hosting checks)
  await calls.stop();
}

// ---- the protocol
async function main() {
  // Simulate (Najova IDE): the pretend Discord in sim/, as the Test profile's person, server and channel; nothing reaches Discord
  const mockAt = process.env.CONSTRUCT_DISCORD_SIM ? new URL('./sim/mock-gateway.mjs', import.meta.url).href : process.env.CONSTRUCT_DISCORD_MOCK ? pathToFileURL(path.resolve(process.env.CONSTRUCT_DISCORD_MOCK)).href : '';
  if (mockAt) {
    const { createMockDiscord } = await import(mockAt);
    ({ djs, gw } = createMockDiscord({ guildName: process.env.DISCORD_SIM_SERVER || 'Test Server', channelName: (process.env.DISCORD_SIM_CHANNEL || 'general').replace(/^#/, ''), person: process.env.DISCORD_SIM_PERSON || 'alice' }));
  } else {
    try { djs = await import('discord.js'); } catch {
      djs = null;
    }
  }
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', async (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'stop') { await calls.stop().catch(() => {}); process.exit(0); }
    if (m.type !== 'call') return;
    try {
      if (!djs) throw new Error('discord needs discord.js: run npm install in its folder (the Najova installer does this for you).');
      const f = Object.prototype.hasOwnProperty.call(calls, m.name) ? calls[m.name] : null;
      if (!f) throw new Error(`discord has no ${m.name}. It has ${Object.keys(calls).join(', ')}.`);
      if (!['start', 'slash', 'getVar', 'setVar', 'part'].includes(m.name) && !client) throw new Error(`discord.${m.name} needs the bot started first ($call[discord.start;$env[DISCORD_TOKEN]]).`);
      send({ type: 'result', id: m.id, value: (await f(...(m.args || []))) ?? null });
    } catch (e) {
      send({ type: 'error', id: m.id, message: plainError(e) });
    }
  });
  lines.on('close', async () => { await calls.stop().catch(() => {}); process.exit(0); });
}
main();
