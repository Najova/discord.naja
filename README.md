# Discord.naja

Discord bots written in Najova. Each command is its own file: the first line says what starts it, the lines under it say what the bot does, and the answer is sent when the file ends.

```
$slash[give;Give coins to a member]
$option[member;user;Who gets them]
$option[amount;whole;How many]
$onlyIf[$option[amount] > 0;You can only give more than 0 coins.]
$setUserVar[coins;$getUserVar[coins;$option[member]] + $option[amount];$option[member]]
$embedTitle[Coins sent]
$embedText[<@$option[member]> got $option[amount] coins from $username.]
```

**Status:** 0.1 is being tested and is not in `njim` yet. Until it is released, `njim` still gives you 0.0.7, which works differently from this page.

Discord.naja 0.1 needs the Najova Workbench Build (`njim channel wb`) until the functions it uses reach the Release Candidate.

## Start a bot

```
njim init --focused(discord)
```

This switches Discord.naja on in `config.NAIL`, so every file in the project can use it with no `$use` line, and makes a starter bot. Put the bot's token in `DISCORD_TOKEN` and run `naja run`.

## Where commands go

| Folder | First line | Runs when |
|---|---|---|
| `slash/` or `commands/` | `$slash[name;about]` | someone uses `/name` |
| `prefix/` or `commands/` | `$prefix[name]` | someone writes `!name` (the prefix is set in `config.NAIL`) |
| `buttons/` | `$buttonPress[id]` | someone presses a button made with `$addButton` |
| `menus/` | `$menuPick[id]` | someone picks from a menu made with `$addMenu` |
| `forms/` | `$formSent[id]` | someone sends a form shown with `$showForm` |
| `events/` | `$event[join]` | join, leave, reaction, message, deleted or ready |

A file can also be in a folder inside these, like `commands/fun/joke.naja`. Its name ends in `.naja`, in small letters.

`$option`, `$choice` and `$alias` lines go right under the first line, above the command's code. One written lower down isn't used, and the bot says so when it starts. When two files make the same command, the first one stays and the bot names the other.

## Settings in config.NAIL

```
extensions:
  discord: on
discord:
  prefix: "!"
variables:
  coins: 0
```

`variables:` gives each bot variable its first value. Variables are kept in `.discord-naja/vars.json`.

## Functions

- **Slash command settings:** `$option`, `$choice`, `$alias` (prefix commands)
- **The bot:** `$botStart`, `$botStatus`, `$botName`, `$botID`, `$ping`, `$serverCount`, `$uptime`
- **Who and where:** `$authorID`, `$username`, `$displayName`, `$avatar`, `$isBot`, `$serverID`, `$serverName`, `$channelID`, `$channelName`, `$messageID`, `$commandName`
- **What was sent:** `$option`, `$message`, `$word`, `$wordCount`, `$mention`, `$picked`, `$field`, `$emoji`
- **The answer:** `$say`, `$hidden`, `$embedTitle`, `$embedText`, `$embedColour`, `$embedFooter`, `$embedImage`, `$embedThumbnail`, `$embedField`, `$embedAuthor`, `$embedTime`, `$embedLink`, `$nextEmbed`, `$addButton`, `$addLinkButton`, `$addMenu`, `$menuOption`, `$showForm`, `$formField`, `$sendTo`, `$dm`, `$deleteAfter`, `$react`
- **Checks:** `$onlyIf`, `$onlyAdmin`, `$onlyPerms`, `$onlyIn`, `$onlyServer`, `$cooldown`, `$serverCooldown`, `$stop`
- **Members:** `$giveRole`, `$takeRole`, `$kick`, `$ban`, `$unban`, `$timeout`
- **Moderation:** `$warn`, `$warnings`, `$clearWarnings`, `$modLog` (below)
- **Messages:** `$sendMessage`, `$deleteMessage`, `$editMessage`, `$pin`
- **Variables:** `$getVar`, `$setVar`, `$getUserVar`, `$setUserVar`, `$getMemberVar`, `$setMemberVar` (a user in one server), `$getServerVar`, `$setServerVar`, `$resetUserVar`
- **For packages:** `$varDefault`, `$botSetting`, `$botPrefix`

## Moderation

Warnings kept per member, an automatic timeout after so many, and a log channel. `$warn[userID;reason]` warns someone and gives how many warnings they have now, `$warnings` or `$warnings[userID]` counts them, `$clearWarnings[userID]` clears them and `$modLog[words]` writes a line in the log channel.

Settings in config.NAIL:

```
discord:
  moderation:
    log: "123456789012345678"
    timeoutAt: 3
    timeoutMinutes: 60
```

- `log`: a channel ID where warnings and timeouts are written (empty: no log)
- `timeoutAt`: warnings before an automatic timeout (0: never)
- `timeoutMinutes`: how long that timeout lasts

## Templates

Ready-made command and event files to start from, in `templates/`. In Najova IDE, **Discord > Add template** asks what kind (Slash command, Event or Other), which one, and where it goes (its kind's folder at first, like `slash/warn.naja`), then opens the new file. Without the IDE, copy a file from `templates/` into your project.

- **Slash commands:** `/warn`, `/warnings` (only the moderator sees the list), `/clearwarnings`, `/timeout`, `/kick`, `/ban`, `/ping`, `/userinfo`
- **Events:** a welcome message, a goodbye message, the bot's status when it starts
- **Other:** a `!ping` prefix command, a button that says thanks

The moderation commands need the Timeout Members (or Kick Members, Ban Members) permission.

## In Najova IDE

Discord.naja adds a **Discord** menu to Najova IDE's top bar when it is installed: Add template, Initialize project (the same as `njim init --focused(discord)`, run in the IDE's Terminal), the Bot panel, Bot settings, Start the bot, and these docs.

If a command stops with a mistake, the person who used it gets "Something went wrong in this command." and the mistake is printed for you. The bot stays online.

## Tests

`check/` holds the tests (a fake Discord gateway and API); they are not part of the extension. They use the `naja` on your PATH, or the one `NAJA` names (it has to be a Workbench Build).

```
cd check && npm install
node gateway-tests.mjs
node bot-tests.mjs
node templates.mjs
```

Licensed under Apache-2.0: see LICENSE.
