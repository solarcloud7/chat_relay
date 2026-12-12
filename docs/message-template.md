Message template
========================

`chat_relay.message_template` in the controller config. Default: `[{instance_name}] {content}`.

| Placeholder | Replaced with |
|---|---|
| `{content}` | The line: a chat message, a join or leave, an autosave. Required. |
| `{instance_name}` | The name of the instance. |
| `{datetime}` | When the line was said, as a Discord timestamp. Same as `{datetime:t}`. |
| `{datetime:<style>}` | The same, in one of Discord's styles. |

A template without `{content}` is ignored and the default is used. Braces around any other word are sent as typed. Discord formatting works: `**[{instance_name}]** {content}`.

Timestamp styles
------------------------

Each reader sees a timestamp in their own time zone and language. See [Discord's reference](https://docs.discord.com/developers/reference#message-formatting).

| Style | Example |
|---|---|
| `t` | 14:32 |
| `T` | 14:32:05 |
| `d` | 09/12/2026 |
| `D` | December 9, 2026 |
| `f` | December 9, 2026 at 14:32 |
| `F` | Wednesday, December 9, 2026 at 14:32 |
| `s` | 09/12/2026, 14:32 |
| `S` | 09/12/2026, 14:32:05 |
| `R` | 5 minutes ago |
