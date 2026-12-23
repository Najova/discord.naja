// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// Discord.naja 0.1.1's newer parts against a fake Discord: $editMessage as an answer, buttons with a value, $clearMessages,
// polls, the newer events, and the /clear, /poll and reaction role templates as the IDE copies them.
//   NAJA=<a Workbench naja.exe> node check/answer-tests.mjs
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ext = path.resolve(here, "..");
const naja = process.env.NAJA || "naja";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// a message ID made so many days ago, as Discord makes them
const idAt = (days, n = 0) => String((BigInt(Date.now() - days * 86400000 - 1420070400000) << 22n) + BigInt(n));

const calls = [];
let history = [];
let given = false, early = false;
const rest = http.createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d));
	req.on("end", () => {
		calls.push({ method: req.method, path: req.url, body: body ? JSON.parse(body) : null, reason: req.headers["x-audit-log-reason"] });
		const json = (o, code = 200) => (res.writeHead(code, { "content-type": "application/json" }), res.end(JSON.stringify(o)));
		if (req.method === "GET" && req.url.startsWith("/channels/c1/messages?")) return json(history);
		if (req.method === "GET" && req.url.startsWith("/channels/c-shut/messages?")) return json({ message: "Missing Access", code: 50001 }, 403);
		if (req.method === "GET" && req.url === "/guilds/g1/members/222") return json({ nick: "Patty (raids)", user: { id: "222", username: "pat", global_name: "Pat" } });
		// a role takes a moment to give: taking it back must wait for that
		if (req.method === "PUT" && /\/roles\//.test(req.url)) return setTimeout(() => { given = true; res.writeHead(204); res.end(); }, 400);
		if (req.method === "DELETE" && /\/roles\//.test(req.url)) early ||= !given;
		if (req.url === "/channels/c-slow/messages") return setTimeout(() => json({ id: "slowone", channel_id: "c-slow" }), 2600);
		if (req.method === "POST" && /callback$/.test(req.url) && body.includes("too many")) return json({ message: "Invalid Form Body", code: 50035 }, 400);
		if (req.method === "GET" && req.url === "/users/222") return json({ id: "222", username: "pat", global_name: "Pat" });
		if (req.method === "PATCH" && req.url.endsWith("/messages/404")) return json({ message: "Unknown Message", code: 10008 }, 404);
		if (req.method === "PATCH" || req.method === "POST") return json({ id: "sent" + calls.length, channel_id: "c1" });
		if (req.method === "PUT" && req.url.endsWith("/commands")) return json(JSON.parse(body));
		res.writeHead(204);
		res.end();
	});
});
await new Promise((r) => rest.listen(0, "127.0.0.1", r));

const user = { id: "111", username: "sam", global_name: "Sam", avatar: null };
const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await new Promise((r) => wss.on("listening", r));
let identify = null, socket = null, s = 0;
const event = (t, d) => socket.send(JSON.stringify({ op: 0, t, s: ++s, d }));
wss.on("connection", (ws) => {
	socket = ws;
	ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 1500 } }));
	ws.on("message", (m) => {
		const msg = JSON.parse(m);
		if (msg.op === 1) ws.send(JSON.stringify({ op: 11 }));
		if (msg.op !== 2) return;
		identify = msg.d;
		event("READY", { v: 10, session_id: "s1", resume_gateway_url: `ws://127.0.0.1:${wss.address().port}`, user: { id: "999", username: "TestBot", bot: true }, application: { id: "555" }, guilds: [] });
	});
});

