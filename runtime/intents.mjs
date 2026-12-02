// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE). Copied from the Construct app, so
// discord keeps bot variables and intents exactly as the app does.
// Construct: the bot's Index (Bot > Index): which Discord intents it asks for, its status and what it shows as playing.
// Plain data and small helpers, no Electron, so the window, the exporter and the runtime all read the same list.

/** Every intent the bot can ask for. `privileged` ones must also be turned on in the Discord Developer Portal. */
export const INTENT_INFO = [
  { key: 'Guilds', label: 'Servers', help: 'Needed for slash commands and buttons. Always on.', always: true },
  { key: 'GuildMessages', label: 'Server messages', help: 'Lets the bot see messages sent in servers (prefix commands and the message event).' },
  { key: 'MessageContent', label: 'Message content', help: 'Lets the bot read what a message says. Needed for prefix commands.', privileged: true },
  { key: 'GuildMembers', label: 'Server members', help: 'Needed for the member joins and member leaves events.', privileged: true },
  { key: 'GuildMessageReactions', label: 'Reactions', help: 'Needed for the reaction is added event.' },
  { key: 'DirectMessages', label: 'Direct messages', help: 'Lets the bot see messages people send it privately.' },
];
export const INTENTS = INTENT_INFO.map((i) => i.key);
export const STATUSES = [['online', 'Online'], ['idle', 'Idle'], ['dnd', 'Do not disturb'], ['invisible', 'Invisible']];
export const ACTIVITY_TYPES = [['Playing', 'Playing'], ['Watching', 'Watching'], ['Listening', 'Listening to'], ['Competing', 'Competing in']];
export const DEFAULT_INDEX = { intents: null, status: 'online', activity: { type: 'Playing', text: '' } };

/** Clean the Index parts of a bot's settings. intents: null means all of them (what older bots used). */
export function cleanIndex(s = {}) {
  const intents = Array.isArray(s.intents) ? INTENTS.filter((k) => k === 'Guilds' || s.intents.includes(k)) : null;
  const status = STATUSES.some(([k]) => k === s.status) ? s.status : 'online';
  const a = s.activity && typeof s.activity === 'object' ? s.activity : {};
  return { intents, status, activity: { type: ACTIVITY_TYPES.some(([k]) => k === a.type) ? a.type : 'Playing', text: String(a.text ?? '').slice(0, 128) } };
}
/** The intents the bot asks for, as names. */
export const intentsOf = (settings) => cleanIndex(settings).intents || INTENTS;
/** What the bot's presence is, for discord.js (or undefined when nothing is set). */
export function presenceOf(settings) {
  const i = cleanIndex(settings), t = { Playing: 0, Listening: 2, Watching: 3, Competing: 5 }[i.activity.type];
  if (i.status === 'online' && !i.activity.text) return undefined;
  return { status: i.status, activities: i.activity.text ? [{ name: i.activity.text, type: t }] : [] };
}
/** The intents these scripts need (compiled scripts: [{ ir }]): [{ key, why }]. */
export function neededIntents(scripts, prefix = '!') {
  const need = new Map(), add = (key, why) => { if (!need.has(key)) need.set(key, why); };
  for (const { ir } of scripts) {
    const t = ir.trigger;
    if (t.type === 'prefix') { add('GuildMessages', `the prefix command ${prefix}${t.name}`); add('MessageContent', `the prefix command ${prefix}${t.name}`); }
    if (t.type === 'event' && t.event === 'messageCreate') { add('GuildMessages', 'the message event'); add('MessageContent', 'the message event'); }
    if (t.type === 'event' && (t.event === 'memberJoin' || t.event === 'memberLeave')) add('GuildMembers', t.event === 'memberJoin' ? 'the member joins event' : 'the member leaves event');
    if (t.type === 'event' && t.event === 'reactionAdd') add('GuildMessageReactions', 'the reaction event');
  }
  return [...need].map(([key, why]) => ({ key, why }));
}
