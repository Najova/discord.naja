## 0.1.1

Needed for Najova 1.0.0-wb.4 and newer: 0.1.0 stops there before the bot logs in. Get it with `njim update --extension(discord)`.

- Asks for the rights it uses: the network, saving the bot's data in the project, the `DISCORD_` settings (your bot's token among them), and stopping the bot when the token is wrong.
- `$botName` and `$botID` give nil, and `$uptime` gives 0, until the bot is online. Before, the first two stopped with a mistake.

## 0.1.0 (21 December 2026)

A new Discord.naja, written for Najova 1.0. It needs a Workbench Build of Najova (`njim channel wb`).

- Each command is a file of its own: slash commands in `slash/`, prefix commands in `prefix/`, and buttons, menus, forms and events in folders of their own. The first line says what starts it, and the answer is sent when the file ends.
- `njim init --focused(discord)` makes a bot's project with a starter bot and a menu to add commands.
- Discord.naja is switched on for the whole project in `config.NAIL`: no `$use` line to write, and nothing else to install.
- Moderation is built in: `$warn`, `$warnings`, `$clearWarnings` and timeouts, with a log channel set in `config.NAIL`.
- Saved values for a person, a member, a server or the whole bot, with first values set in `config.NAIL`.
- Checks that stop a command and say why: `$onlyIf`, `$onlyAdmin`, `$onlyPerms`, `$onlyIn`, `$onlyServer` and `$cooldown`.
- The bot reconnects by itself, and waits when Discord asks it to slow down.