// ---- the test bot ----------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnaja-answers-"));
const put = (f, text) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), text));
for (const f of ["main.naja", "extension.nail", "core"]) fs.cpSync(path.join(ext, f), path.join(dir, "modules", "discord", f), { recursive: true });
put("config.NAIL", 'name: "answers"\nmain: "main.naja"\nextensions:\n  discord: on\ndiscord:\n  moderation:\n    log: "c-modlog"\n');
put("main.naja", "$botStart[$env[DISCORD_TOKEN];g1]\n");
const template = (f) => fs.readFileSync(path.join(ext, "templates", f), "utf8");
put("slash/clear.naja", template("slash/clear.naja"));
put("slash/poll.naja", template("slash/poll.naja"));
const own = (text) => text.replace('$let[post;"123456789012345678"]', '$let[post;"777000777000777001"]').replace('$let[role;"123456789012345678"]', '$let[role;"888000888000888001"]');
put("events/reaction-role.naja", own(template("events/reaction-role.naja")));
put("events/reaction-role-back.naja", own(template("events/reaction-role-back.naja")));
put("buttons/page.naja", "$buttonPress[page]\n$editMessage\n$embedTitle[Page $picked]\n$if[$number[$picked] > 1]\n  $addButton[Back;page:$sum[$picked;-1]]\n$endif\n$addButton[Next;page:$sum[$picked;1]]\n");
put("buttons/claim.naja", "$buttonPress[claim]\n$editMessage\n$say[Claimed by $username]\n");
put("buttons/quiet.naja", "$buttonPress[quiet]\n$editMessage\n");
put("buttons/slow.naja", "$buttonPress[slow]\n$editMessage\n$wait[2.4]\n$say[Took a while]\n");
put("buttons/late.naja", "$buttonPress[late]\n$wait[2.4]\n$editMessage\n$say[Changed late]\n");
put("buttons/slowno.naja", "$buttonPress[slowno]\n$editMessage\n$wait[2.4]\n$onlyIf[false;Not for you.]\n");
put("buttons/no.naja", "$buttonPress[no]\n$editMessage\n$say[never seen]\n$addButton[Never;never]\n$onlyIf[false;Not for you.]\n");
put("buttons/lateno.naja", "$buttonPress[lateno]\n$editMessage\n$deleteAfter[1]\n$wait[2.4]\n$onlyIf[false;Not for you.]\n");
put("buttons/wipe.naja", "$buttonPress[wipe]\n$hidden\n$say[Wiped $clearMessages[2]]\n");
put("slash/far.naja", "$slash[far;Say it in a slow channel]\n$sendTo[c-slow]\n$say[Far away]\n");
put("slash/refused.naja", "$slash[refused;An answer Discord refuses]\n$say[too many]\n");
put("slash/rows.naja", "$slash[rows;Five menus and a button]\n$addMenu[a]\n$menuOption[x]\n$addMenu[b]\n$menuOption[x]\n$addMenu[c]\n$menuOption[x]\n$addMenu[d]\n$menuOption[x]\n$addMenu[e]\n$menuOption[x]\n$addButton[Back;page:1]\n");
put("slash/pizza.naja", "$slash[pizza;A poll with a server emoji]\n$addPoll[Dinner?]\n$pollAnswer[Pizza;<:pizza:123456789012345678>]\n$pollAnswer[Pasta;🍝]\n");
put("buttons/oops.naja", "$buttonPress[oops]\n$editMessage\n$say[never seen]\n$say[$item[$list[1];5] + 1]\n");
put("buttons/remove.naja", "$buttonPress[remove]\n$deleteMessage\n$hidden\n$say[Removed $messageID.]\n");
put("buttons/exact.naja", "$buttonPress[page:exact]\n$say[The exact one, $picked]\n");
put("forms/note.naja", "$formSent[note]\n$hidden\n$say[Note $picked: $field[text]]\n");
put("slash/edit.naja", "$slash[edit;Change the notice]\n$editMessage[c1;900]\n$embedTitle[New notice]\n$addButton[Read;read]\n");
put("slash/gonemsg.naja", "$slash[gonemsg;Change a message that is not there]\n$editMessage[c1;404]\n$say[Hello]\n");
put("slash/alone.naja", "$slash[alone;No message to change]\n$editMessage\n$say[Hello]\n");
put("slash/private.naja", "$slash[private;Checks after sendTo]\n$sendTo[c-other]\n$onlyIf[false;Only you see this.]\n");
put("slash/both.naja", "$slash[both;A poll in a changed message]\n$editMessage[c1;900]\n$addPoll[Which?]\n");
put("slash/me.naja", "$slash[me;Your name]\n$say[Hi $displayName]\n");
put("events/oops.naja", "$event[join]\n$sendTo[c-log]\n$say[Hi $displayName]\n$say[$item[$list[1];5] + 1]\n");
put("events/hello.naja", "$event[join]\n$sendTo[c-log]\n$say[join: $displayName]\n");
put("prefix/edit.naja", "$prefix[edit]\n$editMessage[c1;901]\n$say[New words]\n");
put("prefix/words.naja", "$prefix[words]\n$editMessage[c1;902;Only the words]\n");
put("prefix/wipe.naja", "$prefix[wipe]\n$say[Wiped $clearMessages[2]]\n");
const log = (name, what) => put(`events/${name}.naja`, `$event[${name}]\n$sendTo[c-log]\n$say[${name}: ${what}]\n`);
log("reactionRemoved", "$username $displayName $emoji $messageID");
log("edited", "$username wrote $message, first $word[1], $wordCount words");
log("roleGiven", "$authorID $username got $roleID");
log("roleTaken", "$authorID lost $roleID");
log("boost", "$username");
log("message", "$message");
log("reaction", "$username");

