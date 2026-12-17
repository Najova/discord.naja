// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// Discord.naja 0.1 from end to end against a fake Discord: a fake gateway sends READY, a slash command and prefix
// messages; a fake REST server records what the bot sends back and answers with rate-limit headers (one call is
// refused with a 429 to check the bot waits and tries again).
// The test project switches the extension on in config.NAIL, as njim init --focused(discord) does, so its command
// files have no $use and no closing line.
//   NAJA=<a Workbench naja.exe> node check/bot-tests.mjs
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ext = path.resolve(here, "..");
const naja = process.env.NAJA || "naja";

// ---- the fake REST API -----------------------------------------------------------------------------------------
const calls = [];
let refusedOnce = false;
const rest = http.createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d));
	req.on("end", () => {
		const call = { method: req.method, path: req.url, auth: req.headers.authorization, reason: req.headers["x-audit-log-reason"], type: req.headers["content-type"], body: body ? JSON.parse(body) : null, at: Date.now() };
		// the first answer to a prefix command is refused once: the bot must wait retry_after and send it again
		if (!refusedOnce && req.method === "POST" && req.url.endsWith("/messages")) {
			refusedOnce = true;
			call.refused = true;
			calls.push(call);
			res.writeHead(429, { "content-type": "application/json", "x-ratelimit-bucket": "msgs", "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "0.4" });
			return res.end(JSON.stringify({ message: "You are being rate limited.", retry_after: 0.4, global: false }));
		}
		calls.push(call);
		// Discord refuses these answers: one with a long wait, one with a web page
		if (req.url.startsWith("/interactions/lim1/")) return (res.writeHead(429, { "content-type": "application/json" }), res.end(JSON.stringify({ message: "You are being rate limited.", retry_after: 1.5, global: false })));
		if (req.url.startsWith("/interactions/bad1/")) return (res.writeHead(502, { "content-type": "text/html" }), res.end("<html><body>502 Bad Gateway</body></html>"));
		const json = (o) => (res.writeHead(200, { "content-type": "application/json" }), res.end(JSON.stringify(o)));
		if (req.method === "GET" && req.url === "/guilds/g1") return json({ id: "g1", name: "Test Server", owner_id: "999", roles: [{ id: "g1", permissions: "1024" }, { id: "r-admin", permissions: "8" }] });
		if (req.method === "GET" && req.url === "/channels/c1") return json({ id: "c1", name: "general" });
		if (req.method === "POST" && req.url === "/users/@me/channels") return json({ id: "dm1" });
		if (req.url === "/guilds/g1/members/666") return (res.writeHead(403, { "content-type": "application/json" }), res.end(JSON.stringify({ message: "Missing Permissions", code: 50013 })));
		if (req.method === "POST" && /^\/channels\/[^/]+\/messages$/.test(req.url)) return json({ id: "sent" + calls.length, channel_id: req.url.split("/")[2] });
		res.writeHead(req.method === "PUT" ? 200 : 204, { "content-type": "application/json", "x-ratelimit-bucket": "b-" + req.method, "x-ratelimit-remaining": "4", "x-ratelimit-reset-after": "1" });
		res.end(req.method === "PUT" ? JSON.stringify(call.body) : "");
	});
});
await new Promise((r) => rest.listen(0, "127.0.0.1", r));
const restPort = rest.address().port;

