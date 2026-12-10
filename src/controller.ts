import type {ControllerPluginContext, HostConnection, InstanceRecord} from '@clusterio/controller';
import type * as lib from '@clusterio/lib';
import {Client, GatewayIntentBits, REST, Routes} from 'discord.js';
import type {Message} from 'discord.js';
import {ChannelInspector, channelFailure, checkChannel, describeAccess, hasMessageContentIntent} from './access.js';
import {ChannelDirectory} from './channels.js';
import type {ChannelId, InstanceView} from './channels.js';
import {ChangeReporter, OncePerKey} from './diagnostics.js';
import type {Diagnostic} from './diagnostics.js';
import {ChannelCheckResult, ChatEvent, ChatFromDiscordEvent, CheckChannelRequest, datetime} from './index.js';
import {MessageTemplate, hostNotice, instanceNotice} from './messages.js';
import type {HostEvent} from './messages.js';

/* Controller-side halves of the chat relay.
 * Outbound (Factorio -> Discord) talks to the REST API directly: no socket, no intents.
 * Inbound (Discord -> Factorio) needs messageCreate, so it owns a real gateway Client.
 * Both are built from the same token and rebuilt by the same enqueue chain, so a token
 * rotation can't leave one half running on the old credential.
 *
 * Both directions ask a `ChannelDirectory` (channels.ts) which channel an instance uses.
 * One is built from the live config and dropped on every channel setting or instance status
 * change, so the two directions can never disagree and nothing goes stale after a rename or
 * an edit. `post` takes only a `ChannelId`, which
 * only the directory's parser produces.
 */

// Discord's hard limit is 2000; keep headroom for future decoration.
const MAX_MESSAGE_LENGTH = 1950;

// Only break on a word boundary if it gets us at least this far into the window.
const MIN_WORD_BREAK_FILL = 0.5;

// Factorio chat scroll is a shared, scarce resource; be stricter than Discord is.
const INBOUND_BUCKET_SIZE = 5;
const INBOUND_REFILL_PER_SEC = 0.5;

interface DiscordError {
    code?: number;
    status?: number;
    message?: string;
    stack?: string;
}

const stackOf = (err: unknown): string => (err as DiscordError)?.stack ?? String(err);

/** Split `text` into chunks of at most `limit` code points, preferring word boundaries. */
function splitMessage(text: string, limit: number): string[] {
    if (text.length <= limit) {
        return text.length === 0 ? [] : [text];
    }

    // Array.from, not slice, so we never cut a surrogate pair in half.
    const chars = Array.from(text);
    const chunks: string[] = [];
    let offset = 0;

    while (offset < chars.length) {
        let end = Math.min(offset + limit, chars.length);

        if (end < chars.length) {
            const window = chars.slice(offset, end);
            let newline = -1;
            let space = -1;

            for (let i = window.length - 1; i > 0; i--) {
                if (window[i] === '\n') {
                    newline = i;
                    break;
                }

                if (space === -1 && window[i] === ' ') {
                    space = i;
                }
            }

            const cut = newline > 0 ? newline : space;
            if (cut >= window.length * MIN_WORD_BREAK_FILL) {
                end = offset + cut;
            }
        }

        chunks.push(chars.slice(offset, end).join('').trim());
        offset = end;

        // Skip the whitespace we broke on so it doesn't open the next chunk.
        while (offset < chars.length && /\s/.test(chars[offset])) {
            offset++;
        }
    }

    return chunks.filter(chunk => chunk.length > 0);
}

interface Bucket {
    tokens: number;
    updated: number;
    warned: boolean;
}