const p = spawn(naja, ["run", "main.naja"], { cwd: dir, env: { ...process.env, DISCORD_TOKEN: "test-token", DISCORD_NAJA_GATEWAY: `ws://127.0.0.1:${wss.address().port}`, DISCORD_NAJA_API: `http://127.0.0.1:${rest.address().port}` } });
let out = "";
p.stdout.on("data", (d) => (out += d));
p.stderr.on("data", (d) => (out += d));
const until = async (ok, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const r = ok(); if (r) return r; } return null; };
await until(() => out.includes("is online with"), 10000);
if (!identify) { console.log(out); process.exit(1); }

let failed = 0, count = 0;
const check = (name, ok, extra) => { count++; if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  (${JSON.stringify(extra)})`}`); };
const back = (id) => calls.filter((c) => c.path === `/interactions/${id}/${id}tok/callback`);
const base = (id, type, data, more = {}) => ({ id, token: id + "tok", type, guild_id: "g1", channel_id: "c1", member: { user, permissions: "8192" }, data, ...more });
const press = (id, custom_id, more = {}) => event("INTERACTION_CREATE", base(id, 3, { custom_id, component_type: 2 }, { message: { id: "900", channel_id: "c1", ...more } }));
const slash = (id, name, options = [], more) => event("INTERACTION_CREATE", base(id, 2, { name, options }, more));
const logged = () => calls.filter((c) => c.path === "/channels/c-log/messages").map((c) => c.body.content);

check("asks for the events its files need, and no more", identify.intents === 1 + 2 + 4 + 512 + 1024 + 4096 + 8192 + 32768, identify.intents);

