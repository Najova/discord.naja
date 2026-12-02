// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// discord's check, on the Construct app's mock gateway (no network, never real Discord):
//  - bot: runs check/bot.naja with Najova, plays check/play.json, compares with check/expected.txt;
//  - convert: converts check/convert/starter.construct (the Construct app's Starter bot) with convert/convert.mjs in a
//    scratch folder, runs the bot it wrote, plays check/convert/play.json, compares with check/convert/expected.txt.
//   node check/run.mjs [--write]        (Najova from NAJOVA_EXE, else naja on the PATH)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.dirname(here);
const exe = process.env.NAJOVA_EXE || process.env.CONSTRUCT_EXE || 'naja';
const mock = process.env.CONSTRUCT_DISCORD_MOCK || path.join(ext, 'sim', 'mock-gateway.mjs'); // the copy that ships with the extension
const write = process.argv.includes('--write');

function runBot(bot, play, scratch) {
  const out = spawnSync(exe, ['run', bot, '--allow', ...(process.env.CHECK_SAFE ? ['--safe'] : [])], {
    encoding: 'utf8', timeout: 30000, cwd: scratch,
    env: { ...process.env, DISCORD_TOKEN: 'mock-token', NAJOVA_HOME: scratch, CONSTRUCT_DISCORD_MOCK: mock, CONSTRUCT_DISCORD_PLAY: play, CONSTRUCT_DISCORD_DATA: path.join(scratch, 'vars.json') },
  });
  return `exit ${out.status}\n${out.stdout}${out.stderr}`.replace(/\r\n/g, '\n').trimEnd() + '\n';
}

function compare(name, got, file) {
  if (write) { fs.writeFileSync(file, got); console.log(`${name}:\n${got}`); return true; }
  const want = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
  if (got === want) { console.log(`ok   ${name}`); return true; }
  console.log(`FAIL ${name}\n--- want\n${want}--- got\n${got}`);
  return false;
}

