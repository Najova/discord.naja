# Discord.naja

Discord bots in Najova (`.naja`). In the Najova IDE: paste the bot's token in the **Bot** tab, make a script from the **Discord bot** template (New script), then **Start bot**. From a terminal: `naja run bot.naja` with the token in `DISCORD_TOKEN`. The first run asks to allow what it needs (network, Node).

**The short style (0.0.5):** each command is a block, and inside it the names work as they did in the Construct app. Every function is listed under **Functions in discord** below.

```
$use[discord]
$slash[daily;Get 10 coins]
  $setMemberVar[coins;$getMemberVar[coins] + 10]
  $reply[$username now has $getMemberVar[coins] coins.]
$endslash

$slash[give;Give coins to another member]
  $slashOption[member;user;Who gets the coins]
  $slashOption[amount;whole;How many]
  $onlyIf[$option[amount] > 0;Give at least 1 coin.]
  $onlyIf[$option[member] != $authorID;You can't give coins to yourself.]
  $if[$getMemberVar[coins] >= $option[amount]]
    $setMemberVar[coins;$getMemberVar[coins] - $option[amount]]
    $setMemberVar[coins;$getMemberVar[coins;$option[member]] + $option[amount];$option[member]]
    $reply[$userMention gave $option[amount] coins to $userMention[$option[member]].]
  $else
    $reply[You only have $getMemberVar[coins] coins.]
    $ephemeral
  $endif
$endslash

$prefix[hi]
  $prefixAlias[hello]
  $reply[Hello $username, welcome to $serverName!]
$endprefix

$event[join]
  $print[$username joined]
$endevent

$start[$env[DISCORD_TOKEN]]
```

- **Blocks:** `$slash[name;description]` with `$slashOption[name;type;what it is for;optional]` lines at its top (types text, whole, number, yesno, user, channel, role); `$prefix[name]` with `$prefixAlias[other]` lines; `$event[name]` for ready, message, join, leave, reaction and button.
- **In a block:** what `$reply` says is sent once, when the block ends; `$ephemeral` makes it private; `$onlyIf[condition;message]` stops the block when the condition does not hold. `$option`, `$username`, `$authorID`, `$message`, `$argCount`, `$customID`, `$emoji` and the others tell about the event.
- **Variables:** `$getMemberVar` / `$setMemberVar` (a person in this server), `$getUserVar` / `$setUserVar` (a person anywhere), `$getServerVar` / `$setServerVar`, `$getGlobalVar` / `$setGlobalVar`. An unset one is 0.

**The long style** (from 0.0.1) keeps working beside it:

```
$use[discord]
$call[discord.slash;give;Give coins to a member;member:user;amount:whole?]
$on[discord.Slash;cmd]
  $if[$get[cmd.name] == "give"]
    $call[discord.reply;$get[cmd];$table[content;Done!;private;true]]
  $endif
$endon
$call[discord.start;$env[DISCORD_TOKEN]]
```