// ---- $editMessage as an answer
press("sl1", "slow"), press("la1", "late"), press("sn1", "slowno");
press("ln1", "lateno"), press("lp1", "late", { flags: 64 }), slash("far1", "far"), slash("ref1", "refused"), slash("row1", "rows"), slash("piz1", "pizza");
press("p1", "page:2"), press("p2", "claim"), press("p3", "quiet"), press("p4", "no"), press("p5", "oops"), press("p6", "remove"), press("p7", "page:exact"), press("p8", "nothing:3");
slash("e1", "edit"), slash("e2", "gonemsg"), slash("e3", "alone"), slash("e4", "private"), slash("e5", "both");
event("INTERACTION_CREATE", base("f1", 5, { custom_id: "note:55", components: [{ type: 1, components: [{ type: 4, custom_id: "text", value: "hi" }] }] }));
const said = (id, content) => ({ id, channel_id: "c1", guild_id: "g1", type: 0, content, author: user, member: {} });
event("MESSAGE_CREATE", said("m1", "!edit")), event("MESSAGE_CREATE", said("m2", "!words"));
await until(() => ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "e1", "e2", "e3", "e4", "e5", "f1"].every((i) => back(i).length));
const a = (id) => back(id)[0]?.body;
check("a button's $editMessage changes its own message; page:2 runs $buttonPress[page] with $picked 2", a("p1")?.type === 7 && a("p1").data.embeds[0].title === "Page 2" && a("p1").data.content === "" && a("p1").data.components[0].components.map((x) => x.custom_id).join() === "page:1,page:3" && !a("p1").data.flags, a("p1"));
check("what the answer does not have goes away (the button)", a("p2")?.type === 7 && a("p2").data.content === "Claimed by sam" && a("p2").data.components.length === 0 && a("p2").data.embeds.length === 0, a("p2"));
check("with nothing said, the message stays as it is", a("p3")?.type === 6 && !a("p3").data, a("p3"));
check("$onlyIf after $editMessage answers only the person and leaves the message", a("p4")?.type === 4 && a("p4").data.content === "Not for you." && a("p4").data.flags === 64 && !a("p4").data.components, a("p4"));
check("so does a mistake", a("p5")?.type === 4 && a("p5").data.content === "Something went wrong in this command." && a("p5").data.flags === 64, a("p5"));
check("$deleteMessage and $messageID in a button's file are the message it is on", calls.some((c) => c.method === "DELETE" && c.path === "/channels/c1/messages/900") && a("p6")?.data.content === "Removed 900.", a("p6"));
check("a file for the whole ID comes first", a("p7")?.data.content === "The exact one, exact", a("p7"));
check("a button no file makes is still answered", a("p8")?.data.content === "This is not here any more.", a("p8"));
check("a form's ID can carry a value too", a("f1")?.data.content === "Note 55: hi", a("f1"));
const patch = (at) => calls.find((c) => c.method === "PATCH" && c.path === at)?.body;
check("$editMessage[channel;message] puts embeds and buttons in that message, and the command says Changed.", patch("/channels/c1/messages/900")?.embeds[0].title === "New notice" && patch("/channels/c1/messages/900").content === "" && patch("/channels/c1/messages/900").components.length === 1 && a("e1")?.data.content === "Changed." && a("e1").data.flags === 64, [patch("/channels/c1/messages/900"), a("e1")]);
check("a message that is not there is said, with Discord's reason for the bot maker", a("e2")?.data.content === "I could not change that message." && out.includes("could not change a message for /gonemsg (404): Unknown Message"), a("e2"));
check("$editMessage alone in a slash command says what to do", a("e3")?.data.flags === 64 && out.includes("$editMessage on its own changes the message a button or menu is on"), out);
check("$onlyIf after $sendTo goes only to the person", a("e4")?.data.content === "Only you see this." && !calls.some((c) => c.path === "/channels/c-other/messages"), a("e4"));
check("a poll in a changed message is a mistake", a("e5")?.data.flags === 64 && out.includes("A poll can't be put in a message that is already there"), a("e5"));
await until(() => patch("/channels/c1/messages/901") && patch("/channels/c1/messages/902"));
check("a prefix command changes a message too", patch("/channels/c1/messages/901")?.content === "New words" && patch("/channels/c1/messages/901").components.length === 0 && !calls.some((c) => c.body?.message_reference?.message_id === "m1"), patch("/channels/c1/messages/901"));
check("with words, only the words change", JSON.stringify(patch("/channels/c1/messages/902")) === '{"content":"Only the words"}', patch("/channels/c1/messages/902"));
await until(() => calls.some((c) => c.path === "/webhooks/555/sn1tok") && patch("/webhooks/555/sl1tok/messages/@original") && calls.filter((c) => c.method === "PATCH" && c.path === "/channels/c1/messages/900").length > 1);
check("a slow one keeps the message until its answer is ready", a("sl1")?.type === 6 && patch("/webhooks/555/sl1tok/messages/@original")?.content === "Took a while", back("sl1"));
const lateOnes = calls.filter((c) => c.method === "PATCH" && c.path === "/channels/c1/messages/900");
check("$editMessage after 2 seconds takes the thinking line away and still changes the message", a("la1")?.type === 5 && calls.some((c) => c.method === "DELETE" && c.path === "/webhooks/555/la1tok/messages/@original") && lateOnes[1]?.body.content === "Changed late", lateOnes);
const no = calls.find((c) => c.path === "/webhooks/555/sn1tok");
check("a slow one that stops leaves the message and tells only the person", a("sn1")?.type === 6 && no?.method === "POST" && no.body.content === "Not for you." && no.body.flags === 64 && !patch("/webhooks/555/sn1tok/messages/@original"), no);
const private_ = await until(() => calls.find((c) => c.path === "/webhooks/555/lp1tok"));
check("$editMessage after 2 seconds on a message only one person sees gives them the new one", private_?.method === "POST" && private_.body.content === "Changed late" && private_.body.flags === 64 && lateOnes.length === 2, private_);
await until(() => calls.some((c) => c.method === "DELETE" && c.path.startsWith("/webhooks/555/ln1tok/messages/")));
check("$deleteAfter takes away the private answer, not the message the button is on", calls.filter((c) => c.method === "DELETE" && c.path.startsWith("/webhooks/555/ln1tok/")).every((c) => /messages\/sent\d+$/.test(c.path)), calls.filter((c) => c.path.includes("ln1tok")));
const far = await until(() => patch("/webhooks/555/far1tok/messages/@original"));
check("a slow channel: the person is told in time that the bot is thinking, then that it was sent", back("far1").length === 1 && a("far1").type === 5 && a("far1").data.flags === 64 && far?.content === "Sent.", [back("far1"), far]);
check("an answer Discord refuses still leaves the person a word", back("ref1").length === 2 && back("ref1")[1].body.data.content === "Something went wrong in this command." && back("ref1")[1].body.data.flags === 64 && out.includes("could not answer /refused (400): Invalid Form Body"), back("ref1"));
check("a button after five menus is a mistake, not an answer Discord refuses", a("row1")?.data.content === "Something went wrong in this command." && out.includes("An answer can have five rows at most: 25 buttons"), a("row1"));
check("a poll answer takes a server's own emoji by its ID", JSON.stringify(a("piz1")?.data.poll.answers.map((x) => x.poll_media.emoji)) === '[{"id":"123456789012345678"},{"name":"🍝"}]', a("piz1"));