let ok = true;
{
  // packages rework: a package switched on in config.NAIL adds the names its "adds" lists to discord,
  // so $use[discord] alone gives them; a name added twice, or one discord already has, stops the run with both named
  const sc = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-switch-'));
  const mod = path.join(sc, 'modules', 'discord');
  for (const f of ['extension.json', 'main.naja', 'helper.mjs', 'runtime']) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
  const pkg = (name, adds, body) => {
    fs.mkdirSync(path.join(mod, 'packages', name), { recursive: true });
    fs.writeFileSync(path.join(mod, 'packages', name, 'extension.json'), JSON.stringify({ id: `discord/${name}`, name, version: '0.0.1', entry: 'main.naja', adds, requires: { 'discord': '>=0.0.7' } }));
    fs.writeFileSync(path.join(mod, 'packages', name, 'main.naja'), body);
  };
  pkg('greet', ['hello', 'block_cheer'], '$-- greet\n$function[hello;who]\n  $return[Hello $get[who]]\n$endfunction\n$function[block_cheer;args;heads;body]\n  $print[cheer for $item[$get[args];1]]\n$endfunction\n$function[inner]\n  $return[inside]\n$endfunction\n');
  pkg('twin', ['hello'], '$function[hello;who]\n  $return[Hi $get[who]]\n$endfunction\n');
  pkg('pinger', ['ping'], '$function[ping]\n  $return[0]\n$endfunction\n');
  pkg('liar', ['missing'], '$function[other]\n  $return[0]\n$endfunction\n');
  fs.writeFileSync(path.join(sc, 'bot.naja'), '$use[discord]\n$print[$hello[Ana]]\n$print[$call[greet.inner]]\n$cheer[team]\n$endcheer\n');
  let got = '';
  for (const on of [['greet'], ['greet', 'twin'], ['pinger'], ['liar'], []]) {
    fs.writeFileSync(path.join(sc, 'config.NAIL'), 'extensions:\n  discord:\n    packages:\n' + on.map((p) => '      ' + p + ': on\n').join(''));
    const out = spawnSync(exe, ['run', path.join(sc, 'bot.naja'), '--allow'], { encoding: 'utf8', timeout: 30000, cwd: sc, env: { ...process.env, NAJOVA_HOME: sc } });
    got += `== on: ${on.join(', ') || 'none'}\nexit ${out.status}\n${out.stdout}${out.stderr}`.replace(/\r\n/g, '\n').split(sc).join('<scratch>');
    // najova check (the IDE's mistakes) knows the names a switched-on package adds
    const chk = spawnSync(exe, ['check', path.join(sc, 'bot.naja')], { encoding: 'utf8', timeout: 30000, cwd: sc, env: { ...process.env, NAJOVA_HOME: sc } });
    got += `check exit ${chk.status}\n${chk.stdout}${chk.stderr}`.replace(/\r\n/g, '\n').split(sc).join('<scratch>');
  }
  ok = compare('discord packages switched on', got.trimEnd() + '\n', path.join(here, 'switch-expected.txt')) && ok;
  fs.rmSync(sc, { recursive: true, force: true });
}
{
  // sharding: DISCORD_SHARDS=2 starts two shards; a wrong value stops the start with a plain error
  let got = '';
  for (const v of ['2', 'lots']) {
    const sc = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-shards-'));
    process.env.DISCORD_SHARDS = v;
    got += `== DISCORD_SHARDS=${v}\n${runBot(path.join(here, 'shards.naja'), path.join(here, 'shards-play.json'), sc)}`;
    delete process.env.DISCORD_SHARDS;
    fs.rmSync(sc, { recursive: true, force: true });
  }
  ok = compare('discord sharding', got, path.join(here, 'shards-expected.txt')) && ok;
}
{
  // 0.0.5 short style: blocks, $reply, $onlyIf, member variables (a /give command as moved)
  const sc = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-short-'));
  ok = compare('discord short style', runBot(path.join(here, 'short.naja'), path.join(here, 'short-play.json'), sc), path.join(here, 'short-expected.txt')) && ok;
  fs.rmSync(sc, { recursive: true, force: true });
}
{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-construct-'));
  ok = compare('discord', runBot(path.join(here, 'bot.naja'), path.join(here, 'play.json'), scratch), path.join(here, 'expected.txt')) && ok;
  fs.rmSync(scratch, { recursive: true, force: true });
}
{
  // The converted bot finds $use[discord] in modules/ beside it: a copy of the extension (the mock needs no discord.js).
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-convert-'));
  const mod = path.join(scratch, 'modules', 'discord');
  for (const f of ['extension.json', 'main.naja', 'helper.mjs', 'runtime']) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
  fs.copyFileSync(path.join(here, 'convert', 'starter.construct'), path.join(scratch, 'Starter bot.construct'));
  const conv = spawnSync(process.execPath, [path.join(ext, 'convert', 'convert.mjs'), path.join(scratch, 'Starter bot.construct'), '--yes'], { encoding: 'utf8', cwd: scratch });
  let got = `convert exit ${conv.status}\n${conv.stdout.replace(/\r\n/g, '\n').split(scratch).join('<scratch>').replace(/<scratch>\//g, '<scratch>\\')}${conv.stderr}`;
  got += `backup kept: ${fs.existsSync(path.join(scratch, 'Starter bot.construct.bak'))}\n`;
  if (conv.status === 0) got += runBot(path.join(scratch, 'starter-bot.naja'), path.join(here, 'convert', 'play.json'), scratch);
  ok = compare('discord convert', got, path.join(here, 'convert', 'expected.txt')) && ok;
  fs.rmSync(scratch, { recursive: true, force: true });
}
{
  // The same bot moved as a project in folders (Construct 0.0.7's Move this bot): the same replies, one file per script.
  const { botFromProject, convertProject, writeProject } = await import('../convert/convert.mjs');
  const scratch = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discord-moved-')), 'bot');
  const result = convertProject(botFromProject(JSON.parse(fs.readFileSync(path.join(here, 'convert', 'starter.construct'), 'utf8'))));
  writeProject(result, scratch);
  let refused = false;
  try { writeProject(result, scratch); } catch { refused = true; }
  const mod = path.join(scratch, 'modules', 'discord');
  for (const f of ['extension.json', 'main.naja', 'helper.mjs', 'runtime']) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
  // Najova IDE gives the bot its test server; commands register in file order, not script order
  process.env.DISCORD_SERVER = result.settings.extensions['discord'].server || '900000000000000001';
  const sorted = (l) => (l.startsWith('registered: ') ? `registered: ${l.slice(12).split(' ').sort().join(' ')}` : l);
  const moved = runBot(path.join(scratch, 'index.naja'), path.join(here, 'convert', 'play.json'), scratch).split('\n').map(sorted);
  delete process.env.DISCORD_SERVER;
  const single = fs.readFileSync(path.join(here, 'convert', 'expected.txt'), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const want = single.slice(single.findIndex((l) => l === 'exit 0')).map(sorted);
  const differ = want.filter((l, i) => l !== moved[i]);
  const states = result.report.map((r) => r.state);
  if (differ.length || moved.length !== want.length || !refused || states.length !== 9 || states.includes('fix')) {
    console.log(`FAIL discord moved project\nrefused twice: ${refused}, states: ${states}\n--- want\n${want.join('\n')}\n--- got\n${moved.join('\n')}`);
    ok = false;
  } else console.log('ok   discord moved project');
  fs.rmSync(path.dirname(scratch), { recursive: true, force: true });
}
// The xp package comes from discord.naja-packages (DISCORD_NAJA_PACKAGES, else that folder beside this one).
const pkgs = process.env.DISCORD_NAJA_PACKAGES || path.resolve(ext, '..', 'discord.naja-packages');
if (!fs.existsSync(path.join(pkgs, 'xp'))) console.log(`skip project (no discord.naja-packages at ${pkgs})`);
else {
  // A new project from ide/project, as Najova IDE makes one: one registration for all files, a package in packages/ used by a
  // slash file without $use, and an old-style file that names its command in Ready.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-project-'));
  fs.cpSync(path.join(ext, 'ide/project'), scratch, { recursive: true });
  const mod = path.join(scratch, 'modules', 'discord');
  for (const f of ['extension.json', 'main.naja', 'helper.mjs', 'runtime']) fs.cpSync(path.join(ext, f), path.join(mod, f), { recursive: true });
  fs.cpSync(path.join(pkgs, 'xp'), path.join(scratch, 'packages/xp'), { recursive: true });
  fs.writeFileSync(path.join(scratch, 'slash', 'level.naja'), ['$use[discord]', '$call[xp.rankCommand]', '$call[discord.slash;level;Your level]', '$on[discord.Slash;cmd]', '  $if[$get[cmd.name] == "level"]', '    $let[stats;$call[xp.stats;$get[cmd]]]', '    $call[discord.reply;$get[cmd];Level $get[stats.level]]', '  $endif', '$endon'].join('\n') + '\n');
  fs.writeFileSync(path.join(scratch, 'slash', 'old.naja'), ['$use[discord]', '$on[discord.Ready;bot]', '  $call[discord.slash;old;Named when ready]', '$endon'].join('\n') + '\n');
  const index = path.join(scratch, 'index.naja');
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('$use[slash/hello]', '$use[slash/hello]\n$use[slash/level]\n$use[slash/old]'));
  const play = path.join(scratch, 'play.json');
  fs.writeFileSync(play, JSON.stringify([{ slash: 'hello' }, { message: '!ping' }, { slash: 'level' }]));
  const got = runBot(index, play, scratch);
  const registered = got.split('\n').filter((l) => /slash commands? registered/.test(l)).length;
  const good = registered === 1 && /4 slash commands registered/.test(got) && /Hello, alice!/.test(got) && /Pong! \d+ ms/.test(got) && /Level 0/.test(got) && /is online\./.test(got) && /registered: .*\/old\(\)/.test(got) && /^exit 0/.test(got);
  console.log(good ? 'ok   discord new project' : `FAIL discord new project\n${got}`);
  ok = good && ok;
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
