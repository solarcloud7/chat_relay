# Changelog

## Unreleased

- Default channel in the controller config, and a channel per instance in the instance config
- `off` as an instance channel relays nothing for that instance
- Template for chat lines sent to Discord, with the instance name: `[{instance_name}] {content}`
- Instance start and stop notices, and host connection notices
- Discord messages are sent to running instances only
- Breaking: `chat_relay.discord_channel_mapping` is removed. Set `chat_relay.channel_id` on each instance, or the default
- A channel value that is not a Discord ID relays nothing and is named in the log
- At startup and after a channel change, each channel is checked with Discord: that it exists and that the bot may read and send there
- A missing Message Content intent is named at startup
- A send refused because of the channel is logged once with the reason instead of on every line
- Dashboard: channel fields show the channel's name and have a Test button that posts a line there; the template field shows the lines it produces; the controller page lists every instance's channel
- New permission `chat_relay.channel.check` for the name lookup and the Test button, not granted by default
- Source is in `src/` and tests in `test/`, run with `pnpm test` (Vitest)

## v1.0.6

- Bidirectional

## v1.0.5

- Action and player count

## v1.0.3

- Changed to TS

## v1.0.0

- Initial