// ---- $clearMessages
const m = (id, author = "111", pinned = false) => ({ id, pinned, author: { id: author } });
const [n1, n2, n3, n4, n5, old] = [idAt(0, 1), idAt(1, 2), idAt(2, 3), idAt(13, 4), idAt(13.5, 5), idAt(15, 6)];
history = [m(n1), m(n2, "222"), m(n3, "111", true), m(n4), m(n5, "222"), m(old)];
const opts = (count, member) => [{ name: "count", type: 4, value: count }, ...(member ? [{ name: "member", type: 6, value: member }] : [])];
const bulk = () => calls.filter((c) => c.path.endsWith("/bulk-delete"));
slash("c1", "clear", opts(3)); await until(() => back("c1").length);
check("/clear deletes the newest ones, not the pinned one", JSON.stringify(bulk()[0]?.body.messages) === JSON.stringify([n1, n2, n4]) && a("c1")?.data.content === "Deleted 3 messages." && a("c1").data.flags === 64, [bulk()[0], a("c1")]);
check("it reads the ones above the command and gives the reason", calls.some((c) => c.path === "/channels/c1/messages?limit=100&before=c1") && bulk()[0]?.reason === "Cleared%20by%20sam", bulk()[0]);
check("and the log channel is told", calls.some((c) => c.path === "/channels/c-modlog/messages" && c.body.content === "<@111> deleted 3 messages in <#c1>."));
slash("c2", "clear", opts(100)); await until(() => back("c2").length);
check("messages older than two weeks are left out", JSON.stringify(bulk()[1]?.body.messages) === JSON.stringify([n1, n2, n4, n5]), bulk()[1]);
slash("c3", "clear", opts(50, "222")); await until(() => back("c3").length);
check("only one person's", JSON.stringify(bulk()[2]?.body.messages) === JSON.stringify([n2, n5]), bulk()[2]);
slash("c4", "clear", opts(1)); await until(() => back("c4").length);
check("one message goes by itself (Discord takes 2 at least together)", bulk().length === 3 && calls.some((c) => c.method === "DELETE" && c.path === `/channels/c1/messages/${n1}`), bulk().length);
slash("c5", "clear", opts(500)), slash("c6", "clear", opts(5), { member: { user, permissions: "0" } }), slash("c7", "clear", opts(5), { channel_id: "c-shut" });
await until(() => ["c5", "c6", "c7"].every((i) => back(i).length));
check("a number out of range, someone without the permission and a closed channel delete nothing", bulk().length === 3 && a("c5")?.data.content === "Pick a number from 1 to 100." && /^You need the Manage Messages/.test(a("c6")?.data.content) && /^Nothing was deleted/.test(a("c7")?.data.content) && out.includes("could not read the channel's messages (403): Missing Access"), [a("c5"), a("c6"), a("c7")]);
event("MESSAGE_CREATE", said("m3", "!wipe"));
const wiped = await until(() => calls.find((c) => c.body?.message_reference?.message_id === "m3"));
check("in a prefix command it counts the messages above the command", wiped?.body.content === "Wiped 2" && calls.some((c) => c.path.endsWith("&before=m3")), wiped?.body);
history = [m(n1), m("900", "999"), m(n2, "222"), m(n4)];
press("w1", "wipe"); await until(() => back("w1").length);
check("from a button: the newest ones up to the press, and never the message the button is on", a("w1")?.data.content === "Wiped 2" && calls.some((c) => c.path.endsWith("&before=w1")) && JSON.stringify(bulk().at(-1).body.messages) === JSON.stringify([n1, n2]), [a("w1"), bulk().at(-1)]);

