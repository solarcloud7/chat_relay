Chat Relay
========================

Chat relay of Discord and Factorio, one channel for the cluster or a separate channel per instance

Plugin of Clusterio
https://github.com/clusterio/clusterio

Channels
------------------------

The channel an instance relays to and from is the first of these that is set:

1. `chat_relay.channel_id` in the instance config.
2. The entry for the instance's name in `chat_relay.discord_channel_mapping` in the controller config (legacy).
3. `chat_relay.default_channel_id` in the controller config.

A cluster that sets only the default has one channel for every instance. Setting `chat_relay.channel_id` to `off` on an instance relays nothing for it.

A value that is not a channel ID relays nothing and is named once in the controller log; the instance does not fall through to the next setting. An entry in the legacy table must hold the ID as text, because a number loses its last digits. An entry whose name matches no instance is ignored and logged, which is what a renamed instance leaves behind.

A message written in a Discord channel is printed in every running instance that uses that channel.

Anyone who may edit an instance's config (`core.instance.update_config`) can connect that instance to any channel the bot is in. The controller config needs `core.controller.update_config`.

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
| `chat_relay.message_template` | `[__instance_name__] __content__` | Chat lines sent to Discord. `__content__` alone leaves the instance name out. A template without `__content__` is ignored. |
| `chat_relay.datetime_on_message` | `true` | Put the date and time in front of each line sent to Discord. |
| `chat_relay.notify_instance_status` | `true` | Send a line to an instance's channel when it starts, stops or fails to start. |
| `chat_relay.notify_host_connections` | `true` | Send a line to the default channel when a host connects or disconnects. |
| `chat_relay.discord_channel_mapping` | `{}` | Legacy instance name to channel ID table. IDs as text. |

Instance config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.channel_id` | empty | Channel for this instance. Empty uses the default; `off` relays nothing. |
