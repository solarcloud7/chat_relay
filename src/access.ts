import {
    ApplicationFlags, ChannelType, OverwriteType, PermissionFlagsBits, RESTJSONErrorCodes, Routes,
} from 'discord.js';
import type {APIGuild, APIGuildMember} from 'discord.js';
import {parseChannelSetting} from './channels.js';
import type {ChannelId} from './channels.js';
import type {Diagnostic} from './diagnostics.js';

/* What the bot may do in a channel, asked of Discord before anything is sent there.
 *
 * A channel that does not exist, that the bot cannot see or cannot write to is known at
 * startup and after every channel change, with the reason, instead of being found out
 * from a failed send.
 */

/** The part of the REST client that is used here. */
export interface RestReader {
    get(route: `/${string}`): Promise<unknown>;
}

/** What was found out about one channel. No problems means the bot can read and send there. */
export interface ChannelAccess {
    /** `#name in Server`, or the ID when Discord would not say. */
    readonly label: string;
    readonly problems: readonly string[];
}

export interface Member {
    readonly userId: string;
    readonly roleIds: readonly string[];
}

/** The part of a Discord server that decides permissions. Discord's own guild object fits. */
export interface GuildPermissions {
    readonly id: string;
    readonly owner_id: string;
    readonly roles: readonly {readonly id: string, readonly permissions: string}[];
}

/** A channel's exception to the server's permissions, for one role or one member. */
export interface Overwrite {
    readonly id: string;
    readonly type: OverwriteType;
    readonly allow: string;
    readonly deny: string;
}

/** The fields of a Discord channel object that are read here. Which exist depends on its type. */
interface ChannelObject {
    readonly type: ChannelType;
    readonly name?: string | null;
    readonly guild_id?: string;
    readonly parent_id?: string | null;
    readonly permission_overwrites?: readonly Overwrite[];
}

interface GuildContext {
    readonly guild: APIGuild;
    readonly member: Member;
}

const EVERY_PERMISSION = ~0n;

const MESSAGE_CHANNELS: ReadonlySet<ChannelType> = new Set([
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
    ChannelType.GuildVoice,
    ChannelType.GuildStageVoice,
]);

const THREADS: ReadonlySet<ChannelType> = new Set([
    ChannelType.PublicThread,
    ChannelType.PrivateThread,
    ChannelType.AnnouncementThread,
]);

// Discord's answers that say the channel itself is the problem. It stays the problem
// for every line, so these are worth one clear line and not a stack trace each.
const CHANNEL_FAILURES: Partial<Record<number, string>> = {
    [RESTJSONErrorCodes.UnknownChannel]: 'it does not exist',
    [RESTJSONErrorCodes.MissingAccess]: 'the bot cannot see it: it is not in that server, or lacks View Channel there',
    [RESTJSONErrorCodes.MissingPermissions]: 'the bot is not allowed to send messages in it',
};

function errorCode(err: unknown): number | null {
    if (typeof err !== 'object' || err === null || !('code' in err)) return null;
    return typeof err.code === 'number' ? err.code : null;
}

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** Why Discord refused a channel, when the reason is the channel. Null for anything else. */
export function channelFailure(err: unknown): string | null {
    const code = errorCode(err);
    return code === null ? null : CHANNEL_FAILURES[code] ?? null;
}

const has = (permissions: bigint, flag: bigint) => (permissions & flag) === flag;

/**
 * What a member may do in a channel: the permissions of its roles, then the channel's
 * overwrites for everyone, for its roles and for the member itself, in Discord's order.
 */
export function effectivePermissions(
    guild: GuildPermissions,
    member: Member,
    overwrites: readonly Overwrite[],
): bigint {
    if (guild.owner_id === member.userId) return EVERY_PERMISSION;

    // The @everyone role has the ID of the server.
    const held = new Set([guild.id, ...member.roleIds]);

    let permissions = 0n;
    for (const role of guild.roles) {
        if (held.has(role.id)) permissions |= BigInt(role.permissions);
    }

    if (has(permissions, PermissionFlagsBits.Administrator)) return EVERY_PERMISSION;

    const apply = (matching: readonly Overwrite[]) => {
        let allow = 0n;
        let deny = 0n;

        for (const overwrite of matching) {
            allow |= BigInt(overwrite.allow);
            deny |= BigInt(overwrite.deny);
        }

        permissions = (permissions & ~deny) | allow;
    };

    const roles = overwrites.filter(overwrite => overwrite.type === OverwriteType.Role);
    apply(roles.filter(overwrite => overwrite.id === guild.id));
    apply(roles.filter(overwrite => overwrite.id !== guild.id && held.has(overwrite.id)));
    apply(overwrites.filter(overwrite => (
        overwrite.type === OverwriteType.Member && overwrite.id === member.userId
    )));

    return permissions;
}

/** Asks Discord about channels on behalf of the bot. One per check: it remembers the servers it read. */
export class ChannelInspector {
    private readonly guilds = new Map<string, Promise<GuildContext>>();

    constructor(
        private readonly rest: RestReader,
        private readonly botUserId: string,
    ) {}

    async inspect(channelId: ChannelId): Promise<ChannelAccess> {
        try {
            return await this.read(channelId);
        } catch (err) {
            const reason = channelFailure(err) ?? `Discord could not be asked about it (${errorMessage(err)})`;
            return {label: channelId, problems: [reason]};
        }
    }

