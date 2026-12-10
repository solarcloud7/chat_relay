import type {ControllerPluginContext, HostConnection, InstanceRecord} from '@clusterio/controller';
import type * as lib from '@clusterio/lib';
import {Client, GatewayIntentBits, REST, Routes} from 'discord.js';
import type {Message} from 'discord.js';
import {
    ChatEvent, ChatFromDiscordEvent, channelProblem, channelText, datetime, formatForDiscord, isChannelOff,
    resolveChannelId,
} from './index.js';

/* Controller-side halves of the chat relay.
 * Outbound (Factorio -> Discord) talks to the REST API directly: no socket, no intents.
 * Inbound (Discord -> Factorio) needs messageCreate, so it owns a real gateway Client.
 * Both are built from the same token and rebuilt by the same enqueue chain, so a token
 * rotation can't leave one half running on the old credential.
 *
 * Both directions ask `channelOf` which channel an instance uses: the instance's own
 * `chat_relay.channel_id`, then the legacy `discord_channel_mapping` entry for its name,
 * then the controller's `default_channel_id`. It reads the configs on every call, so the
 * two directions can never disagree and nothing goes stale after a rename or an edit.
 */

// Discord's hard limit is 2000; keep headroom for future decoration.
const MAX_MESSAGE_LENGTH = 1950;

// Only break on a word boundary if it gets us at least this far into the window.
const MIN_WORD_BREAK_FILL = 0.5;

