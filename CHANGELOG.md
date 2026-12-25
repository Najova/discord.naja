## 0.1.2

- `$cooldown` and `$serverCooldown` take times like `30s`, `5m`, `24h`, `1d` and `1h 30m`. A plain number is still seconds.
- `$timeout` and `$deleteAfter` take the same times: `$timeout[userID;10m]`, `$deleteAfter[5s]`.
- Cooldowns of a minute or more are kept when the bot restarts. Before, a restart ended them, so a daily command could be used again.
- The message for a cooldown says what is left in minutes, hours or days when it is long. Before, it was always in seconds.

## 0.1.1

Needed for Najova 1.0.0-wb.4 and newer: 0.1.0 stops there before the bot logs in. Get it with `njim update --extension(discord)`.

- Asks for the rights it uses: the network, saving the bot's data in the project, the `DISCORD_` settings (your bot's token among them), and stopping the bot when the token is wrong.
- Lists what it adds to your install, which njim shows before it installs: functions, blocks, its menu and Bot tab in the IDE, templates, settings, and its kind of project in `njim init`.
- `$botName` and `$botID` give nil, and `$uptime` gives 0, until the bot is online. Before, the first two stopped with a mistake.
- `$editMessage` on its own in a button's, menu's or form's file changes the message it is on: page buttons, "claimed" buttons and the like. `$editMessage[channelID;messageID]` takes embeds and buttons too, not only words.
- A button's ID can carry a value: `page:2` runs `$buttonPress[page]`, and `$picked` gives `2`.
- New: `$clearMessages` deletes the last messages in a channel, and gives how many.
- New: `$addPoll` and `$pollAnswer` send Discord's own polls.
- New events: `edited`, `reactionRemoved`, `roleGiven`, `roleTaken` (with `$roleID`) and `boost`.
- New templates: `/clear`, `/poll` and reaction roles.
- `$message`, `$word` and `$wordCount` work in `$event[message]` files. Before, they were empty there.
- `$displayName` works in direct messages and when someone joins. Before, it stopped with a mistake.
- `$username`, `$displayName` and `$avatar` work in events where Discord sends only an ID, like a reaction.
- In events, `$displayName` is the person's name in that server.
- A slow answer from Discord no longer holds up the bot's other commands, and a busy channel no longer slows down the others.
- When Discord refuses an answer, the person is told that something went wrong. Before, they got nothing.
- Reactions in direct messages start events too.
- A reaction someone puts on and takes off quickly is handled in that order, so a reaction role can't stay behind.
- The bot's own messages and reactions no longer start events.
- A mistake in a command that uses `$sendTo` or `$dm` is told only to the person who used it, and one in an event is only printed for you.

## 0.1.0 (21 December 2026)

A new Discord.naja, written for Najova 1.0. It needs a Workbench Build of Najova (`njim channel wb`).

- Each command is a file of its own: slash commands in `slash/`, prefix commands in `prefix/`, and buttons, menus, forms and events in folders of their own. The first line says what starts it, and the answer is sent when the file ends.
- `njim init --focused(discord)` makes a bot's project with a starter bot and a menu to add commands.
- Discord.naja is switched on for the whole project in `config.NAIL`: no `$use` line to write, and nothing else to install.
- Moderation is built in: `$warn`, `$warnings`, `$clearWarnings` and timeouts, with a log channel set in `config.NAIL`.
- Saved values for a person, a member, a server or the whole bot, with first values set in `config.NAIL`.
- Checks that stop a command and say why: `$onlyIf`, `$onlyAdmin`, `$onlyPerms`, `$onlyIn`, `$onlyServer` and `$cooldown`.
- The bot reconnects by itself, and waits when Discord asks it to slow down.