// ---- the fake gateway ------------------------------------------------------------------------------------------
const user = { id: "111", username: "sam", global_name: "Sam", avatar: null };
const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await new Promise((r) => wss.on("listening", r));
let identify = null;
const presences = [];
wss.on("connection", (ws) => {
	const say = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
	say({ op: 10, d: { heartbeat_interval: 1500 } });
	let s = 0;
	const event = (t, d) => say({ op: 0, t, s: ++s, d });
	ws.on("message", (m) => {
		const msg = JSON.parse(m);
		if (msg.op === 1) setTimeout(() => say({ op: 11 }), 20);
		if (msg.op === 3) presences.push(msg.d);
		if (msg.op !== 2) return;
		identify = msg.d;
		event("READY", { v: 10, session_id: "s1", resume_gateway_url: `ws://127.0.0.1:${wss.address().port}`, user: { id: "999", username: "TestBot", bot: true }, application: { id: "555" }, guilds: [{ id: "g1", unavailable: true }, { id: "g2", unavailable: true }] });
		setTimeout(() => event("GUILD_CREATE", { id: "g3", name: "Third" }), 100);
		setTimeout(() => event("INTERACTION_CREATE", { id: "x0", type: 2 }), 250);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i1", token: "itok", type: 2, guild_id: "g1", channel_id: "c1", member: { nick: null, user }, data: { name: "give", options: [{ name: "member", type: 6, value: "222" }, { name: "amount", type: 4, value: 5 }] } }), 400);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i2", token: "itok2", type: 2, guild_id: "g1", channel_id: "c1", member: { nick: "Sammy", user }, data: { name: "give", options: [{ name: "member", type: 6, value: "222" }, { name: "amount", type: 4, value: 0 }] } }), 700);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m1", channel_id: "c1", guild_id: "g1", content: "?p hello there", author: user, member: { nick: null } }), 1000);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m2", channel_id: "c1", guild_id: "g1", content: "!ping", author: { id: "333", username: "otherbot", bot: true } }), 1300);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i4", token: "itok4", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "balance", options: [{ name: "member", type: 6, value: "222" }] } }), 1900);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i5", token: "itok5", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "typo", options: [] } }), 2100);
		setTimeout(() => event("INTERACTION_CREATE", { id: "b1", token: "btok", type: 3, guild_id: "g1", channel_id: "c1", member: { user }, data: { custom_id: "thanks", component_type: 2 } }), 2300);
		setTimeout(() => event("INTERACTION_CREATE", { id: "a1", token: "atok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "1024" }, data: { name: "admin", options: [] } }), 2400);
		setTimeout(() => event("INTERACTION_CREATE", { id: "a2", token: "atok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "2147483656" }, data: { name: "admin", options: [] } }), 2500);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m3", channel_id: "c1", guild_id: "g1", content: "?kick", author: user, member: { roles: ["r-admin"] } }), 2600);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m4", channel_id: "c1", guild_id: "g1", content: "?kick", author: { id: "444", username: "ann" }, member: { roles: [] } }), 2700);
		setTimeout(() => event("INTERACTION_CREATE", { id: "w1", token: "wtok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "daily", options: [] } }), 2800);
		setTimeout(() => event("INTERACTION_CREATE", { id: "w2", token: "wtok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "daily", options: [] } }), 2900);
		setTimeout(() => event("GUILD_MEMBER_ADD", { guild_id: "g1", user: { id: "555", username: "newbie" }, roles: [] }), 3000);
		setTimeout(() => event("MESSAGE_REACTION_ADD", { user_id: "111", channel_id: "c1", message_id: "m1", guild_id: "g1", member: { user }, emoji: { id: null, name: "👍" } }), 3100);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m5", channel_id: "c1", guild_id: "g1", content: "!p old prefix", author: user, member: {} }), 3200);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m6", channel_id: "c1", guild_id: "g1", content: "?whois <@222>", author: user, member: {}, mentions: [{ id: "222", username: "pat" }] }), 3300);
		setTimeout(() => event("INTERACTION_CREATE", { id: "x1", token: "xtok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "0" }, data: { name: "where", options: [] } }), 3400);
		setTimeout(() => event("INTERACTION_CREATE", { id: "x2", token: "xtok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "0" }, data: { name: "secret", options: [] } }), 3500);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m7", channel_id: "c1", guild_id: "g1", content: "?temp", author: user, member: {} }), 3600);
		setTimeout(() => event("INTERACTION_CREATE", { id: "x3", token: "xtok3", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "4" }, data: { name: "ban", options: [] } }), 3700);
		setTimeout(() => event("INTERACTION_CREATE", { id: "x4", token: "xtok4", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "2" }, data: { name: "ban", options: [] } }), 3800);
		setTimeout(() => event("INTERACTION_CREATE", { id: "x5", token: "xtok5", type: 2, channel_id: "dmc", user, data: { name: "srv", options: [] } }), 3900);
		setTimeout(() => event("INTERACTION_CREATE", { id: "mp1", token: "mptok", type: 3, guild_id: "g1", channel_id: "c1", member: { user }, data: { custom_id: "colour", component_type: 3, values: ["blue"] } }), 4000);
		setTimeout(() => event("INTERACTION_CREATE", { id: "f1", token: "ftok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "report", options: [] } }), 4100);
		setTimeout(() => event("INTERACTION_CREATE", { id: "f2", token: "ftok2", type: 5, guild_id: "g1", channel_id: "c1", member: { user }, data: { custom_id: "report", components: [{ type: 1, components: [{ type: 4, custom_id: "what", value: "The bot was slow" }] }, { type: 1, components: [{ type: 4, custom_id: "where", value: "" }] }] } }), 4200);
		setTimeout(() => event("INTERACTION_CREATE", { id: "md1", token: "mdtok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "mod", options: [{ name: "member", type: 6, value: "222" }] } }), 4300);
		setTimeout(() => event("INTERACTION_CREATE", { id: "md2", token: "mdtok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "mod", options: [{ name: "member", type: 6, value: "666" }] } }), 4400);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m8", channel_id: "c1", guild_id: "g1", content: "?clean", author: user, member: {} }), 4500);
		setTimeout(() => event("MESSAGE_CREATE", { id: "x9", channel_id: "c1", guild_id: "g1", content: "hello all", author: { id: "333", username: "lee" }, member: {} }), 4600);
		setTimeout(() => event("MESSAGE_CREATE", { id: "x10", channel_id: "c1", guild_id: "g1", content: "hello again", author: { id: "333", username: "lee" }, member: {} }), 4650);
		setTimeout(() => event("INTERACTION_CREATE", { id: "rk1", token: "rktok", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "rank", options: [{ name: "member", type: 6, value: "333" }] } }), 4800);
		const use = (id, name, at) => setTimeout(() => event("INTERACTION_CREATE", { id, token: id + "tok", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name, options: [] } }), at);
		setTimeout(() => event("MESSAGE_CREATE", { id: "only1", channel_id: "c1", guild_id: "g1", content: "?", author: user, member: {} }), 1400);
		use("old1", "oldname", 1450), use("old2", "oldname", 1500), use("lim1", "joke", 1550), use("bad1", "dots", 1650), use("jk1", "joke", 3650), use("dup1", "dup", 3750);
		setTimeout(() => event("INTERACTION_CREATE", { id: "ob1", token: "obtok", type: 3, guild_id: "g1", channel_id: "c1", member: { user }, data: { custom_id: "goneButton", component_type: 2 } }), 3850);
		// a new session: the same commands, so nothing is put again and the start line is not said again
		setTimeout(() => event("READY", { v: 10, session_id: "s2", resume_gateway_url: `ws://127.0.0.1:${wss.address().port}`, user: { id: "999", username: "TestBot", bot: true }, application: { id: "555" }, guilds: [{ id: "g1", unavailable: true }, { id: "g2", unavailable: true }] }), 5500);
		const mods = { ...user, id: "112" };
		setTimeout(() => event("INTERACTION_CREATE", { id: "mw1", token: "mwtok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user: mods, permissions: "1099511627776" }, data: { name: "warn", options: [{ name: "member", type: 6, value: "444" }, { name: "reason", type: 3, value: "spam" }] } }), 4900);
		setTimeout(() => event("INTERACTION_CREATE", { id: "mw2", token: "mwtok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user: mods, permissions: "1099511627776" }, data: { name: "warn", options: [{ name: "member", type: 6, value: "444" }] } }), 5000);
		setTimeout(() => event("INTERACTION_CREATE", { id: "mw3", token: "mwtok3", type: 2, guild_id: "g1", channel_id: "c1", member: { user: mods, permissions: "1099511627776" }, data: { name: "warnings", options: [{ name: "member", type: 6, value: "444" }] } }), 5100);
		setTimeout(() => event("INTERACTION_CREATE", { id: "mw4", token: "mwtok4", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "0" }, data: { name: "warn", options: [{ name: "member", type: 6, value: "444" }] } }), 5200);
		setTimeout(() => event("INTERACTION_CREATE", { id: "st1", token: "sttok", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "stats", options: [] } }), 5400);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i3", token: "itok3", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "broken", options: [] } }), 1600);
	});
});
const gwPort = wss.address().port;

// ---- the test bot ----------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnaja-bot-"));
const mod = path.join(dir, "modules", "discord");
fs.mkdirSync(mod, { recursive: true });
for (const f of ["main.naja", "extension.nail", "core"]) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
// The xp package (discord.naja-packages, next to this repo, or DISCORD_NAJA_PACKAGES) is switched on when it is there.
const pkgs = process.env.DISCORD_NAJA_PACKAGES || path.join(ext, "..", "discord.naja-packages");
const withXp = fs.existsSync(path.join(pkgs, "xp", "extension.nail"));
// Moderation is part of Discord.naja itself; its four commands are templates (owner 2026-12-17), added here as the
// IDE's Discord > Add template adds them: copied into slash/.
if (withXp) for (const name of ["xp"]) fs.cpSync(path.join(pkgs, name), path.join(dir, "packages", name), { recursive: true });
fs.writeFileSync(path.join(dir, "config.NAIL"), 'name: "testbot"\nmain: "main.naja"\nextensions:\n  discord:' + (withXp ? '\n    packages:\n      xp: on' : ' on') + '\nvariables:\n  coins: 10\ndiscord:\n  prefix: "?"\n' + (withXp ? '  xp:\n    min: 150\n    max: 150\n    wait: 30\n    announce: "<@{user}> is now level {level}!"\n    rewards:\n      1: "r-lvl1"\n' : '') + '  moderation:\n    log: "c-modlog"\n    timeoutAt: 2\n    timeoutMinutes: 5\n');
fs.writeFileSync(path.join(dir, "main.naja"), "$botStart[$env[DISCORD_TOKEN];g1]\n$after[6.4]\n  $exit\n$endafter\n");
fs.mkdirSync(path.join(dir, "commands"));
fs.writeFileSync(path.join(dir, "commands", "give.naja"), `$slash[give;Give coins to a member]
$option[member;user;Who gets them]
$option[amount;whole;How many]
$onlyIf[$option[amount] > 0;You can only give more than 0 coins.]
$embedTitle[Coins sent]
$embedText[<@$option[member]> got $option[amount] coins from $displayName.]
$embedColour[#5a3fd4]
$embedField[Given by;$username;inline]
$setUserVar[coins;$getUserVar[coins;$option[member]] + $option[amount];$option[member]]
$addButton[Say thanks;thanks;green]
$addLinkButton[Help;https://najova.com]
$addMenu[colour;Pick a colour]
$menuOption[Red;red;Warm]
$menuOption[Blue;blue]
`);
fs.mkdirSync(path.join(dir, "menus"));
fs.writeFileSync(path.join(dir, "menus", "colour.naja"), `$menuPick[colour]
$say[You picked $picked.]
`);
fs.mkdirSync(path.join(dir, "buttons"));
fs.writeFileSync(path.join(dir, "buttons", "thanks.naja"), `$buttonPress[thanks]
$say[$username says thanks!]
`);
fs.writeFileSync(path.join(dir, "commands", "admin.naja"), `$slash[admin;Admins only]
$onlyAdmin
$say[Hello, admin.]
`);
fs.writeFileSync(path.join(dir, "commands", "kick.naja"), `$prefix[kick]
$onlyAdmin[You need Administrator for that.]
$say[Kicking is for admins, and you are one.]
`);
fs.writeFileSync(path.join(dir, "commands", "daily.naja"), `$slash[daily;Once a minute]
$cooldown[60]
$say[Here are your daily coins.]
`);
fs.mkdirSync(path.join(dir, "events"));
fs.writeFileSync(path.join(dir, "events", "welcome.naja"), `$event[join]
$sendTo[c-welcome]
$say[Welcome, $username!]
`);
fs.writeFileSync(path.join(dir, "events", "react.naja"), `$event[reaction]
$say[$username reacted with $emoji]
`);
fs.mkdirSync(path.join(dir, "slash"));
for (const f of ["warn", "warnings", "clearwarnings", "timeout"]) fs.copyFileSync(path.join(ext, "templates", "slash", f + ".naja"), path.join(dir, "slash", f + ".naja"));
fs.writeFileSync(path.join(dir, "slash", "balance.naja"), `$slash[balance;How many coins someone has]
$option[member;user;Whose coins]
$say[<@$option[member]> has $getUserVar[coins;$option[member]] coins. You have $getUserVar[coins].]
`);
fs.writeFileSync(path.join(dir, "slash", "typo.naja"), `$slash[typo;Uses a variable that does not exist]
$say[$getUserVar[coinz]]
`);
fs.writeFileSync(path.join(dir, "commands", "ping.naja"), `$prefix[ping]
$alias[p]
$say[Pong! You said: $message]
$say[First word: $word[1], $wordCount words.]
$react[👍]
`);
fs.mkdirSync(path.join(dir, "prefix"));
fs.writeFileSync(path.join(dir, "prefix", "whois.naja"), `$prefix[whois]
$say[Mentioned: $mention[1]]
`);
fs.writeFileSync(path.join(dir, "prefix", "clean.naja"), `$prefix[clean]
$deleteMessage
$editMessage[c1;b7;Edited.]
$pin[c1;b7]
$let[id;$sendMessage[c-log;Cleaned up.]]
$say[Logged as $get[id].]
`);
fs.writeFileSync(path.join(dir, "prefix", "temp.naja"), `$prefix[temp]
$say[gone soon]
$deleteAfter[0.3]
`);
fs.writeFileSync(path.join(dir, "commands", "where.naja"), `$slash[where;Where am I]
$embedAuthor[Najova Bot;https://najova.com/icon.png]
$embedTitle[$serverName in #$channelName]
$embedLink[https://najova.com]
$embedTime
`);
fs.writeFileSync(path.join(dir, "commands", "secret.naja"), `$slash[secret;Sends a direct message]
$dm
$say[psst]
`);
fs.writeFileSync(path.join(dir, "commands", "ban.naja"), `$slash[ban;Ban someone]
$onlyPerms[banMembers;No.]
$say[You may ban.]
`);
fs.writeFileSync(path.join(dir, "commands", "report.naja"), `$slash[report;Report a problem]
$showForm[report;Report a problem]
$formField[what;What happened;long]
$formField[where;Where;short;optional]
`);
fs.mkdirSync(path.join(dir, "forms"));
fs.writeFileSync(path.join(dir, "forms", "report.naja"), `$formSent[report]
$hidden
$say[Thanks, $username. You wrote: $field[what]]
`);
fs.writeFileSync(path.join(dir, "commands", "mod.naja"), `$slash[mod;Moderate someone]
$option[member;user;Who]
$onlyIf[$kick[$option[member];Spamming] == true;I could not kick them.]
$giveRole[r-muted;$option[member]]
$timeout[$option[member];60;Calm down]
$say[Done.]
`);
fs.writeFileSync(path.join(dir, "events", "ready.naja"), `$event[ready]
$botStatus[with Najova;playing]
`);
fs.writeFileSync(path.join(dir, "commands", "stats.naja"), `$slash[stats;How the bot is doing]
$say[$serverCount servers, ping $ping ms]
$botStatus[Fixing bugs]
`);
fs.writeFileSync(path.join(dir, "commands", "srv.naja"), `$slash[srv;Servers only]
$onlyServer
$say[In a server.]
`);
fs.writeFileSync(path.join(dir, "commands", "broken.naja"), `$slash[broken;Always fails]
$say[$item[$list[1];5] + 1]
`);
// files in a folder inside commands/, with dots in the name, with the end in capitals, twice the same name, and with an
// $option line under the code
fs.mkdirSync(path.join(dir, "commands", "fun"));
fs.writeFileSync(path.join(dir, "commands", "fun", "joke.naja"), "$slash[joke;Tells a joke]\n$say[Knock knock.]\n");
fs.writeFileSync(path.join(dir, "commands", "my.naja.v2.naja"), "$slash[dots;Dots in the file name]\n$say[Dots.]\n");
fs.writeFileSync(path.join(dir, "commands", "Loud.NAJA"), "$slash[loud;Never loaded]\n$say[Loud.]\n");
fs.writeFileSync(path.join(dir, "commands", "dup.naja"), "$slash[dup;The first]\n$-- about this command\n$say[First.]\n$option[late;text;Too late]\n");
fs.writeFileSync(path.join(dir, "slash", "dup-copy.naja"), "$slash[dup;The second]\n$say[Second.]\n");
fs.writeFileSync(path.join(dir, "prefix", "pong.naja"), "$prefix[pong]\n$alias[ping]\n$say[pong]\n");

const out = await new Promise((done) => {
	const p = spawn(naja, ["run", "main.naja"], { cwd: dir, env: { ...process.env, DISCORD_TOKEN: "test-token", DISCORD_NAJA_GATEWAY: `ws://127.0.0.1:${gwPort}`, DISCORD_NAJA_API: `http://127.0.0.1:${restPort}` } });
	let text = "";
	p.stdout.on("data", (d) => (text += d));
	p.stderr.on("data", (d) => (text += d));
	const kill = setTimeout(() => p.kill(), 15000);
	p.on("close", () => (clearTimeout(kill), done(text)));
});
wss.close();
rest.close();

// ---- what must have happened ----------------------------------------------------------------------------------
const find = (pred) => calls.find(pred);
const checks = [];
const check = (name, ok, extra = "") => checks.push([name, !!ok, extra]);
const put = find((c) => c.method === "PUT");
check("logs in with the token and the intents its files need", identify && identify.token === "test-token" && (identify.intents & 513) === 513 && (identify.intents & 32768) === 32768 && (identify.intents & 2) === 2 && (identify.intents & 1024) === 1024, JSON.stringify(identify && identify.intents));
const slashCount = 13 + 3 + 4 + (withXp ? 1 : 0);
check("says it is online", out.includes(`TestBot is online with ${slashCount} slash and 7 prefix commands`));
check("puts the slash commands on the test server", put && put.path === "/applications/555/guilds/g1/commands" && put.body.length === slashCount, put && put.path);
const give = put && put.body.find((c) => c.name === "give");
check("/give has its two options with Discord's types", give && give.options.length === 2 && give.options[0].type === 6 && give.options[1].type === 4 && give.options[1].required === true);
check("sends the bot token on every call", calls.length > 0 && calls.every((c) => c.auth === "Bot test-token"));
const g1 = find((c) => c.path === "/interactions/i1/itok/callback");
const e = g1 && g1.body.data.embeds && g1.body.data.embeds[0];
check("/give answers with its embed", e && e.title === "Coins sent" && e.description === "<@222> got 5 coins from Sam." && e.color === 0x5a3fd4 && e.fields[0].name === "Given by" && e.fields[0].value === "sam" && e.fields[0].inline === true, JSON.stringify(g1 && g1.body));
check("the answer is JSON with type 4", g1 && g1.type === "application/json" && g1.body.type === 4);
const g2 = find((c) => c.path === "/interactions/i2/itok2/callback");
check("$onlyIf answers only to that person and stops", g2 && g2.body.data.content === "You can only give more than 0 coins." && g2.body.data.flags === 64 && !g2.body.data.embeds, JSON.stringify(g2 && g2.body));
const pings = calls.filter((c) => c.path === "/channels/c1/messages" && (c.refused || (c.body && c.body.message_reference && c.body.message_reference.message_id === "m1")));
check("a refused call (429) is waited out and sent again", pings.length === 2 && pings[0].refused && pings[1].at - pings[0].at >= 350, pings.map((c) => c.at).join(","));
const ping = pings[1];
check("!p (an alias) answers with $message and $word", ping && ping.body.content === "Pong! You said: hello there\nFirst word: hello, 2 words." && ping.body.message_reference.message_id === "m1", JSON.stringify(ping && ping.body));
check("another bot's message is not answered", !find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m2"));
const b = find((c) => c.path === "/interactions/i3/itok3/callback");
check("a command with a mistake still answers, only to that person", b && b.body.data.content === "Something went wrong in this command." && b.body.data.flags === 64, JSON.stringify(b && b.body));
check("and the mistake is printed for the bot maker", out.includes("/broken stopped with a mistake"));

const bal = find((c) => c.path === "/interactions/i4/itok4/callback");
check("variables: /give stored 10 + 5 coins for the member; the author still has the first value", bal && bal.body.data.content === "<@222> has 15 coins. You have 10.", JSON.stringify(bal && bal.body));
const saved = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, ".discord-naja", "vars.json"), "utf8")); } catch { return null; } })();
check("variables are saved for the next run", saved && saved.users && saved.users["222"] && saved.users["222"].coins === 15, JSON.stringify(saved));
check("a variable config.NAIL does not list says how to add it", out.includes("There is no bot variable called coinz") && out.includes("variables:"));
check("commands in slash/ load too", !!bal);
const comps = g1 && g1.body.data.components;
check("buttons go under the answer in a row, the menu in a row of its own", comps && comps.length === 2 && comps[1].components[0].type === 3 && comps[1].components[0].placeholder === "Pick a colour" && comps[1].components[0].options.length === 2 && comps[1].components[0].options[0].description === "Warm" && comps[0].type === 1 && comps[0].components[0].custom_id === "thanks" && comps[0].components[0].style === 3 && comps[0].components[1].style === 5 && comps[0].components[1].url === "https://najova.com", JSON.stringify(comps));
const th = find((c) => c.path === "/interactions/b1/btok/callback");
check("a button press runs its buttons/ file", th && th.body.data.content === "sam says thanks!", JSON.stringify(th && th.body));
const a1 = find((c) => c.path === "/interactions/a1/atok1/callback"), a2 = find((c) => c.path === "/interactions/a2/atok2/callback");
check("$onlyAdmin stops someone without Administrator", a1 && a1.body.data.content === "Only server admins can use this." && a1.body.data.flags === 64, JSON.stringify(a1 && a1.body));
check("$onlyAdmin lets an admin through", a2 && a2.body.data.content === "Hello, admin.", JSON.stringify(a2 && a2.body));
const k3 = find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m3"), k4 = find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m4");
check("a prefix command's admin check uses the server's roles", k3 && k3.body.content === "Kicking is for admins, and you are one." && k4 && k4.body.content === "You need Administrator for that.", JSON.stringify([k3 && k3.body.content, k4 && k4.body.content]));
const w1 = find((c) => c.path === "/interactions/w1/wtok1/callback"), w2 = find((c) => c.path === "/interactions/w2/wtok2/callback");
const wel = find((c) => c.path === "/channels/c-welcome/messages");
check("a join event says its welcome where $sendTo points", wel && wel.body.content === "Welcome, newbie!", JSON.stringify(wel && wel.body));
const re = find((c) => c.path === "/channels/c1/messages" && c.body && /reacted/.test(c.body.content || ""));
check("a reaction event answers in that channel with $emoji", re && re.body.content === "sam reacted with 👍" && !re.body.message_reference, JSON.stringify(re && re.body));
check("a broken event from Discord is noted and the bot keeps going", out.includes("could not handle INTERACTION_CREATE") && !!wel);
check("the prefix comes from config.NAIL (discord: prefix:), so the old ! is not answered", !find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m5"));
const rx = find((c) => c.method === "PUT" && c.path.includes("/reactions/"));
check("$react sends the emoji written for a web address", rx && rx.path === "/channels/c1/messages/m1/reactions/%F0%9F%91%8D/@me", rx && rx.path);
const who = find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m6");
check("$mention[1] is the first person mentioned", who && who.body.content === "Mentioned: 222", JSON.stringify(who && who.body));
const wh = find((c) => c.path === "/interactions/x1/xtok1/callback"), we = wh && wh.body.data.embeds && wh.body.data.embeds[0];
check("$serverName, $channelName and the embed's author, link and time", we && we.title === "Test Server in #general" && we.author.name === "Najova Bot" && we.author.icon_url === "https://najova.com/icon.png" && we.url === "https://najova.com" && /^\d{4}-\d\d-\d\dT.*Z$/.test(we.timestamp), JSON.stringify(we));
const dmo = find((c) => c.path === "/users/@me/channels"), dms = find((c) => c.path === "/channels/dm1/messages"), dma = find((c) => c.path === "/interactions/x2/xtok2/callback");
check("$dm sends the answer as a direct message, and the slash command says Sent.", dmo && dmo.body.recipient_id === "111" && dms && dms.body.content === "psst" && dma && dma.body.data.content === "Sent." && dma.body.data.flags === 64, JSON.stringify([dmo && dmo.body, dms && dms.body, dma && dma.body]));
const tmp = find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m7");
const del = tmp && calls.find((c) => c.method === "DELETE");
check("$deleteAfter deletes the answer it sent", del && /^\/channels\/c1\/messages\/sent\d+$/.test(del.path) && del.at - tmp.at >= 250, del && del.path);
const b3 = find((c) => c.path === "/interactions/x3/xtok3/callback"), b4 = find((c) => c.path === "/interactions/x4/xtok4/callback");
check("$onlyPerms lets Ban Members through and stops Kick Members", b3 && b3.body.data.content === "You may ban." && b4 && b4.body.data.content === "No." && b4.body.data.flags === 64, JSON.stringify([b3 && b3.body.data.content, b4 && b4.body.data.content]));
const sv = find((c) => c.path === "/interactions/x5/xtok5/callback");
check("$onlyServer stops a command in direct messages", sv && sv.body.data.content === "This command works in servers only.", JSON.stringify(sv && sv.body));
const mp = find((c) => c.path === "/interactions/mp1/mptok/callback");
check("a menu pick runs its menus/ file with $picked", mp && mp.body.data.content === "You picked blue.", JSON.stringify(mp && mp.body));
const fs1 = find((c) => c.path === "/interactions/f1/ftok1/callback"), fd = fs1 && fs1.body.data;
check("$showForm answers with the form (type 9) and its fields", fs1 && fs1.body.type === 9 && fd.custom_id === "report" && fd.title === "Report a problem" && fd.components.length === 2 && fd.components[0].components[0].style === 2 && fd.components[1].components[0].required === false, JSON.stringify(fs1 && fs1.body));
const fs2 = find((c) => c.path === "/interactions/f2/ftok2/callback");
check("a sent form runs its forms/ file with $field", fs2 && fs2.body.data.content === "Thanks, sam. You wrote: The bot was slow" && fs2.body.data.flags === 64, JSON.stringify(fs2 && fs2.body));
const kk = find((c) => c.method === "DELETE" && c.path === "/guilds/g1/members/222");
const gr = find((c) => c.method === "PUT" && c.path === "/guilds/g1/members/222/roles/r-muted");
const to = find((c) => c.method === "PATCH" && c.path === "/guilds/g1/members/222");
const md1 = find((c) => c.path === "/interactions/md1/mdtok1/callback"), md2 = find((c) => c.path === "/interactions/md2/mdtok2/callback");
check("$kick, $giveRole and $timeout call Discord, with the reason for the audit log", kk && kk.reason === "Spamming" && gr && to && to.body.communication_disabled_until && Date.parse(to.body.communication_disabled_until) - Date.now() > 50000 && to.reason === "Calm%20down" && md1 && md1.body.data.content === "Done.", JSON.stringify([kk && kk.reason, to && to.body, to && to.reason, md1 && md1.body.data]));
check("a refused kick gives false, so $onlyIf can answer", md2 && md2.body.data.content === "I could not kick them." && out.includes("could not kick (403)"), JSON.stringify(md2 && md2.body));
check("$deleteMessage (the message that used it), $editMessage and $pin", find((c) => c.method === "DELETE" && c.path === "/channels/c1/messages/m8") && find((c) => c.method === "PATCH" && c.path === "/channels/c1/messages/b7" && c.body.content === "Edited.") && find((c) => c.method === "PUT" && c.path === "/channels/c1/pins/b7"));
if (withXp) {
	const up = calls.filter((c) => c.method === "POST" && c.path === "/channels/c1/messages" && c.body && c.body.content === "<@333> is now level 1!");
	const role = find((c) => c.method === "PUT" && c.path === "/guilds/g1/members/333/roles/r-lvl1");
	check("xp package: a message gives XP, the level-up message and the role for level 1 (once: the second message waits)", up.length === 1 && role && role.reason === "Reached%20level%201", JSON.stringify([up.length, role && role.reason]));
	const rk = find((c) => c.path === "/interactions/rk1/rktok/callback"), re = rk && rk.body.data.embeds && rk.body.data.embeds[0];
	check("xp package: /rank from the package's own slash/ folder", re && re.title === "Level 1" && re.description === "<@333> has 150 XP, 105 more for the next level.", JSON.stringify(rk && rk.body));
}
{ // moderation (part of Discord.naja itself)
	const w1 = find((c) => c.path === "/interactions/mw1/mwtok1/callback"), w2 = find((c) => c.path === "/interactions/mw2/mwtok2/callback");
	const logs = calls.filter((c) => c.method === "POST" && c.path === "/channels/c-modlog/messages").map((c) => c.body.content);
	const to = find((c) => c.method === "PATCH" && c.path === "/guilds/g1/members/444");
	check("moderation: /warn counts warnings, logs them and times out at timeoutAt", w1 && w1.body.data.content === "<@444> has been warned. They have 1 warnings." && w2 && w2.body.data.content === "<@444> has been warned. They have 2 warnings." && logs.includes("<@444> was warned by <@112> (1 warnings): spam") && logs.includes("<@444> was timed out for 5 minutes after 2 warnings.") && to && Date.parse(to.body.communication_disabled_until) - Date.now() > 200000, JSON.stringify([w1 && w1.body.data.content, w2 && w2.body.data.content, logs]));
	const w3 = find((c) => c.path === "/interactions/mw3/mwtok3/callback"), w3e = w3 && w3.body.data.embeds && w3.body.data.embeds[0];
	check("moderation: /warnings lists them, only to the moderator", w3e && w3e.title === "Warnings: 2" && w3e.fields.length === 2 && w3e.fields[0].name === "spam" && w3.body.data.flags === 64, JSON.stringify(w3 && w3.body));
	const w4 = find((c) => c.path === "/interactions/mw4/mwtok4/callback");
	check("moderation: /warn needs Timeout Members", w4 && w4.body.data.content === "You need the Timeout Members permission to warn people.", JSON.stringify(w4 && w4.body));
}
const lg = find((c) => c.method === "POST" && c.path === "/channels/c-log/messages");
const lgSaid = find((c) => c.body && c.body.message_reference && c.body.message_reference.message_id === "m8");
check("$sendMessage sends at once and gives the new message's ID", lg && lg.body.content === "Cleaned up." && lgSaid && /^Logged as sent\d+\.$/.test(lgSaid.body.content), JSON.stringify(lgSaid && lgSaid.body));
const st = find((c) => c.path === "/interactions/st1/sttok/callback");
check("$serverCount counts READY's servers and new ones; $ping is the heartbeat's time", st && /^3 servers, ping \d+ ms$/.test(st.body.data.content), JSON.stringify(st && st.body));
check("$botStatus sets what the bot is playing (from the ready event), then its own status line", presences.length >= 2 && presences[0].activities[0].name === "with Najova" && presences[0].activities[0].type === 0 && presences[1].activities[0].type === 4 && presences[1].activities[0].state === "Fixing bugs", JSON.stringify(presences));
check("$cooldown lets the first use through and stops the second", w1 && w1.body.data.content === "Here are your daily coins." && w2 && /^Wait (59|60) more seconds before using this again\.$/.test(w2.body.data.content) && w2.body.data.flags === 64, JSON.stringify([w1 && w1.body.data.content, w2 && w2.body.data.content]));

const answer = (id) => find((c) => c.path === `/interactions/${id}/${id}tok/callback`);
check("files in folders inside commands/ and names with dots load", answer("jk1") && answer("jk1").body.data.content === "Knock knock." && answer("bad1") && answer("bad1").body.data.content === "Dots.");
check("a file ending in .NAJA is named, not loaded", out.includes("commands/Loud.NAJA is not used: its name has to end in .naja, in small letters."));
check("two files with one command name: the first stays and the second is named", answer("dup1") && answer("dup1").body.data.content === "First." && out.includes("slash/dup-copy.naja is not used: commands/dup.naja already makes /dup."));
check("an alias that is already a command is named", out.includes("the alias ping of ?pong is not used: ?ping already has that name."));
check("an $option line under the code is said at the start", out.includes("line 4 of commands/dup.naja is not used: $option, $choice and $alias lines go at the top") && !out.includes("rank.naja"));
check("a message that is only the prefix says nothing", !out.includes("MESSAGE_CREATE"));
const old = [answer("old1"), answer("old2")], ob = find((c) => c.path === "/interactions/ob1/obtok/callback");
check("a command or button no file makes is answered, and said once", old.every((c) => c && c.body.type === 4 && c.body.data.content === "This is not here any more." && c.body.data.flags === 64) && ob && ob.body.data.content === "This is not here any more." && out.split("someone used /oldname").length === 2 && out.includes("someone used the button goneButton"), JSON.stringify([old.map((c) => c && c.body), ob && ob.body]));
const lims = calls.filter((c) => c.path === "/interactions/lim1/lim1tok/callback" && c.body.type === 4);
check("a refused answer is not tried again after Discord's 3 seconds, and the message names the command", lims.length === 2 && out.includes("could not answer /joke (429): You are being rate limited.") && out.includes("could not answer /dots (502): Discord has a problem at its side.") && !out.includes("<html>"), String(lims.length));
check("a new session does not put the commands again or say the bot is online again", calls.filter((c) => c.method === "PUT" && c.path.endsWith("/commands")).length === 1 && out.split("is online with").length === 2);

let failed = 0;
for (const [name, ok, extra] of checks) {
	if (!ok) failed++;
	console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !extra ? "" : `  (${extra})`}`);
}
if (failed) console.log("--- bot output:\n" + out);
console.log(`${checks.length - failed} of ${checks.length} passed`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
