// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// Every template in templates/ (what Najova IDE's Discord > Add template copies into a project) loads in a bot:
// a project gets all of them in the folders the IDE puts them in, and a fake Discord sees the bot come online with
// all of its commands put on the test server.
//   NAJA=<a Workbench naja.exe> node check/templates.mjs
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ext = path.resolve(here, "..");
const naja = process.env.NAJA || "naja";

let put = null;
const rest = http.createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d));
	req.on("end", () => {
		if (req.method === "PUT" && /\/commands$/.test(req.url)) put = JSON.parse(body);
		res.writeHead(200, { "content-type": "application/json" });
		res.end(req.method === "PUT" ? body : "{}");
	});
});
await new Promise((r) => rest.listen(0, "127.0.0.1", r));
const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await new Promise((r) => wss.on("listening", r));
wss.on("connection", (ws) => {
	ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 1500 } }));
	ws.on("message", (m) => {
		const msg = JSON.parse(m);
		if (msg.op === 1) ws.send(JSON.stringify({ op: 11 }));
		if (msg.op === 2) ws.send(JSON.stringify({ op: 0, t: "READY", s: 1, d: { v: 10, session_id: "s1", resume_gateway_url: `ws://127.0.0.1:${wss.address().port}`, user: { id: "999", username: "TestBot", bot: true }, application: { id: "555" }, guilds: [{ id: "g1", unavailable: true }] } }));
	});
});

// The IDE's default folder for each group: Slash command > slash/, Event > events/, Other by its first line.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnaja-templates-"));
const mod = path.join(dir, "modules", "discord");
fs.mkdirSync(mod, { recursive: true });
for (const f of ["main.naja", "extension.nail", "core"]) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
const folderOf = { "$slash[": "slash", "$prefix[": "prefix", "$event[": "events", "$buttonPress[": "buttons", "$menuPick[": "menus", "$formSent[": "forms" };
let slash = 0, prefix = 0, files = 0;
for (const group of fs.readdirSync(path.join(ext, "templates"))) {
	for (const f of fs.readdirSync(path.join(ext, "templates", group))) {
		const text = fs.readFileSync(path.join(ext, "templates", group, f), "utf8");
		const head = Object.keys(folderOf).find((k) => text.startsWith(k));
		if (!head) { console.log(`FAIL templates/${group}/${f} does not start with what runs it`); process.exit(1); }
		fs.mkdirSync(path.join(dir, folderOf[head]), { recursive: true });
		fs.writeFileSync(path.join(dir, folderOf[head], f), text);
		if (head === "$slash[") slash++;
		if (head === "$prefix[") prefix++;
		files++;
	}
}
fs.writeFileSync(path.join(dir, "config.NAIL"), 'name: "templates"\nmain: "main.naja"\nextensions:\n  discord: on\n');
fs.writeFileSync(path.join(dir, "main.naja"), "$botStart[$env[DISCORD_TOKEN];g1]\n$after[2]\n  $exit\n$endafter\n");

const out = await new Promise((resolve) => {
	const p = spawn(naja, ["run", "main.naja"], { cwd: dir, env: { ...process.env, DISCORD_TOKEN: "test-token", DISCORD_NAJA_GATEWAY: `ws://127.0.0.1:${wss.address().port}`, DISCORD_NAJA_API: `http://127.0.0.1:${rest.address().port}` } });
	let text = "";
	p.stdout.on("data", (d) => (text += d));
	p.stderr.on("data", (d) => (text += d));
	const kill = setTimeout(() => p.kill(), 15000);
	p.on("close", () => { clearTimeout(kill); resolve(text); });
});
let failed = 0;
const check = (what, ok, more = "") => { console.log((ok ? "ok   " : "FAIL ") + what + (ok ? "" : " " + more)); if (!ok) failed++; };
check(`all ${files} templates load (${slash} slash, ${prefix} prefix)`, out.includes(`TestBot is online with ${slash} slash and ${prefix} prefix commands`), "\n" + out.trim().split("\n").slice(-8).join("\n"));
check("no template stops with a mistake", !/mistake|\[N[0-9]{4}\]/i.test(out), "\n" + out);
check("the slash templates go on the test server", put && put.length === slash, JSON.stringify(put && put.map((c) => c.name)));
console.log(failed ? `${failed} failed` : "all passed");
rest.close();
wss.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
