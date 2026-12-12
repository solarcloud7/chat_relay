# Changelog

## v2.0.0

### Breaking

- `chat_relay.discord_channel_mapping` is removed. Set `chat_relay.channel_id` on each instance, or `chat_relay.default_channel_id`.
- `chat_relay.datetime_on_message` is removed. Lines no longer start with the time. Add `{datetime}` to `chat_relay.message_template` for it.
- The package is `@solarcloud7/chat_relay`.
- What a player types is shown in Discord as typed. Formatting, masked links and mentions in it do nothing.
- The controller and every host are updated together: an instance on an older version prints nothing that is written in Discord.

### Features

- Added `chat_relay.default_channel_id` and a per-instance `chat_relay.channel_id`, with `off` to relay nothing.
- Added `chat_relay.message_template` with `{content}`, `{instance_name}` and `{datetime}`, sent as a Discord timestamp.
- Added `chat_relay.discord_invite`, shown to each player who joins.
- Added instance start and stop notices and host connection notices.
- Added a Chat Relay page to the web interface for every setting.
- Added the `chat_relay.channel.check` permission for the bot status and the lookups on that page.
- Added channel and Message Content intent checks, written to the controller log.
- The bot asks Discord again for the connection its messages arrive over when Discord closes or refuses it. The Chat Relay page says while it is down.
- An instance keeps its last 200 lines for a controller it cannot reach.

### Fixes

- A mention typed in the game is no longer posted with a stray `>`.
- The Chat Relay page no longer waits forever when one config cannot be read.

## v1.0.6

- Bidirectional

## v1.0.5

- Action and player count

## v1.0.3

- Changed to TS

## v1.0.0

- Initial