// ---- polls
const poll = (id, answers, more = []) => slash(id, "poll", [{ name: "question", type: 3, value: "Dinner?" }, { name: "answers", type: 3, value: answers }, ...more]);
poll("q1", "Pizza, Pasta,, Salad "), poll("q2", "Pizza"), poll("q3", "a, b", [{ name: "hours", type: 4, value: 5000 }]);
await until(() => ["q1", "q2", "q3"].every((i) => back(i).length));
const q = a("q1")?.data.poll;
check("/poll sends Discord's own poll", a("q1")?.type === 4 && q?.question.text === "Dinner?" && q.answers.map((x) => x.poll_media.text).join("|") === "Pizza|Pasta|Salad" && q.duration === 24 && q.allow_multiselect === false && !a("q1").data.flags, a("q1"));
check("one answer is not enough, and the hours stop at 768", /^Give 2 to 10 answers/.test(a("q2")?.data.content) && a("q3")?.data.poll.duration === 768, [a("q2"), a("q3")]);

// ---- events
const react = (t, user_id, message_id, name, more = {}) => event(t, { user_id, channel_id: "c1", message_id, guild_id: "g1", emoji: { id: null, name }, ...more });
const entry = (more) => event("GUILD_AUDIT_LOG_ENTRY_CREATE", { id: "9", guild_id: "g1", action_type: 25, user_id: "111", target_id: "222", ...more });
react("MESSAGE_REACTION_ADD", "222", "777000777000777001", "👍", { member: { user: { id: "222", username: "pat" } } });
react("MESSAGE_REACTION_ADD", "111", "777000777000777001", "🎉", { member: { user } });
react("MESSAGE_REACTION_ADD", "999", "777000777000777001", "👍", { member: { user: { id: "999", username: "TestBot", bot: true } } });
react("MESSAGE_REACTION_REMOVE", "222", "777000777000777001", "👍");
react("MESSAGE_REACTION_REMOVE", "222", "5", "👍");
event("MESSAGE_UPDATE", { ...said("m9", "fixed my typo"), edited_timestamp: "2026-12-23T10:00:00Z" });
event("MESSAGE_UPDATE", { ...said("m9", "only a link preview"), edited_timestamp: null });
event("MESSAGE_UPDATE", { ...said("m9", "the same edit, now with its link preview"), edited_timestamp: "2026-12-23T10:00:00Z" });
event("MESSAGE_UPDATE", { ...said("m9", "by the bot"), edited_timestamp: "2026-12-23T10:00:00Z", author: { id: "999", username: "TestBot", bot: true } });
entry({ changes: [{ key: "$add", new_value: [{ id: "r1", name: "One" }, { id: "r2", name: "Two" }] }] });
entry({ changes: [{ key: "$remove", new_value: [{ id: "r3", name: "Three" }] }] });
entry({ user_id: "999", changes: [{ key: "$add", new_value: [{ id: "r4", name: "By the bot" }] }] });
entry({ action_type: 24, changes: [{ key: "nick", new_value: "Patty" }] });
event("MESSAGE_CREATE", { ...said("m10", ""), type: 8 });
slash("dm1", "me", [], { member: undefined, guild_id: undefined, user });
event("GUILD_MEMBER_ADD", { guild_id: "g1", user: { id: "333", username: "lee", global_name: "Lee" }, roles: [] });
event("MESSAGE_CREATE", said("m11", "good morning all"));
await until(() => logged().some((l) => l === "message: good morning all"));
await wait(500);
const l = logged();
const roles = calls.filter((c) => c.method !== "GET" && c.path.startsWith("/guilds/g1/members/")).map((c) => `${c.method} ${c.path} ${c.reason}`);
check("a role is taken back only once giving it is done", given && !early);
check("the reaction role templates give and take back the role, for that message and emoji only, and never to the bot", JSON.stringify(roles) === JSON.stringify(["PUT /guilds/g1/members/222/roles/888000888000888001 Reaction%20role", "DELETE /guilds/g1/members/222/roles/888000888000888001 Reaction%20role"]), roles);
check("reactionRemoved: the person's name in the server is asked from Discord", l.includes("reactionRemoved: pat Patty (raids) 👍 777000777000777001"), l);
check("the bot's own reactions start nothing", l.filter((x) => x.startsWith("reaction:")).length === 2, l);
check("edited: a person's edit only, with its words", JSON.stringify(l.filter((x) => x.startsWith("edited:"))) === '["edited: sam wrote fixed my typo, first fixed, 3 words"]', l);
check("roleGiven once for each role, roleTaken, and not for the bot's own", JSON.stringify(l.filter((x) => x.startsWith("role")).sort()) === '["roleGiven: 222 pat got r1","roleGiven: 222 pat got r2","roleTaken: 222 lost r3"]', l);
check("a boost is its own event, not a message", JSON.stringify(l.filter((x) => x.startsWith("boost"))) === '["boost: sam"]' && !l.includes("message: "), l);
check("$message in a message event is the whole message", l.includes("message: good morning all"), l);
check("$displayName works in direct messages and when someone joins", a("dm1")?.data.content === "Hi Sam" && l.includes("join: Lee"), [a("dm1"), l]);
check("a mistake in an event is for the bot maker, not the channel", out.includes("the join event stopped with a mistake") && !l.some((x) => x.includes("went wrong")), l);

p.kill();
wss.close();
rest.close();
if (failed) console.log("--- bot output:\n" + out);
console.log(`${count - failed} of ${count} passed`);
await wait(200);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
