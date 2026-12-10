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

A message written in a Discord channel is printed in every running instance that uses that channel.

Controller config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.discord_bot_token` | empty | Bot token. The bot needs the Message Content intent to relay from Discord to the game. |
| `chat_relay.default_channel_id` | empty | Channel for instances without their own. Host connection notices are sent here. |
| `chat_relay.message_template` | `[__instance_name__] __content__` | Lines sent to Discord. `__content__` alone leaves the instance name out. |
| `chat_relay.datetime_on_message` | `true` | Put the date and time in front of each line sent to Discord. |
| `chat_relay.notify_instance_status` | `true` | Send a line to an instance's channel when it starts, stops or fails to start. |
| `chat_relay.notify_host_connections` | `true` | Send a line to the default channel when a host connects or disconnects. |
| `chat_relay.discord_channel_mapping` | `{}` | Legacy instance name to channel ID table. |

Instance config
------------------------

| Field | Default | Meaning |
|---|---|---|
| `chat_relay.channel_id` | empty | Channel for this instance. Empty uses the default; `off` relays nothing. |
