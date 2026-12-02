// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app.
// discord's pretend Discord: Simulate in Najova IDE (CONSTRUCT_DISCORD_SIM=1) and the checks run the bot on it. It stands in for the discord.js module: a fake Client, a fake server with members, channels and roles,
// and helpers that play a person sending a message, using a slash command, joining, leaving, reacting or clicking a
// button. Everything the bot sends or does is recorded in `gw.sent`. Nothing connects to Discord: there is no network.
//   const { djs, gw } = createMockDiscord();
//   const bot = createBot({ djs, project, store, token: 'mock-token' }); await bot.start();
//   await gw.slash('ping'); gw.last() -> { kind: 'reply', content: 'Pong! 42ms', ... }
import { EventEmitter } from 'node:events';

class Collection extends Map {
  find(f) { for (const v of this.values()) if (f(v)) return v; return undefined; }
  first() { return this.values().next().value; }
  map(f) { return [...this.values()].map(f); }
}
let seq = 1000;
const nextId = () => String(100000000000000000n + BigInt(seq++));

export function createMockDiscord({ ping = 42, guildName = 'Test Server', channelName = 'general', person = 'alice' } = {}) {
  const sent = [], registered = [], clients = [];
  const record = (r) => { sent.push({ at: sent.length, ...r }); return { id: nextId(), ...r }; };
  const flat = (p) => ({ content: p.content ?? '', embeds: p.embeds || [], components: p.components || [], ephemeral: !!(p.flags & 64), files: (p.files || []).map((f) => f.name) });

  // ---- users, roles, the server
  function makeUser(username, { bot = false, id = nextId() } = {}) {
    const u = { id, username, globalName: username, bot, createdTimestamp: Date.UTC(2021, 4, 1), displayAvatarURL: () => `https://cdn.example/avatars/${id}.png`, toString: () => `<@${id}>`,
      send: async (p) => record({ kind: 'dm', to: id, ...flat(p) }) };
    users.set(id, u); return u;
  }
  const users = new Collection();
  const guild = { id: '900000000000000001', name: guildName, memberCount: 0, iconURL: () => 'https://cdn.example/icons/guild.png', roles: { cache: new Collection() }, members: null, systemChannel: null, channels: { cache: new Collection() } };
  const role = (name) => { const r = { id: nextId(), name }; guild.roles.cache.set(r.id, r); return r; };
  role('@everyone'); role('Member'); role('VIP');
  const members = new Collection();
  guild.members = { cache: members, fetch: async (id) => { const m = members.get(String(id)); if (!m) throw new Error('Unknown Member'); return m; } };
  // permissions come from roles: Moderator and Admin may moderate (ModerateMembers, KickMembers, ManageMessages); Admin may do anything
  const permsOf = (rc) => ({ has: (p) => { const names = [...rc.values()].map((r) => r.name); return names.includes('Admin') || (names.includes('Moderator') && ['ModerateMembers', 'KickMembers', 'ManageMessages', 'ManageNicknames'].includes(String(p))); } });
  function makeMember(user, { roles = [] } = {}) {
    const rc = new Collection(); for (const n of roles) { const r = guild.roles.cache.find((x) => x.name === n) || role(n); rc.set(r.id, r); }
    const m = { id: user.id, user, guild, nickname: null, get displayName() { return this.nickname || user.globalName || user.username; }, joinedTimestamp: Date.UTC(2026, 0, 15),
      roles: { cache: rc, add: async (r) => { rc.set(r.id, r); record({ kind: 'roleAdd', user: user.id, role: r.name }); }, remove: async (r) => { rc.delete(r.id); record({ kind: 'roleRemove', user: user.id, role: r.name }); } },
      setNickname: async (n) => { m.nickname = n; record({ kind: 'nick', user: user.id, nick: n }); }, send: (p) => user.send(p),
      permissions: permsOf(rc), timeout: async (ms, reason) => { record({ kind: 'timeout', user: user.username, minutes: ms ? Math.round(ms / 60000) : 0, reason: reason || '' }); } };
    members.set(user.id, m); guild.memberCount = members.size; return m;
  }
  function makeChannel(name) {
    const c = { id: nextId(), name, guild, type: 0, send: async (p) => record({ kind: 'send', channel: name, ...flat(p) }) };
    guild.channels.cache.set(c.id, c); return c;
  }
  const general = makeChannel(channelName); guild.systemChannel = makeChannel('welcome');
  const alice = makeUser(person), bob = makeUser(person === 'bob' ? 'robin' : 'bob');
  makeMember(alice, { roles: ['Member'] }); makeMember(bob);

  // ---- the fake discord.js module
  class Client extends EventEmitter {
    constructor(opts) { super(); this.options = opts; this.user = null; this.ws = { ping, shards: new Collection((Array.isArray(opts?.shards) ? opts.shards : [0]).map((id) => [id, { id, status: 0, ping }])) }; this.users = { fetch: async (id) => { const u = users.get(String(id)); if (!u) throw new Error('Unknown User'); return u; } }; this.guilds = { cache: new Collection([[guild.id, guild]]) }; this.application = null; clients.push(this); }
    emit(ev, ...args) { const ls = this.listeners(ev); const out = []; for (const l of ls) { const r = l(...args); if (r && r.then) out.push(r); } this._pending = [...(this._pending || []), ...out]; return ls.length > 0; }
    async login(token) {
      if (typeof token !== 'string' || !token) throw new Error('An invalid token was provided.');
      if (token === 'bad-token') throw new Error('An invalid token was provided.');
      this.user = makeUser('Construct Test Bot', { bot: true }); this.token = token;
      this.application = { commands: { set: async (defs, gid) => { registered.length = 0; registered.push(...defs.map((d) => ({ ...d, guild: gid || null }))); return defs; } } };
      setTimeout(() => this.emit(Events.ClientReady, this), 5);
      return token;
    }
    async destroy() { this.removeAllListeners(); this.user = null; }
  }
  const GatewayIntentBits = { Guilds: 1, GuildMembers: 2, GuildMessages: 512, GuildMessageReactions: 1024, DirectMessages: 4096, MessageContent: 32768 };
  const Partials = { User: 0, Channel: 1, GuildMember: 2, Message: 3, Reaction: 4 };
  const Events = { ClientReady: 'clientReady', MessageCreate: 'messageCreate', InteractionCreate: 'interactionCreate', GuildMemberAdd: 'guildMemberAdd', GuildMemberRemove: 'guildMemberRemove', MessageReactionAdd: 'messageReactionAdd' };
  const djs = { Client, GatewayIntentBits, Partials, Events, mock: true };

  // ---- playing people
  const client = () => { const c = clients[clients.length - 1]; if (!c || !c.user) throw new Error('The bot is not running.'); return c; };
  const settle = async () => { const c = clients[clients.length - 1]; while (c?._pending?.length) { const p = c._pending; c._pending = []; await Promise.allSettled(p); } };
  const userOf = (u) => (typeof u === 'object' ? u : users.find((x) => x.username === (u || person)) || (() => { const n = makeUser(u); makeMember(n); return n; })());
  const messages = new Collection();
  function makeMessage(content, author, channel = general) {
    const mentioned = new Collection(); for (const m of content.matchAll(/<@!?(\d+)>/g)) { const u = users.get(m[1]); if (u) mentioned.set(u.id, u); }
    const msg = { id: nextId(), content, author, member: members.get(author.id) || null, guild, channel, mentions: { users: mentioned }, partial: false,
      reply: async (p) => record({ kind: 'reply', to: msg.id, channel: channel.name, ...flat(p) }), react: async (e) => record({ kind: 'react', message: msg.id, emoji: e }),
      delete: async () => record({ kind: 'delete', message: msg.id }), fetch: async () => msg };
    messages.set(msg.id, msg); return msg;
  }
  function makeInteraction(kind, extra, user) {
    const i = { id: nextId(), user, member: members.get(user.id) || null, guild, channel: general, replied: false, deferred: false, ...extra,
      isChatInputCommand: () => kind === 'slash', isButton: () => kind === 'button', isRepliable: () => true,
      reply: async (p) => { if (i.replied) throw new Error('The reply to this interaction has already been sent or deferred.'); i.replied = true; return record({ kind: 'reply', to: `${kind}:${extra.commandName || extra.customId}`, channel: general.name, ...flat(p) }); },
      followUp: async (p) => record({ kind: 'followUp', to: `${kind}:${extra.commandName || extra.customId}`, channel: general.name, ...flat(p) }) };
    return i;
  }
  const gw = {
    guild, users, members, sent, registered, general, alice, bob, djs,
    makeUser: (name, o) => { const u = makeUser(name, o); makeMember(u); return u; },
    /** Gives a person a role without telling the bot (a play file's { "give": "Moderator", "user": "alice" }). */
    giveRole: (user, name) => { const u = userOf(user); const m = members.get(u.id) || makeMember(u); const r = guild.roles.cache.find((x) => x.name === name) || role(name); m.roles.cache.set(r.id, r); },
    get online() { const c = clients[clients.length - 1]; return !!c?.user; },
    /** Everything the bot sent since index `from`. */
    since: (from) => sent.slice(from),
    last: (kind) => [...sent].reverse().find((r) => !kind || r.kind === kind) || null,
    settle,
    async message(content, user) { const u = userOf(user); const m = makeMessage(content, u); client().emit(Events.MessageCreate, m); await settle(); return m; },
    async slash(name, options = {}, user) {
      const u = userOf(user); const data = Object.entries(options).map(([n, v]) => ({ name: n, value: typeof v === 'object' && v?.id ? v.id : v }));
      const def = registered.find((d) => d.name === name); if (!def) throw new Error(`/${name} is not registered.`);
      const i = makeInteraction('slash', { commandName: name, options: { data, get: (n) => data.find((d) => d.name === n) || null } }, u);
      client().emit(Events.InteractionCreate, i); await settle(); return i;
    },
    async click(customId, user) { const u = userOf(user); const i = makeInteraction('button', { customId, message: { id: nextId(), content: '' } }, u); client().emit(Events.InteractionCreate, i); await settle(); return i; },
    async join(name) { const u = typeof name === 'object' ? name : makeUser(name || `newcomer${seq}`); const m = members.get(u.id) || makeMember(u); client().emit(Events.GuildMemberAdd, m); await settle(); return m; },
    async leave(user) { const u = userOf(user); const m = members.get(u.id); members.delete(u.id); guild.memberCount = members.size; client().emit(Events.GuildMemberRemove, m || { user: u, guild, id: u.id, roles: { cache: new Collection() } }); await settle(); return m; },
    async react(emoji, user, message) {
      const u = userOf(user); const msg = message || makeMessage('A message to react to', bob);
      const r = { emoji: { name: emoji, id: null, toString: () => emoji }, message: msg, partial: false, fetch: async () => r };
      client().emit(Events.MessageReactionAdd, r, u); await settle(); return r;
    },
  };
  return { djs, gw };
}