- **Events:** `Ready` (bot), `Message` (text, command, args, user, server, channel, mentions), `Slash` (name, options), `Button` (id), `Join`, `Leave`, `Reaction` (emoji). Each event's table can be passed back as "where" (`$get[cmd]`); it is good for 15 minutes.
- **Calls:** start (token; options table: prefix, server, intents, status, activity), stop, slash (name; description; options as `name:type` with `?` when it may be left out; types text, whole, number, yesno, user, channel, role), reply, send (a channel id or a where), dm, react, deleteMessage, addRole / removeRole / setNick (where; user id; role or nick), user (id; where), getVar (scope user, member, server or global; name; where; what to give back when it was never set, "" if left out: say 0 for a count) / setVar (scope; name; value; where), ping, shards (one table per shard: id, state, ping, servers), embed (title; description; colour: a name like purple, or #9b59b6; gives a whole message, or put it in a message's embed), button (label; id; style blue/grey/green/red, or a link).
- **Messages:** text, or `$table[content;...;embed;$table[title;...];buttons;$list[...];files;$list[...];private;true]`. `files` are files in the bot's folder (pictures from the canvas package, say).
- **Commands in many files:** name a slash command at the top of any file; start registers them all at once. Called later (in Ready, say), they still go out together in one registration.
- **0.0.2:** can (where; permission like ModerateMembers; person), timeout (where; person; minutes, 0 ends it; reason), part (a package's Node part, used by packages).

## Sharding

Discord makes a bot in 2,500 servers or more split its connection into shards. The bot runs every shard itself: commands, events and variables work as before. DISCORD_SHARDS (the Sharding page on Home in Najova IDE, or `shards` in start's options) is `auto` (the default: Discord says how many) or a number from 1 to 64. `$call[discord.shards]` lists the shards; an event's server table has its `shard`.

## A project in folders

New project in the Najova IDE makes this layout (from `ide/project`); the bot starts from `index.naja`:

```
index.naja     $use[discord], one $use line per script below (the IDE keeps these), then discord.start
slash/         slash commands; a file may hold several
prefix/        prefix commands
events/        Ready, Join, Leave, Reaction, Button, Message
modules/       scripts you share: $use[tools]
packages/      packages for the whole bot: every file knows them by name, without $use
```

## Packages

Extra parts for a bot. Switch one on for your project on the **Packages** page in Najova IDE (Home > Packages): what it
adds then works with `$use[discord]` alone, and its settings are on that page too. The IDE keeps the switch in the
project's `config.NAIL`, so the bot runs the same way on Nylon Hosting:

```
extensions:
  discord:
    packages:
      xp: true
```

The packages live in their own repository, [discord.naja-packages](https://github.com/Najova/discord.naja-packages).

| Package | Adds |
|---|---|
| `xp` | XP and levels from chatting, level-up messages, role rewards, /rank: `$xpOf`, `$level`, `$xpStats`, `$giveXp`, `$levelReward` |
| `moderation` | /warn, /warnings, /timeout, /clearwarnings for moderators, a log channel: `$warnMember`, `$warningsOf`, `$clearWarnings`, `$timeoutMember`, `$modLog` |
| `canvas` | Welcome and rank cards as pictures: `$welcomeCard`, `$rankCard` (needs `npm install` in its folder) |
| `nhs` | For bots on Nylon Hosting: `$nhsHosted`, `$nhsCredits`, `$nhsKeep`, `$nhsRead`, `$nhsLog` |

Two packages that add the same name can't both be on: the run stops and names both. Bots made before 0.0.7, with
`$use[discord/NAME]` and `$call[xp.rankCommand]`, keep working.

### Making a package

A package is a folder in `packages/` with:

- `extension.json`: `"id": "discord/NAME"`, `"name"`, `"title"`, `"version"`, `"entry": "main.naja"`,
  `"requires": { "discord": ">=0.0.7" }`, `"adds": ["myFunction", "block_myblock"]` (the names it puts into
  discord; `block_x` makes a `$x ... $endx` block), and optionally `"ide": { "panel": "ide/panel.json" }`.
- `main.naja`: it starts with `$use[discord]` and makes each name in `adds` with `$function`. A `$-- usage: $name[a;b]`
  line above a function is what the IDE's Functions list and Docs show. Inside a block, `$context` gives the command or
  event (`c.event`), so a function needs no "where" value.
- `ide/panel.json` (optional): `{ "fields": [ { "id", "label", "env", "placeholder", "help" } ] }`, the settings shown in
  its card on the Packages page. The bot gets each one as the env value named by `env` (read it with `$env[NAME]`).
- `README.md`.

A name in `adds` must not be one Discord.naja already has (`$timeout`, `$reply` ...) or one the package's own name takes
(the package `xp` can't add `$xp`): Najova stops with the reason.
- **On Nylon Hosting** bots run with `--safe`: files only inside the bot's folder, and `$fetch` is off (Discord and the packages work as usual).
- **Variables** are kept in `discord-variables.json` next to the bot, in the same form as the Construct app's.

## Bots from the old Construct app

Open a `.construct`, `.const` or `.conca` file in the Najova IDE and pick Convert, or run `node convert/convert.mjs <bot.construct | script.const | script.conca>`. It asks first, keeps a .bak copy, writes `<bot>.naja` and `legacy.naja`, and lists what it could not convert.

## For extension makers

The extension is a folder: `extension.json`, `main.naja` (what `$use[discord]` gives) and `helper.mjs`, a Node program on discord.js (Apache-2.0) that Najova starts and talks to over stdin/stdout, one JSON object a line. It needs Node.js and, once, `npm install` in this folder (the Najova installer does both). `ide/panel.json` is the Bot tab and `ide/templates/` the New script templates. The IDE's Docs list each shared function of `main.naja` (and of each package) with the `$--` lines right above it as its help; a `$-- usage: ...` line there gives how it is written. Give every new shared function such a line (the IDE's tests check it).

**Check:** `node check/run.mjs` (Najova from `NAJOVA_EXE`, else `naja` on the PATH) runs `check/bot.naja` on the Construct app's mock gateway and plays `check/play.json`, then converts the app's Starter bot (`check/convert/`) and plays that too (no network; never real Discord).