export default async function(context: ControllerPluginContext) {
    const {controller, logger, plugin} = context;

    let rest: REST | null = null;
    let client: Client | null = null;
    let shuttingDown = false;

    let botUserId: string | null = null;

    const writeDiagnostic = ({level, text}: Diagnostic) => logger[level](`[Chat Relay] ${text}`);

    // What is wrong with the settings and with each channel, written when it changes.
    const settingsReport = new ChangeReporter(writeDiagnostic);
    const accessReport = new ChangeReporter(writeDiagnostic);

    // Failures that would otherwise repeat on every chat line.
    const refusedChannels = new OncePerKey<ChannelId>();
    const unreachableInstances = new OncePerKey<number>();

    const buckets = new Map<string, Bucket>();

    // Serialise reconnects so two quick config changes can't interleave and have
    // the older attempt null out the newer client.
    let chain: Promise<unknown> = Promise.resolve();
    const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
        const run = chain.then(fn, fn);
        chain = run.catch(() => {});
        return run;
    };

    const getToken = () => controller.config.get('chat_relay.discord_bot_token') as string | undefined;

    // --------------------------------------------------------------- channels

    const viewOf = (instance: Readonly<InstanceRecord>): InstanceView => ({
        id: instance.id,
        name: instance.config.get('instance.name'),
        running: instance.status === 'running',
        channel: instance.config.get('chat_relay.channel_id'),
    });

    // Kept until a channel setting or an instance's status changes, so a Discord message in
    // a channel nobody relays costs a lookup and not a walk over every instance.
    let currentDirectory: ChannelDirectory | null = null;
    const forgetDirectory = () => { currentDirectory = null; };

    /** The channel settings as they are right now. */
    const directory = () => {
        if (currentDirectory) return currentDirectory;

        const instances: InstanceView[] = [];
        for (const instance of controller.instances.values()) {
            // A template is never started, so it has no chat and needs no channel of its own.
            if (instance.status === 'deleted' || instance.config.get('instance.is_template')) continue;
            instances.push(viewOf(instance));
        }

        currentDirectory = new ChannelDirectory(
            controller.config.get('chat_relay.default_channel_id'),
            instances,
        );

        return currentDirectory;
    };

    const template = () => MessageTemplate.parse(controller.config.get('chat_relay.message_template'));

    /** Everything that is known to be wrong from the config alone. */
    const checkSettings = () => {
        const problems = directory().problems();

        if (template().isFallback) {
            problems.push({
                level: 'warn',
                text: 'chat_relay.message_template has no {content} in it; the default template is used.',
            });
        }

        settingsReport.report(problems);
    };

    /** Ask Discord about every channel in use: that it exists, and what the bot may do there. */
    const checkAccess = async () => {
        const discord = rest;
        if (!discord || !botUserId || shuttingDown) return;

        const inspector = new ChannelInspector(discord, botUserId);
        const found: Diagnostic[] = [];

        const hostNotices = controller.config.get('chat_relay.notify_host_connections');

        for (const [channelId, usedBy] of directory().usage(hostNotices)) {
            found.push(describeAccess(channelId, await inspector.inspect(channelId), usedBy));
        }

        accessReport.report(found);
    };

    // The check is several requests to Discord. It is queued instead of awaited, so neither
    // controller startup nor a config change waits on it, and changes that arrive while one
    // is queued share it.
    let accessCheckQueued = false;
    const requestAccessCheck = () => {
        if (accessCheckQueued) return;

        accessCheckQueued = true;
        enqueue(async () => {
            accessCheckQueued = false;
            await checkAccess();
        }).catch(err => {
            logger.error(`[Chat Relay] Discord channel check failed:\n${stackOf(err)}`);
        });
    };

    // --------------------------------------------------------------- outbound

    /** Post one line to a channel. `source` names where it came from in the logs. */
    const post = async (channelId: ChannelId, source: string, stamp: string, message: string) => {
        if (shuttingDown) return;

        const discord = rest;
        // Not configured, or the token was rejected. connect() already logged it.
        if (!discord) return;

        // Read the flag once, so it can't flip between chunks of one message.
        let content = message;
        if (controller.config.get('chat_relay.datetime_on_message')) {
            content = `${stamp} ${content}`;
        }

        // trim() here also means an empty chat line produces zero chunks rather than
        // a 50006 'cannot send an empty message' from Discord.
        const chunks = splitMessage(content.trim(), MAX_MESSAGE_LENGTH);

        for (const chunk of chunks) {
            try {
                // discord.js REST handles rate limits (429) and retries for us.
                await discord.post(Routes.channelMessages(channelId), {
                    body: {content: chunk, allowedMentions: {parse: []}},
                });
                refusedChannels.forget(channelId);
            } catch (err) {
                const reason = channelFailure(err);

                if (reason) {
                    // The channel is the problem and stays the problem, so say why once, and
                    // ask Discord again what the bot may do there.
                    refusedChannels.once(channelId, () => {
                        logger.warn(
                            `[Chat Relay] Discord channel ${channelId} refused a line from ${source}: ${reason}.`
                            + ' Dropping what is sent there.',
                        );
                        requestAccessCheck();
                    });
                } else {
                    logger.error(`[Chat Relay] Discord send failed for ${source}:\n${stackOf(err)}`);
                }

                // Don't keep hammering a channel that just rejected us.
                return;
            }
        }
    };

    const sendChat = async (instance: Readonly<InstanceRecord>, stamp: string, message: string) => {
        const view = viewOf(instance);
        const channelId = directory().channelFor(view);
        if (!channelId) return;

        await post(channelId, view.name, stamp, template().render(view.name, message));
    };

    // ---------------------------------------------------------------- notices

    /** An instance's own start and stop lines go where its chat goes. */
    const notifyInstanceStatus = async (
        instance: Readonly<InstanceRecord>,
        previous: lib.InstanceStatus | undefined,
    ) => {
        if (!controller.config.get('chat_relay.notify_instance_status')) return;

        const view = viewOf(instance);
        const notice = instanceNotice(view.name, previous, instance.status);
        if (!notice) return;

        const channelId = directory().channelFor(view);
        if (channelId) await post(channelId, view.name, datetime(), notice);
    };

    /** A host is not tied to one instance, so its lines go to the default channel. */
    const notifyHostConnection = async (connection: HostConnection, event: HostEvent) => {
        if (!controller.config.get('chat_relay.notify_host_connections')) return;

        const hostName = controller.hosts.get(connection.id)?.name ?? String(connection.id);
        const notice = hostNotice(hostName, event);
        const channelId = directory().defaultChannel;
        if (notice && channelId) await post(channelId, `host ${hostName}`, datetime(), notice);
    };

    // ---------------------------------------------------------------- inbound

    /** Token bucket per channel: Discord is far chattier than Factorio chat ever is. */
    const takeToken = (channelId: string): boolean => {
        const now = Date.now();
        let bucket = buckets.get(channelId);

        if (!bucket) {
            bucket = {tokens: INBOUND_BUCKET_SIZE, updated: now, warned: false};
            buckets.set(channelId, bucket);
        }

        bucket.tokens = Math.min(
            INBOUND_BUCKET_SIZE,
            bucket.tokens + ((now - bucket.updated) / 1000) * INBOUND_REFILL_PER_SEC,
        );
        bucket.updated = now;

        // Re-arm the warning once the channel has calmed down.
        if (bucket.tokens >= INBOUND_BUCKET_SIZE) bucket.warned = false;

        if (bucket.tokens < 1) {
            if (!bucket.warned) {
                bucket.warned = true;
                logger.warn(`[Chat Relay] Rate limiting inbound chat from channel ${channelId}; dropping.`);
            }

            return false;
        }

        bucket.tokens -= 1;
        return true;
    };

    const onDiscordMessage = async (message: Message) => {
        if (shuttingDown) return;

        // The loop guard. Our own outbound posts are authored by the bot, as are
        // webhooks and other bots, so Factorio -> Discord -> Factorio dies here.
        if (message.author.bot) return;

        // DMs, group DMs and other unmapped guilds have no instance behind them.
        if (!message.inGuild()) return;

        // Stopped instances are left out here, so a busy channel does not turn into one
        // failed send per message for each of them.
        const instances = directory().listeners(message.channelId);
        if (instances.length === 0) return;

        if (!message.content) return;
        if (!takeToken(message.channelId)) return;

        const sentAt = message.createdAt.toISOString();
        const authorName = message.member?.displayName ?? message.author.username;

        for (const instance of instances) {
            try {
                await controller.sendTo({instanceId: instance.id}, new ChatFromDiscordEvent(
                    authorName,
                    message.channelId,
                    sentAt,
                    message.content,
                ));
            } catch (err) {
                // An instance that stops mid-send on a busy channel would otherwise be a log flood.
                unreachableInstances.once(instance.id, () => logger.error(
                    `[Chat Relay] Failed to relay Discord chat to ${instance.name}:\n${stackOf(err)}`,
                ));
            }
        }
    };

    // ----------------------------------------------------------------- client

    const closeGateway = async () => {
        const old = client;
        client = null;

        if (old) {
            try {
                await old.destroy();
            } catch (err) {
                logger.error(`[Chat Relay] Discord gateway shutdown error:\n${stackOf(err)}`);
            }
        }
    };

    /** Requires an authenticated `rest`; only ever called from connect()/syncGateway(). */
    const openGateway = async () => {
        const token = getToken();
        if (!token || !rest || client) return;

        const newClient = new Client({intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
        ]});

        newClient.on('messageCreate', message => {
            onDiscordMessage(message).catch(err => {
                logger.error(`[Chat Relay] Inbound handler failed:\n${stackOf(err)}`);
            });
        });

        newClient.on('error', err => logger.error(`[Chat Relay] Discord gateway error:\n${stackOf(err)}`));
        newClient.on('shardDisconnect', () => logger.warn('[Chat Relay] Discord gateway disconnected.'));

        try {
            await newClient.login(token);
        } catch (err) {
            // Outbound still works off `rest`; only inbound is down.
            logger.error(`[Chat Relay] Discord gateway login failed (inbound disabled):\n${stackOf(err)}`);
            await newClient.destroy().catch(() => {});
            return;
        }

        if (shuttingDown) {
            await newClient.destroy().catch(() => {});
            return;
        }

        client = newClient;
        logger.info('[Chat Relay] Discord gateway connected; inbound chat enabled.');
    };

    const syncGateway = async () => {
        // The gateway is only worth holding open while some instance has a channel.
        if (!directory().hasInstanceChannel()) {
            await closeGateway();
            return;
        }

        await openGateway();
    };

    const connect = async () => {
        // Drop both halves first: the old REST client holds the previous token, and
        // the old gateway is logged in with it.
        rest = null;
        botUserId = null;
        await closeGateway();

        const token = getToken();
        if (!token) {
            logger.error('[Chat Relay] Discord bot token not configured.');
            return;
        }

        const newRest = new REST({version: '10'}).setToken(token);

        try {
            // Fail fast at startup instead of silently on the first chat line.
            const me = await newRest.get(Routes.user('@me')) as {id: string, username: string};
            logger.info(`[Chat Relay] Authenticated with Discord as ${me.username} (${me.id}).`);
            botUserId = me.id;
        } catch (err) {
            logger.error(`[Chat Relay] Discord token rejected:\n${stackOf(err)}`);
            return;
        }

        if (shuttingDown) return;

        rest = newRest;

        // Without it the gateway refuses the login, with an error that does not say what to do.
        if (await hasMessageContentIntent(newRest) === false) {
            logger.warn(
                '[Chat Relay] The bot does not have the Message Content intent. Enable it on the Bot page of'
                + ' the Discord Developer Portal; until then nothing written in Discord reaches the game.',
            );
        }

        await syncGateway();

        // A new token can be a different bot, so say again what it may do in each channel.
        accessReport.reset();
        requestAccessCheck();
    };

    // ----------------------------------------------------------------- wiring

    /** Channels changed somewhere: check them again, and open or close the gateway to match. */
    const channelsChanged = () => {
        forgetDirectory();
        refusedChannels.reset();
        unreachableInstances.reset();
        buckets.clear();
        checkSettings();
        enqueue(syncGateway).catch(err => {
            logger.error(`[Chat Relay] Discord gateway sync failed:\n${stackOf(err)}`);
        });
        requestAccessCheck();
    };

    controller.handle(ChatEvent, async (request: ChatEvent, src: lib.Address) => {
        // The address the event arrived from says which instance sent it. The name in
        // the payload is only what that instance called itself when it queued the line.
        const instance = controller.instances.get(src.id);
        if (!instance) return;

        await sendChat(instance, request.datetime, request.message);
    });

    // The dashboard's channel fields: the name of what is typed there, and the Test button.
    controller.handle(CheckChannelRequest, async (request: CheckChannelRequest, src: lib.Address) => {
        const discord = rest;
        const probe = discord && botUserId && !shuttingDown ? {
            inspector: new ChannelInspector(discord, botUserId),
            send: async (channelId: ChannelId, content: string) => {
                await discord.post(Routes.channelMessages(channelId), {
                    body: {content, allowedMentions: {parse: []}},
                });
            },
        } : null;
        const user = controller.wsServer.controlConnections.get(src.id)?.user.name ?? 'an unknown user';
        const testLine = request.sendTestMessage
            ? `**CHAT RELAY TEST** sent from the Clusterio dashboard by ${user}`
            : null;

        const check = await checkChannel(request.channel, probe, testLine);
        if (check.sent) {
            logger.info(`[Chat Relay] Test line posted to ${check.label ?? request.channel} for ${user}.`);
        }
        return new ChannelCheckResult(check.ok, check.label, [...check.problems], check.sent);
    });

    controller.config.on('fieldChanged', (field) => {
        if (field === 'chat_relay.discord_bot_token') {
            enqueue(connect).catch(err => {
                logger.error(`[Chat Relay] Discord reconnect failed:\n${stackOf(err)}`);
            });
        } else if (field === 'chat_relay.default_channel_id') {
            channelsChanged();
        } else if (field === 'chat_relay.message_template') {
            checkSettings();
        }
    });

    controller.hooks.instanceConfigFieldChanged.attach(plugin.name, async (_instance, field) => {
        // The name is in the check lines, so a rename is a change too.
        if (field === 'chat_relay.channel_id' || field === 'instance.name') channelsChanged();
    });

    // Notices are not awaited: the controller should not wait on Discord to finish a
    // status change or a host handshake.
    const logNoticeFailure = (err: unknown) => {
        logger.error(`[Chat Relay] Notice failed:\n${stackOf(err)}`);
    };

    controller.hooks.instanceStatusChanged.attach(plugin.name, async (instance, prev) => {
        // Which instances are running is part of the directory.
        forgetDirectory();

        // A created or deleted instance can be the first or the last one with a channel.
        if (prev == null || instance.status === 'deleted') channelsChanged();

        notifyInstanceStatus(instance, prev ?? undefined).catch(logNoticeFailure);
    });

    controller.hooks.hostConnectionEvent.attach(plugin.name, async (connection, event) => {
        notifyHostConnection(connection, event).catch(logNoticeFailure);
    });

    controller.hooks.shutdown.attach(plugin.name, async () => {
        // Nothing to tear down on the REST side; in-flight calls aren't cancellable
        // and will finish or time out. The gateway does need an explicit destroy.
        shuttingDown = true;
        await closeGateway();
    });

    checkSettings();
    await connect();
}
