Discord bot
========================

What the bot needs
------------------------

| Kind | Name | Needed for |
|---|---|---|
| Scope | `bot` | Joining a server. |
| Permission | View Channels | Seeing the channel. |
| Permission | Send Messages | Game to Discord. |
| Permission | Send Messages in Threads | Only when the channel is a thread. |
| Privileged intent | Message Content | Discord to game. |

- Permissions number: `274877910016`. Without threads: `3072`.
- Nothing else: no Administrator, no Read Message History, no slash commands.

Reference: [permissions](https://docs.discord.com/developers/topics/permissions), [privileged intents](https://docs.discord.com/developers/events/gateway#privileged-intents), [bot authorization](https://docs.discord.com/developers/topics/oauth2#bot-authorization-flow).

Create the bot
------------------------

1. [Developer Portal](https://discord.com/developers/applications) → **New Application**.
2. **General Information** → copy the **Application ID**.
3. **Bot** → **Reset Token** → copy the token. It is shown once.
4. **Bot** → **Privileged Gateway Intents** → turn on **Message Content Intent** → save.

Add it to a server
------------------------

You need **Manage Server** there.

1. Put the Application ID in this link and open it:

   ```
   https://discord.com/oauth2/authorize?client_id=APPLICATION_ID&scope=bot&permissions=274877910016
   ```

2. Pick the server → **Authorize**.
3. Private channel: **Edit Channel** → **Permissions** → add the bot → allow **View Channel** and **Send Messages**.

Connect it to the cluster
------------------------

1. Web UI → **Chat Relay** → **Bot** row → paste the token → **Save changes**.
2. **Channels** → **Default** row → pick the server and channel → **Save changes**.

- Without the web UI: `chat_relay.discord_bot_token` and `chat_relay.default_channel_id` in the controller config.
- The Bot row and the controller log say what is missing: the intent, or a permission in a channel.
- The dropdowns need the Clusterio permission `chat_relay.channel.check`. See [Permissions](../README.md#permissions).
