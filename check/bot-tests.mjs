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
		const call = { method: req.method, path: req.url, auth: req.headers.authorization, type: req.headers["content-type"], body: body ? JSON.parse(body) : null, at: Date.now() };
		// the first answer to a prefix command is refused once: the bot must wait retry_after and send it again
		if (!refusedOnce && req.url.includes("/messages")) {
			refusedOnce = true;
			call.refused = true;
			calls.push(call);
			res.writeHead(429, { "content-type": "application/json", "x-ratelimit-bucket": "msgs", "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "0.4" });
			return res.end(JSON.stringify({ message: "You are being rate limited.", retry_after: 0.4, global: false }));
		}
		calls.push(call);
		if (req.method === "GET" && req.url === "/guilds/g1") {
			res.writeHead(200, { "content-type": "application/json" });
			return res.end(JSON.stringify({ id: "g1", owner_id: "999", roles: [{ id: "g1", permissions: "1024" }, { id: "r-admin", permissions: "8" }] }));
		}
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
wss.on("connection", (ws) => {
	const say = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
	say({ op: 10, d: { heartbeat_interval: 30000 } });
	let s = 0;
	const event = (t, d) => say({ op: 0, t, s: ++s, d });
	ws.on("message", (m) => {
		const msg = JSON.parse(m);
		if (msg.op === 1) say({ op: 11 });
		if (msg.op !== 2) return;
		identify = msg.d;
		event("READY", { v: 10, session_id: "s1", resume_gateway_url: `ws://127.0.0.1:${wss.address().port}`, user: { id: "999", username: "TestBot", bot: true }, application: { id: "555" } });
		setTimeout(() => event("INTERACTION_CREATE", { id: "x0", type: 2 }), 250);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i1", token: "itok", type: 2, guild_id: "g1", channel_id: "c1", member: { nick: null, user }, data: { name: "give", options: [{ name: "member", type: 6, value: "222" }, { name: "amount", type: 4, value: 5 }] } }), 400);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i2", token: "itok2", type: 2, guild_id: "g1", channel_id: "c1", member: { nick: "Sammy", user }, data: { name: "give", options: [{ name: "member", type: 6, value: "222" }, { name: "amount", type: 4, value: 0 }] } }), 700);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m1", channel_id: "c1", guild_id: "g1", content: "!p hello there", author: user, member: { nick: null } }), 1000);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m2", channel_id: "c1", guild_id: "g1", content: "!ping", author: { id: "333", username: "otherbot", bot: true } }), 1300);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i4", token: "itok4", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "balance", options: [{ name: "member", type: 6, value: "222" }] } }), 1900);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i5", token: "itok5", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "typo", options: [] } }), 2100);
		setTimeout(() => event("INTERACTION_CREATE", { id: "b1", token: "btok", type: 3, guild_id: "g1", channel_id: "c1", member: { user }, data: { custom_id: "thanks", component_type: 2 } }), 2300);
		setTimeout(() => event("INTERACTION_CREATE", { id: "a1", token: "atok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "1024" }, data: { name: "admin", options: [] } }), 2400);
		setTimeout(() => event("INTERACTION_CREATE", { id: "a2", token: "atok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user, permissions: "2147483656" }, data: { name: "admin", options: [] } }), 2500);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m3", channel_id: "c1", guild_id: "g1", content: "!kick", author: user, member: { roles: ["r-admin"] } }), 2600);
		setTimeout(() => event("MESSAGE_CREATE", { id: "m4", channel_id: "c1", guild_id: "g1", content: "!kick", author: { id: "444", username: "ann" }, member: { roles: [] } }), 2700);
		setTimeout(() => event("INTERACTION_CREATE", { id: "w1", token: "wtok1", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "daily", options: [] } }), 2800);
		setTimeout(() => event("INTERACTION_CREATE", { id: "w2", token: "wtok2", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "daily", options: [] } }), 2900);
		setTimeout(() => event("GUILD_MEMBER_ADD", { guild_id: "g1", user: { id: "555", username: "newbie" }, roles: [] }), 3000);
		setTimeout(() => event("MESSAGE_REACTION_ADD", { user_id: "111", channel_id: "c1", message_id: "m1", guild_id: "g1", member: { user }, emoji: { id: null, name: "👍" } }), 3100);
		setTimeout(() => event("INTERACTION_CREATE", { id: "i3", token: "itok3", type: 2, guild_id: "g1", channel_id: "c1", member: { user }, data: { name: "broken", options: [] } }), 1600);
	});
});
const gwPort = wss.address().port;

// ---- the test bot ----------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnaja-bot-"));
const mod = path.join(dir, "modules", "discord");
fs.mkdirSync(mod, { recursive: true });
for (const f of ["main.naja", "extension.nail", "core"]) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
fs.writeFileSync(path.join(dir, "config.NAIL"), 'name: "testbot"\nmain: "main.naja"\nextensions:\n  discord: on\nvariables:\n  coins: 10\n');
fs.writeFileSync(path.join(dir, "main.naja"), "$botStart[$env[DISCORD_TOKEN];g1]\n$after[4.5]\n  $exit\n$endafter\n");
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
`);
fs.writeFileSync(path.join(dir, "commands", "broken.naja"), `$slash[broken;Always fails]
$say[$item[$list[1];5] + 1]
`);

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
check("says it is online", out.includes("TestBot is online with 6 slash and 3 prefix commands"));
check("puts the slash commands on the test server", put && put.path === "/applications/555/guilds/g1/commands" && put.body.length === 6, put && put.path);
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
check("and the mistake is printed for the bot maker", out.includes("the command broken stopped with a mistake"));

const bal = find((c) => c.path === "/interactions/i4/itok4/callback");
check("variables: /give stored 10 + 5 coins for the member; the author still has the first value", bal && bal.body.data.content === "<@222> has 15 coins. You have 10.", JSON.stringify(bal && bal.body));
const saved = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, ".discord-naja", "vars.json"), "utf8")); } catch { return null; } })();
check("variables are saved for the next run", saved && saved.users && saved.users["222"] && saved.users["222"].coins === 15, JSON.stringify(saved));
check("a variable config.NAIL does not list says how to add it", out.includes("There is no bot variable called coinz") && out.includes("variables:"));
check("commands in slash/ load too", !!bal);
const comps = g1 && g1.body.data.components;
check("buttons go under the answer in a row", comps && comps.length === 1 && comps[0].type === 1 && comps[0].components[0].custom_id === "thanks" && comps[0].components[0].style === 3 && comps[0].components[1].style === 5 && comps[0].components[1].url === "https://najova.com", JSON.stringify(comps));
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
check("$cooldown lets the first use through and stops the second", w1 && w1.body.data.content === "Here are your daily coins." && w2 && /^Wait (59|60) more seconds before using this again\.$/.test(w2.body.data.content) && w2.body.data.flags === 64, JSON.stringify([w1 && w1.body.data.content, w2 && w2.body.data.content]));

let failed = 0;
for (const [name, ok, extra] of checks) {
	if (!ok) failed++;
	console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !extra ? "" : `  (${extra})`}`);
}
if (failed) console.log("--- bot output:\n" + out);
console.log(`${checks.length - failed} of ${checks.length} passed`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
