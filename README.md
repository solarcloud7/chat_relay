Chat Relay
========================

Chat relay of Discord and Factorio, one channel for the cluster or a separate channel per instance

Plugin of Clusterio
https://github.com/clusterio/clusterio

Channels
------------------------

An instance relays to and from the channel in its own config, `chat_relay.channel_id`. An instance without one uses `chat_relay.default_channel_id` from the controller config.

A cluster that sets only the default has one channel for every instance. Setting `chat_relay.channel_id` to `off` on an instance relays nothing for it.

A value that is not a channel ID relays nothing and is named in the controller log; the instance does not fall through to the default.

A message written in a Discord channel is printed in every running instance that uses that channel.

Anyone who may edit an instance's config (`core.instance.update_config`) can connect that instance to any channel the bot is in. The controller config needs `core.controller.update_config`.

Checks
------------------------

When the controller starts, and again whenever a channel setting changes, the plugin writes to the controller log what it knows without sending anything:

- Each setting that cannot work: a value that is not a channel ID, instances with no channel at all, a template without `{content}`.
- For each channel in use, asked of Discord: its name and server and the instances that use it when the bot can read and send there, or else the reason. The reasons are that the channel does not exist, that the bot cannot see it, that it lacks View Channel or Send Messages (Send Messages in Threads for a thread), or that it is not a kind of channel that holds messages.
- Whether the bot has the Message Content intent, which Discord to game needs.

A line is written when it becomes true and not again until it changes. A send that Discord refuses because of the channel is logged once per channel with the reason.

Dashboard
------------------------

In the Clusterio web interface the plugin's settings do more than hold text:

- **Channel fields** (the default on the controller page, `Discord Channel` on each instance page) show the channel's name and server under the ID as soon as one is typed, or the reason it cannot be used. The **Test** button posts one line to that channel and turns green or red. Both work on what is typed, before it is applied.
- **Message Template** shows under the field the lines it produces in Discord, as it is typed.
- **Chat Relay channels**, at the end of the controller page, lists every instance with its channel. It edits `chat_relay.channel_id` of each instance; it is a second place to set the same value, not a second copy of it.

The name lookup and the Test button need the `chat_relay.channel.check` permission, which is not granted by default. Whoever holds it can learn the name of any channel the bot is in and post a test line there. Without it the fields are plain text fields.

Notices
------------------------

| Line | When |
|---|---|
| `**INSTANCE <name> STARTED**` | The instance finished starting. |
| `**INSTANCE <name> FAILED TO START**` | It stopped while starting. |
| `**INSTANCE <name> STOPPED**` | It was stopped. |
| `**INSTANCE <name> STOPPED WITHOUT SHUTTING DOWN**` | It crashed or was killed. |
| `**HOST <name> CONNECTED**` / `DISCONNECTED` | A host connected to the controller, or its connection was closed. |

Instance notices go to the instance's channel and host notices to the default channel. They do not use the message template. Chat lines carry the time of the host that runs the instance and notices the time of the controller.

Controller config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.discord_bot_token` | empty | Bot token. The bot needs the Message Content intent to relay from Discord to the game. |
| `chat_relay.default_channel_id` | empty | Channel for instances without their own. Host connection notices are sent here. |
| `chat_relay.message_template` | `[{instance_name}] {content}` | Chat lines sent to Discord. `{content}` alone leaves the instance name out. A template without `{content}` is ignored. |
| `chat_relay.datetime_on_message` | `true` | Put the date and time in front of each line sent to Discord. |
| `chat_relay.notify_instance_status` | `true` | Send a line to an instance's channel when it starts, stops or fails to start. |
| `chat_relay.notify_host_connections` | `true` | Send a line to the default channel when a host connects or disconnects. |

Instance config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.channel_id` | empty | Channel for this instance. Empty uses the default; `off` relays nothing. |

Upgrading from 1.0.7
------------------------

`chat_relay.discord_channel_mapping`, the instance name to channel table in the controller config, is gone. Put each channel ID in `chat_relay.channel_id` of its instance, or set `chat_relay.default_channel_id` for a channel that every instance shares. Until then the controller log names the instances without a channel at every start.

Layout and tests
------------------------

| Path | What is in it |
|---|---|
| `index.ts` | One line that re-exports `src/index.ts`. Clusterio looks for the plugin's index in this folder. |
| `src/index.ts` | The plugin declaration, config fields and events. |
| `src/controller.ts`, `src/instance.ts` | The two entrypoints: Discord on the controller, the game on the instance. |
| `src/channels.ts` | Channel settings parsed into types, and which channel an instance uses. |
| `src/messages.ts` | The message template and the notices. |
| `src/web/` | The dashboard inputs. `web/index.tsx` re-exports it, for the same reason as `index.ts`. |
| `src/access.ts` | What the bot may do in a channel, asked of Discord, and the check behind the Test button. |
| `src/diagnostics.ts` | Log lines that are written once. |
| `test/` | Tests for everything in `src/` that runs without a controller or Discord. |

The tests are TypeScript, run by Vitest on the source, so they need no build first. They are type-checked before they run. Like the build, they run inside a Clusterio workspace, with the plugin in `external_plugins/chat_relay`:

```
pnpm --filter @phidias0303/chat_relay test
pnpm --filter @phidias0303/chat_relay run coverage
```

`src/controller.ts` and `src/instance.ts` are the glue to Clusterio and Discord and have no tests here; they are checked on a running cluster.
