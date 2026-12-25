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

**Status:** 0.1.2, for Najova 1.0.0-wb.4 and newer Workbench builds: `njim i ext discord` installs it.

Discord.naja 0.1 needs the Najova Workbench Build (`njim channel wb`) until the functions it uses reach the Release Candidate.

## Start a bot

```
njim init --focused(discord)
```

This switches Discord.naja on in `config.NAIL`, so every file in the project can use it with no `$use` line, and makes a starter bot. Put the bot's token in `DISCORD_TOKEN` and run `naja run`.

New to this? [Your first Discord bot](https://docs.najova.com/guides/first-bot.naja) goes from nothing to a bot that answers, and [Coming from BDFD](https://docs.najova.com/guides/from-bdfd.naja) shows what changes if you know Bot Designer for Discord.

## Where commands go

| Folder | First line | Runs when |
|---|---|---|
| `slash/` or `commands/` | `$slash[name;about]` | someone uses `/name` |
| `prefix/` or `commands/` | `$prefix[name]` | someone writes `!name` (the prefix is set in `config.NAIL`) |
| `buttons/` | `$buttonPress[id]` | someone presses a button made with `$addButton` |
| `menus/` | `$menuPick[id]` | someone picks from a menu made with `$addMenu` |
| `forms/` | `$formSent[id]` | someone sends a form shown with `$showForm` |
| `events/` | `$event[join]` | something happens in the server (see Events) |

A file can also be in a folder inside these, like `commands/fun/joke.naja`. Its name ends in `.naja`, in small letters.

`$option`, `$choice` and `$alias` lines go right under the first line, above the command's code. One written lower down isn't used, and the bot says so when it starts. When two files make the same command, the first one stays and the bot names the other.

## Events

| First line | Runs when |
|---|---|
| `$event[join]`, `$event[leave]` | someone joins or leaves the server |
| `$event[message]` | someone writes a message (`$message` is what they wrote) |
| `$event[edited]` | someone edits their message (`$message` is the new text) |
| `$event[deleted]` | a message is deleted |
| `$event[reaction]`, `$event[reactionRemoved]` | someone adds or takes back a reaction (`$emoji`, `$messageID`) |
| `$event[roleGiven]`, `$event[roleTaken]` | someone gets or loses a role, once for each role (`$authorID` is the member, `$roleID` the role) |
| `$event[boost]` | someone boosts the server |
| `$event[ready]` | the bot comes online |

What the bot does itself starts no events, so a bot can't answer itself forever. The two role events need the View Audit Log permission. Boosts are seen when the server's settings post a message for them.

Discord doesn't say who was affected by some bigger changes, so these start no event: a moderator clearing every reaction from a message, many messages deleted together, and a role being deleted.

## Changing a message

`$editMessage` on a line of its own in a button's, menu's or form's file changes the message the button is on. The rest of the file says what it becomes, and what the file leaves out goes away.

```
$buttonPress[page]
$editMessage
$embedTitle[Page $picked]
$if[$number[$picked] > 1]
  $addButton[Back;page:$sum[$picked;-1]]
$endif
$addButton[Next;page:$sum[$picked;1]]
```

A button's ID can carry a value after a `:`. The button `page:2` runs the `$buttonPress[page]` file, and `$picked` gives `2` there. It is text, so write `$number[$picked]` to compare it with a number.

- `$editMessage[channelID;messageID]` changes a message the bot sent before, from any command.
- `$editMessage[channelID;messageID;words]` changes only its words and leaves its embeds and buttons.
- A check that stops the file, like `$onlyIf`, tells only the person who pressed and leaves the message as it was.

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
- **What was sent:** `$option`, `$message`, `$word`, `$wordCount`, `$mention`, `$picked`, `$field`, `$emoji`, `$roleID`
- **The answer:** `$say`, `$hidden`, `$embedTitle`, `$embedText`, `$embedColour`, `$embedFooter`, `$embedImage`, `$embedThumbnail`, `$embedField`, `$embedAuthor`, `$embedTime`, `$embedLink`, `$nextEmbed`, `$addButton`, `$addLinkButton`, `$addMenu`, `$menuOption`, `$showForm`, `$formField`, `$addPoll`, `$pollAnswer`, `$sendTo`, `$dm`, `$deleteAfter`, `$react`
- **Checks:** `$onlyIf`, `$onlyAdmin`, `$onlyPerms`, `$onlyIn`, `$onlyServer`, `$cooldown[24h]`, `$serverCooldown[5m]`, `$stop`. A cooldown is a number of seconds, or a number with `s`, `m`, `h` or `d`; one of a minute or more is kept when the bot restarts.
- **Members:** `$giveRole`, `$takeRole`, `$kick`, `$ban`, `$unban`, `$timeout`
- **Moderation:** `$warn`, `$warnings`, `$clearWarnings`, `$modLog` (below)
- **Messages:** `$sendMessage`, `$editMessage`, `$deleteMessage`, `$clearMessages`, `$pin`
- **Variables:** `$getVar`, `$setVar`, `$getUserVar`, `$setUserVar`, `$getMemberVar`, `$setMemberVar` (a user in one server), `$getServerVar`, `$setServerVar`, `$resetUserVar`
- **For packages:** `$varDefault`, `$botSetting`, `$botPrefix`

## Moderation

Warnings kept per member, an automatic timeout after so many, and a log channel. `$warn[userID;reason]` warns someone and gives how many warnings they have now, `$warnings` or `$warnings[userID]` counts them, `$clearWarnings[userID]` clears them and `$modLog[words]` writes a line in the log channel.

`$clearMessages[count;userID;reason]` deletes the last messages in the channel, up to 100, and gives how many went. With a user ID it deletes only that person's. Pinned messages stay, and so do those older than two weeks, which Discord doesn't let bots delete together. In a button's file, the message with the button stays too. The bot needs the Manage Messages and Read Message History permissions.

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

- **Slash commands:** `/warn`, `/warnings` (only the moderator sees the list), `/clearwarnings`, `/timeout`, `/kick`, `/ban`, `/ping`, `/userinfo`, `/clear`, `/poll`
- **Events:** a welcome message, a goodbye message, the bot's status when it starts, and two for reaction roles (one gives the role, one takes it back)
- **Other:** a `!ping` prefix command, a button that says thanks

The moderation commands need the Timeout Members (or Kick Members, Ban Members, Manage Messages) permission, and reaction roles need Manage Roles.

## In Najova IDE

Discord.naja adds a **Discord** menu to Najova IDE's top bar when it is installed: Add template, Initialize project (the same as `njim init --focused(discord)`, run in the IDE's Terminal), the Bot panel, Bot settings, Start the bot, and these docs.

If a command stops with a mistake, the person who used it gets "Something went wrong in this command." and the mistake is printed for you. The bot stays online.

## Tests

`check/` holds the tests (a fake Discord gateway and API); they are not part of the extension. They use the `naja` on your PATH, or the one `NAJA` names (it has to be a Workbench Build).

```
cd check && npm install
node gateway-tests.mjs
node bot-tests.mjs
node answer-tests.mjs
node templates.mjs
```

Licensed under Apache-2.0: see LICENSE.