    private async read(channelId: ChannelId): Promise<ChannelAccess> {
        const channel = await this.rest.get(Routes.channel(channelId)) as ChannelObject;
        if (!channel.guild_id) {
            return {label: channelId, problems: ['it is a direct message, not a channel in a server']};
        }

        const {guild, member} = await this.guildContext(channel.guild_id);
        const label = `#${channel.name ?? channelId} in ${guild.name}`;
        const isThread = THREADS.has(channel.type);

        if (!isThread && !MESSAGE_CHANNELS.has(channel.type)) {
            return {label, problems: ['it is not a kind of channel that holds messages']};
        }

        const permissions = effectivePermissions(guild, member, await this.overwritesOf(channel, isThread));
        const send = isThread
            ? {flag: PermissionFlagsBits.SendMessagesInThreads, name: 'Send Messages in Threads'}
            : {flag: PermissionFlagsBits.SendMessages, name: 'Send Messages'};

        if (!has(permissions, PermissionFlagsBits.ViewChannel)) {
            return {label, problems: ['the bot lacks View Channel there, so it can neither read nor send']};
        }

        if (!has(permissions, send.flag)) {
            return {label, problems: [`the bot lacks ${send.name} there, so chat from the game cannot be posted`]};
        }

        return {label, problems: []};
    }

    /** A thread has no overwrites of its own: the ones of its parent channel apply. */
    private async overwritesOf(channel: ChannelObject, isThread: boolean): Promise<readonly Overwrite[]> {
        if (!isThread || !channel.parent_id) return channel.permission_overwrites ?? [];

        const parent = await this.rest.get(Routes.channel(channel.parent_id)) as ChannelObject;
        return parent.permission_overwrites ?? [];
    }

    private guildContext(guildId: string): Promise<GuildContext> {
        let context = this.guilds.get(guildId);

        if (!context) {
            context = this.readGuild(guildId);
            this.guilds.set(guildId, context);
        }

        return context;
    }

    private async readGuild(guildId: string): Promise<GuildContext> {
        const guild = await this.rest.get(Routes.guild(guildId)) as APIGuild;
        const member = await this.rest.get(Routes.guildMember(guildId, this.botUserId)) as APIGuildMember;

        return {guild, member: {userId: this.botUserId, roleIds: member.roles}};
    }
}

/** The log line for one channel: what it is, whether it works, why not, and who depends on it. */
export function describeAccess(channelId: ChannelId, access: ChannelAccess, usedBy: readonly string[]): Diagnostic {
    const channel = access.label === channelId ? channelId : `${access.label} (${channelId})`;
    const users = usedBy.join(', ');

    if (access.problems.length === 0) {
        return {level: 'info', text: `Discord channel ${channel}: the bot can read and send. Used by ${users}.`};
    }

    return {
        level: 'warn',
        text: `Discord channel ${channel} cannot be used: ${access.problems.join('; ')}.`
            + ` Nothing is relayed for ${users} until that is fixed.`,
    };
}

/**
 * Whether the bot may read what people write, which Discord to game needs. Null when
 * Discord would not say.
 */
export async function hasMessageContentIntent(rest: RestReader): Promise<boolean | null> {
    try {
        const application = await rest.get('/applications/@me');
        if (typeof application !== 'object' || application === null || !('flags' in application)) return null;

        const {flags} = application;
        if (typeof flags !== 'number') return null;

        const granted = ApplicationFlags.GatewayMessageContent | ApplicationFlags.GatewayMessageContentLimited;
        return (flags & granted) !== 0;
    } catch {
        return null;
    }
}

/** What a check of one channel found, for whoever asked from the dashboard. */
export interface ChannelCheck {
    /** The bot can read and send there, and the test line was posted if one was asked for. */
    readonly ok: boolean;
    /** `#channel in Server`, or null when Discord would not say. */
    readonly label: string | null;
    readonly problems: readonly string[];
    readonly sent: boolean;
}

/** The bot's connection to Discord, as a check needs it. */
export interface ChannelProbe {
    readonly inspector: ChannelInspector;
    send(channelId: ChannelId, content: string): Promise<void>;
}

/**
 * Check a channel as it was typed: that it is a channel ID, that Discord knows it and that the
 * bot may read and send there. With a `testLine` the line is posted too, which is the only
 * proof that sending works. Nothing is posted to a channel that already has a problem.
 */
export async function checkChannel(
    raw: unknown,
    probe: ChannelProbe | null,
    testLine: string | null,
): Promise<ChannelCheck> {
    const failed = (label: string | null, problems: readonly string[]): ChannelCheck => (
        {ok: false, label, problems, sent: false}
    );

    const setting = parseChannelSetting(raw);
    if (setting.kind === 'unset') return failed(null, ['no channel ID is entered']);
    if (setting.kind === 'off') return failed(null, ['"off" relays nothing, so there is no channel to check']);
    if (setting.kind === 'invalid') return failed(null, [`the value ${setting.problem}`]);
    if (!probe) {
        return failed(null, [
            'the bot is not connected to Discord: check chat_relay.discord_bot_token and the controller log',
        ]);
    }

    const access = await probe.inspector.inspect(setting.id);
    const label = access.label === setting.id ? null : access.label;
    if (access.problems.length > 0) return failed(label, access.problems);
    if (testLine === null) return {ok: true, label, problems: [], sent: false};

    try {
        await probe.send(setting.id, testLine);
    } catch (err) {
        return failed(label, [channelFailure(err) ?? `Discord refused the test line (${errorMessage(err)})`]);
    }
    return {ok: true, label, problems: [], sent: true};
}