const ERROR_UNKNOWN_CHANNEL = 10003;
const ERROR_MISSING_ACCESS = 50001;
const ERROR_MISSING_PERMISSIONS = 50013;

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
const codeOf = (err: unknown): number | undefined => (err as DiscordError)?.code;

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

    // Log-once guards. A channel that is unmapped or unusable gets hit once per chat
    // line, which is how a typo in the config turns into a 10k-line log file.
    const warnedNoChannel = new Set<number>();
    const warnedBadChannel = new Set<string>();
    const warnedSendFail = new Set<number>();

    // What checkSettings last complained about, so an unchanged problem is logged once.
    let settingProblems = new Set<string>();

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

    const nameOf = (instance: Readonly<InstanceRecord>) => instance.config.get('instance.name');

    const legacyMapping = () => (
        controller.config.get('chat_relay.discord_channel_mapping') ?? {}
    ) as Record<string, unknown>;

    /** The instance's entry in the legacy table. Own keys only, or the name `constructor` finds a function. */
    const legacyOf = (instance: Readonly<InstanceRecord>): unknown => {
        const mapping = legacyMapping();
        const name = nameOf(instance);

        return Object.prototype.hasOwnProperty.call(mapping, name) ? mapping[name] : undefined;
    };

    /** Own setting, legacy entry and controller default, in the order they are read. */
    const settingsOf = (instance: Readonly<InstanceRecord>): [unknown, unknown, unknown] => [
        instance.config.get('chat_relay.channel_id'),
        legacyOf(instance),
        controller.config.get('chat_relay.default_channel_id'),
    ];

    const channelOf = (instance: Readonly<InstanceRecord>): string | null => (
        resolveChannelId(...settingsOf(instance))
    );

    /**
     * Name every setting that cannot work, once each until it changes. Runs when a setting
     * changes rather than per chat line, so a typo is one log line and not one per message.
     */
    const checkSettings = () => {
        const problems = new Set<string>();
        const check = (where: string, value: unknown) => {
            const problem = channelProblem(value);
            if (problem) problems.add(`${where} ${problem}. Nothing is relayed through it.`);
        };

        check('chat_relay.default_channel_id', controller.config.get('chat_relay.default_channel_id'));

        const names = new Set<string>();
        for (const instance of controller.instances.values()) {
            if (instance.status === 'deleted') continue;

            names.add(nameOf(instance));
            check(
                `chat_relay.channel_id of instance ${nameOf(instance)}`,
                instance.config.get('chat_relay.channel_id'),
            );
        }

        for (const [name, value] of Object.entries(legacyMapping())) {
            if (names.has(name)) {
                check(`chat_relay.discord_channel_mapping entry ${name}`, value);
            } else {
                // A renamed instance leaves its entry behind and moves to the default channel.
                problems.add(`chat_relay.discord_channel_mapping entry ${name} matches no instance and is ignored.`);
            }
        }

        if (!controller.config.get('chat_relay.message_template').includes('__content__')) {
            problems.add('chat_relay.message_template has no __content__ in it; the default template is used.');
        }

        for (const problem of problems) {
            if (!settingProblems.has(problem)) logger.warn(`[Chat Relay] ${problem}`);
        }

        settingProblems = problems;
    };

    // --------------------------------------------------------------- outbound

    /** Like channelOf, and says so once when an instance has nowhere to send to. */
    const outboundChannel = (instance: Readonly<InstanceRecord>): string | null => {
        const channelId = channelOf(instance);

        // Only when nothing is set anywhere: `off` is a choice, and checkSettings names a bad value.
        const nothingSet = settingsOf(instance).every(value => !channelText(value));

        if (!channelId && nothingSet && !warnedNoChannel.has(instance.id)) {
            warnedNoChannel.add(instance.id);
            logger.warn(
                `[Chat Relay] No Discord channel for instance ${nameOf(instance)}: set chat_relay.channel_id`
                + ' on the instance or chat_relay.default_channel_id on the controller. Dropping its messages.',
            );
        }

        return channelId;
    };

    /** Post one line to a channel. `source` names where it came from in the logs. */
    const post = async (channelId: string, source: string, stamp: string, message: string) => {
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
            } catch (err) {
                const code = codeOf(err);
                let reason: string | null = null;

                if (code === ERROR_UNKNOWN_CHANNEL) {
                    reason = 'does not exist or is not visible to the bot';
                } else if (code === ERROR_MISSING_ACCESS || code === ERROR_MISSING_PERMISSIONS) {
                    reason = 'cannot be written to by the bot';
                }

                // A channel that is wrong stays wrong for every line, so say it once.
                if (reason) {
                    if (!warnedBadChannel.has(channelId)) {
                        warnedBadChannel.add(channelId);
                        logger.warn(
                            `[Chat Relay] Discord channel ${channelId} ${reason}; dropping messages for ${source}.`,
                        );
                    }
                } else {
                    logger.error(`[Chat Relay] Discord send failed for ${source}:\n${stackOf(err)}`);
                }

                // Don't keep hammering a channel that just rejected us.
                return;
            }
        }
    };

    const sendMessage = async (instance: Readonly<InstanceRecord>, stamp: string, message: string) => {
        const channelId = outboundChannel(instance);
        if (!channelId) return;

        const template = controller.config.get('chat_relay.message_template');
        await post(channelId, nameOf(instance), stamp, formatForDiscord(template, nameOf(instance), message));
    };

    // ---------------------------------------------------------------- notices

    // previous:current status pairs worth a line. A controller or host restart moves
    // instances through `unknown`, which is deliberately not here.
    const STATUS_NOTICES: Record<string, string> = {
        'starting:running': 'STARTED',
        'starting:stopped': 'FAILED TO START',
        'stopping:stopped': 'STOPPED',
        // A crash and `instance kill` are the same status change, so the line claims neither.
        'running:stopped': 'STOPPED WITHOUT SHUTTING DOWN',
    };

    const HOST_NOTICES: Record<string, string> = {
        'connect': 'CONNECTED',
        'close': 'DISCONNECTED',
    };

    /** An instance's own start and stop lines go where its chat goes. */
    const notifyInstanceStatus = async (instance: Readonly<InstanceRecord>, prev: string | undefined) => {
        if (!controller.config.get('chat_relay.notify_instance_status')) return;

        const notice = STATUS_NOTICES[`${prev}:${instance.status}`];
        if (!notice) return;

        const channelId = outboundChannel(instance);
        if (!channelId) return;

        // Not through the message template: on a shared channel the name has to be in the
        // line whatever the template says.
        const name = nameOf(instance);
        await post(channelId, name, datetime(), `**INSTANCE ${name} ${notice}**`);
    };

    /** A host is not tied to one instance, so its lines go to the default channel. */
    const notifyHostConnection = async (connection: HostConnection, event: string) => {
        if (!controller.config.get('chat_relay.notify_host_connections')) return;

        const notice = HOST_NOTICES[event];
        const channelId = resolveChannelId(null, null, controller.config.get('chat_relay.default_channel_id'));
        if (!notice || !channelId) return;

        const hostName = controller.hosts.get(connection.id)?.name ?? String(connection.id);
        await post(channelId, `host ${hostName}`, datetime(), `**HOST ${hostName} ${notice}**`);
    };

    // ---------------------------------------------------------------- inbound

    /** Running instances that listen to a channel. Several can share one, the default most of all. */
    const instancesForChannel = (channelId: string): Readonly<InstanceRecord>[] => {
        const found: Readonly<InstanceRecord>[] = [];

        for (const instance of controller.instances.values()) {
            if (instance.status === 'running' && channelOf(instance) === channelId) found.push(instance);
        }

        return found;
    };

    /** The gateway is only worth holding open while some instance has a channel. */
    const hasInboundMapping = () => {
        for (const instance of controller.instances.values()) {
            if (instance.status !== 'deleted' && channelOf(instance)) return true;
        }

        return false;
    };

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
        const instances = instancesForChannel(message.channelId);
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
                if (!warnedSendFail.has(instance.id)) {
                    warnedSendFail.add(instance.id);
                    logger.error(
                        `[Chat Relay] Failed to relay Discord chat to ${nameOf(instance)}:\n${stackOf(err)}`,
                    );
                }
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
        if (!hasInboundMapping()) {
            await closeGateway();
            return;
        }

        await openGateway();
    };

    const connect = async () => {
        // Drop both halves first: the old REST client holds the previous token, and
        // the old gateway is logged in with it.
        rest = null;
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
        } catch (err) {
            logger.error(`[Chat Relay] Discord token rejected:\n${stackOf(err)}`);
            return;
        }

        if (shuttingDown) return;

        rest = newRest;
        await syncGateway();
    };

    // ----------------------------------------------------------------- wiring

    /** Channels changed somewhere: re-arm the warnings and open or close the gateway to match. */
    const channelsChanged = () => {
        warnedNoChannel.clear();
        warnedBadChannel.clear();
        warnedSendFail.clear();
        buckets.clear();
        checkSettings();
        enqueue(syncGateway).catch(err => {
            logger.error(`[Chat Relay] Discord gateway sync failed:\n${stackOf(err)}`);
        });
    };

    controller.handle(ChatEvent, async (request: ChatEvent, src: lib.Address) => {
        // The address the event arrived from says which instance sent it. The name in
        // the payload is only what that instance called itself when it queued the line.
        const instance = controller.instances.get(src.id);
        if (!instance) return;

        await sendMessage(instance, request.datetime, request.message);
    });

    controller.config.on('fieldChanged', (field) => {
        if (field === 'chat_relay.discord_bot_token') {
            enqueue(connect).catch(err => {
                logger.error(`[Chat Relay] Discord reconnect failed:\n${stackOf(err)}`);
            });
        } else if (
            field === 'chat_relay.default_channel_id'
            || field === 'chat_relay.discord_channel_mapping'
        ) {
            channelsChanged();
        } else if (field === 'chat_relay.message_template') {
            checkSettings();
        }
    });

    controller.hooks.instanceConfigFieldChanged.attach(plugin.name, async (_instance, field) => {
        // The legacy mapping is keyed by name, so a rename can move an instance too.
        if (field === 'chat_relay.channel_id' || field === 'instance.name') channelsChanged();
    });

    // Notices are not awaited: the controller should not wait on Discord to finish a
    // status change or a host handshake.
    const logNoticeFailure = (err: unknown) => {
        logger.error(`[Chat Relay] Notice failed:\n${stackOf(err)}`);
    };

    controller.hooks.instanceStatusChanged.attach(plugin.name, async (instance, prev) => {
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
