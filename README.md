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
- **Messages:** `$sendMessage`, `$deleteMessage`, `$editMessage`, `$pin`
- **Variables:** `$getVar`, `$setVar`, `$getUserVar`, `$setUserVar`, `$getMemberVar`, `$setMemberVar` (a user in one server), `$getServerVar`, `$setServerVar`, `$resetUserVar`
- **For packages:** `$varDefault`, `$botSetting`, `$botPrefix`

If a command stops with a mistake, the person who used it gets "Something went wrong in this command." and the mistake is printed for you. The bot stays online.

## Tests

`check/` holds the tests (a fake Discord gateway and API); they are not part of the extension.

```
cd check && npm install
node gateway-tests.mjs
node bot-tests.mjs
```

Licensed under Apache-2.0: see LICENSE.
