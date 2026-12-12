Chat Relay
========================

Chat relay of Discord and Factorio, one channel for the cluster or a separate channel per instance

Plugin of Clusterio
https://github.com/clusterio/clusterio

Started as a fork of [PHIDIAS0303/chat_relay](https://github.com/PHIDIAS0303/chat_relay), by PHIDIAS0303.

Channels
------------------------

| Setting | Where | Effect |
|---|---|---|
| `chat_relay.default_channel_id` | Controller config | Channel for every instance without its own. |
| `chat_relay.channel_id` | Instance config | Channel for that instance. `off` relays nothing for it. |

- A value that is not a channel ID relays nothing. The instance does not fall back to the default.
- A message written in a Discord channel is printed in every running instance that uses that channel.

Chat lines
------------------------

- What a player types is shown in Discord as typed. Formatting, masked links and mentions in it do nothing, and nobody is pinged. A link still works, unless its address has one of ``* [ ] | \ ` < >`` in it: from there on it is shown as text.
- While an instance cannot reach the controller it keeps its last 200 lines, and sends them when it can.
- When Discord closes the connection its messages arrive over, the bot asks for it again at once. When Discord will not open it, the bot asks again after 30 seconds, then twice as long each time, up to 15 minutes. A bot without the Message Content intent does not ask again until the Chat Relay page finds the intent turned on.

Controller config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.discord_bot_token` | empty | Bot token. See [Discord bot](docs/discord-bot.md) for creating the bot and what it needs. |
| `chat_relay.default_channel_id` | empty | Channel for instances without their own. Host notices are sent here. |
| `chat_relay.discord_invite` | empty | Invite code shown to each player who joins. See [Invite link](#invite-link). |
| `chat_relay.message_template` | `[{instance_name}] {content}` | Chat lines sent to Discord. See [Message template](docs/message-template.md). |
| `chat_relay.notify_instance_status` | `true` | Post a line when an instance starts, stops or fails to start. |
| `chat_relay.notify_host_connections` | `true` | Post a line when a host connects or disconnects. |

Instance config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.channel_id` | empty | Channel for this instance. Empty uses the default; `off` relays nothing. |

Notices
------------------------

| Line | When |
|---|---|
| `**INSTANCE <name> STARTED**` | The instance finished starting. |
| `**INSTANCE <name> FAILED TO START**` | It stopped while starting. |
| `**INSTANCE <name> STOPPED**` | It was stopped. |
| `**INSTANCE <name> STOPPED WITHOUT SHUTTING DOWN**` | It crashed or was killed. |
| `**HOST <name> CONNECTED**` / `DISCONNECTED` | A host connected, or its connection was closed. |

Instance notices go to the instance's channel, host notices to the default channel. Notices do not use the template.

Invite link
------------------------

`chat_relay.discord_invite` is the code of a Discord invite: `abc123` for `https://discord.gg/abc123`. A whole link works too.

- Each player who joins sees one line, shown to that player only: `Join us on Discord: https://discord.gg/<code>`.
- It is one invite for the whole cluster.
- Use an invite that never expires. An expired one is still printed.

Dashboard
------------------------

Every setting is on the **Chat Relay** page in the sidebar of the Clusterio web interface. The config pages show only `Load Plugin` for the plugin; `clusterioctl` sets the fields as before.

| Section | What it does |
|---|---|
| Bot | Shows the connected bot, with **Rotate token**. Warns when the Message Content intent is missing, and when nothing written in Discord reaches the game, each with **check again**. The warnings are as of when the page last asked. The stored token is never sent to the browser. |
| Invite | Shows where the invite leads and when it expires. |
| Channels | The default and every instance. Pick a server and channel from the dropdowns, or type the channel ID. A thread is entered by its ID. |
| Message template | Shows a preview of the lines as Discord will show them. |
| Notices | The two notice switches. |

A channel or invite that Discord refuses is marked red and cannot be saved.

An instance whose config cannot be read keeps its row, which says so and cannot be edited. **Try again** reads the configs again.

Permissions
------------------------

| Permission | Needed for |
|---|---|
| `core.controller.get_config` / `update_config` | The bot, invite, default channel, template and notices. |
| `core.instance.get_config` / `update_config` | The channel of each instance. |
| `chat_relay.channel.check` | The bot's status, the dropdowns and the checks. Not granted by default. |

- `chat_relay.channel.check` reveals the bot's name, its servers, their channels, and where any invite leads.
- Whoever may edit an instance's config can point it at any channel the bot is in.

Development
------------------------

| Path | What is in it |
|---|---|
| `index.ts` | The plugin declaration, config fields and events. |
| `controller.ts`, `instance.ts` | The two entrypoints. |
| `relay.ts` | Which line goes to which channel and which instances print a Discord line, and when Discord is asked again. |
| `discord/` | Everything that talks to Discord, and every import of discord.js. |
| `lib/` | Settings, the template, the lines an instance sends and the dashboard's logic. |
| `web/` | The Chat Relay page. |
| `test/` | Tests. `test/lib/` and `test/discord/` follow the source folders; the files in `test/` itself test `index.ts`, `instance.ts` and `relay.ts`. |
| `docs/` | Longer reference pages. |
| `scripts/` | What the release pipeline runs. |

The plugin installs and builds by itself, with npm and Node 24:

```
npm install
npm run build
npm test
npm run lint
```

Releasing
------------------------

A tag `v<version>` on GitHub, where `<version>` is the one in `package.json`, releases it. The pipeline builds and tests the plugin, packs it once, publishes that package to npm and creates the GitHub Release with the section of `CHANGELOG.md` for the version as its notes.

A stable version is published under the npm tag `latest`. A version that ends in `alpha.N`, `beta.N` or `rc.N` is published under `alpha`, `beta` or `rc`.
