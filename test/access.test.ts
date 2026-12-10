import {OverwriteType, PermissionFlagsBits} from 'discord.js';
import {describe, expect, it} from 'vitest';

import {
    ChannelInspector, channelFailure, checkChannel, describeAccess, effectivePermissions, hasMessageContentIntent,
} from '../src/access.js';
import type {ChannelProbe, GuildPermissions, Member, Overwrite, RestReader} from '../src/access.js';
import {parseChannelSetting} from '../src/channels.js';
import type {ChannelId} from '../src/channels.js';

const {Administrator, SendMessages, SendMessagesInThreads, ViewChannel} = PermissionFlagsBits;

/** A channel ID the way the plugin gets one: through the parser. */
function channelId(text: string): ChannelId {
    const setting = parseChannelSetting(text);
    if (setting.kind !== 'channel') throw new Error(`${text} is not a channel ID`);

    return setting.id;
}

const A = channelId('123456789012345678');
const B = channelId('223456789012345678');

const can = (permissions: bigint, flag: bigint) => (permissions & flag) === flag;

const overwrite = (
    id: string,
    type: OverwriteType,
    {allow = 0n, deny = 0n}: {allow?: bigint, deny?: bigint},
): Overwrite => ({id, type, allow: String(allow), deny: String(deny)});

/** A server `g` owned by `owner`, where @everyone has the given permissions. */
const guild = (everyone: bigint, roles: Record<string, bigint> = {}): GuildPermissions & {name: string} => ({
    id: 'g',
    name: 'Guild',
    owner_id: 'owner',
    roles: [
        {id: 'g', permissions: String(everyone)},
        ...Object.entries(roles).map(([id, permissions]) => ({id, permissions: String(permissions)})),
    ],
});

const bot: Member = {userId: 'bot', roleIds: ['r1']};

describe('effectivePermissions', () => {
    it('starts from what @everyone may do', () => {
        const permissions = effectivePermissions(guild(ViewChannel | SendMessages), bot, []);

        expect(can(permissions, ViewChannel)).toBe(true);
        expect(can(permissions, SendMessages)).toBe(true);
    });

    it('adds only the roles the member holds', () => {
        const permissions = effectivePermissions(guild(0n, {r1: ViewChannel, r9: SendMessages}), bot, []);

        expect(can(permissions, ViewChannel)).toBe(true);
        expect(can(permissions, SendMessages)).toBe(false);
    });

    it('applies the channel overwrite for @everyone', () => {
        const permissions = effectivePermissions(guild(ViewChannel | SendMessages), bot, [
            overwrite('g', OverwriteType.Role, {deny: SendMessages}),
        ]);

        expect(can(permissions, ViewChannel)).toBe(true);
        expect(can(permissions, SendMessages)).toBe(false);
    });

    it('lets a role overwrite allow what the @everyone overwrite denies', () => {
        const permissions = effectivePermissions(guild(ViewChannel, {r1: 0n}), bot, [
            overwrite('g', OverwriteType.Role, {deny: ViewChannel}),
            overwrite('r1', OverwriteType.Role, {allow: ViewChannel}),
        ]);

        expect(can(permissions, ViewChannel)).toBe(true);
    });

    it('ignores the overwrite of a role the member does not hold', () => {
        const permissions = effectivePermissions(guild(ViewChannel), bot, [
            overwrite('r2', OverwriteType.Role, {deny: ViewChannel}),
        ]);

        expect(can(permissions, ViewChannel)).toBe(true);
    });

    it('applies the overwrite for the member last', () => {
        const denied = effectivePermissions(guild(ViewChannel | SendMessages), bot, [
            overwrite('bot', OverwriteType.Member, {deny: SendMessages}),
        ]);
        const allowed = effectivePermissions(guild(ViewChannel), bot, [
            overwrite('g', OverwriteType.Role, {deny: SendMessages}),
            overwrite('bot', OverwriteType.Member, {allow: SendMessages}),
        ]);

        expect(can(denied, SendMessages)).toBe(false);
        expect(can(allowed, SendMessages)).toBe(true);
    });

    it('gives an administrator everything, whatever the overwrites say', () => {
        const permissions = effectivePermissions(guild(0n, {r1: Administrator}), bot, [
            overwrite('g', OverwriteType.Role, {deny: ViewChannel | SendMessages}),
        ]);

        expect(can(permissions, ViewChannel)).toBe(true);
        expect(can(permissions, SendMessages)).toBe(true);
    });

    it('gives the owner of the server everything', () => {
        const permissions = effectivePermissions(guild(0n), {userId: 'owner', roleIds: []}, [
            overwrite('g', OverwriteType.Role, {deny: ViewChannel}),
        ]);

        expect(can(permissions, ViewChannel)).toBe(true);
    });
});

/** A Discord that knows the given channels, one server, and the bot as a member without roles. */
class FakeDiscord implements RestReader {
    readonly calls: string[] = [];

    constructor(
        private readonly channels: Record<string, unknown>,
        private readonly everyone: bigint = ViewChannel | SendMessages,
    ) {}

    async get(route: `/${string}`): Promise<unknown> {
        this.calls.push(route);

        if (route === '/guilds/g') return guild(this.everyone);
        if (route === '/guilds/g/members/bot') return {roles: []};

        const channel = this.channels[route.replace('/channels/', '')];
        if (channel instanceof Error) throw channel;
        if (!channel) throw Object.assign(new Error('Unknown Channel'), {code: 10003});

        return channel;
    }
}

const textChannel = (extra: Record<string, unknown> = {}) => (
    {type: 0, name: 'chat', guild_id: 'g', permission_overwrites: [], ...extra}
);
const thread = (parent: string) => ({type: 11, name: 'thread', guild_id: 'g', parent_id: parent});
const inspect = (channels: Record<string, unknown>, everyone?: bigint) => (
    new ChannelInspector(new FakeDiscord(channels, everyone), 'bot').inspect(A)
);

describe('ChannelInspector', () => {
    it('names a channel the bot can read and send in', async () => {
        expect(await inspect({[A]: textChannel()})).toEqual({label: '#chat in Guild', problems: []});
    });

    it('reads a server once for all of its channels', async () => {
        const discord = new FakeDiscord({[A]: textChannel(), [B]: textChannel({name: 'other'})});
        const inspector = new ChannelInspector(discord, 'bot');

        await inspector.inspect(A);
        await inspector.inspect(B);

        expect(discord.calls.filter(route => route.startsWith('/guilds')))
            .toEqual(['/guilds/g', '/guilds/g/members/bot']);
    });

    it('says when the channel does not exist', async () => {
        expect(await inspect({})).toEqual({label: A, problems: ['it does not exist']});
    });

    it('says when the bot cannot see the channel', async () => {
        const refused = Object.assign(new Error('Missing Access'), {code: 50001});

        expect((await inspect({[A]: refused})).problems)
            .toEqual(['the bot cannot see it: it is not in that server, or lacks View Channel there']);
    });

    it('says when Discord could not be asked', async () => {
        expect((await inspect({[A]: new Error('getaddrinfo ENOTFOUND')})).problems)
            .toEqual(['Discord could not be asked about it (getaddrinfo ENOTFOUND)']);
    });

    it('says when the bot may not send', async () => {
        const channel = textChannel({
            permission_overwrites: [overwrite('g', OverwriteType.Role, {deny: SendMessages})],
        });

        expect((await inspect({[A]: channel})).problems)
            .toEqual(['the bot lacks Send Messages there, so chat from the game cannot be posted']);
    });

    it('says when the bot may not view', async () => {
        expect((await inspect({[A]: textChannel()}, SendMessages)).problems)
            .toEqual(['the bot lacks View Channel there, so it can neither read nor send']);
    });

    it('refuses a direct message', async () => {
        expect((await inspect({[A]: {type: 1}})).problems)
            .toEqual(['it is a direct message, not a channel in a server']);
    });

    it('refuses a channel that holds no messages', async () => {
        expect(await inspect({[A]: {type: 4, name: 'category', guild_id: 'g'}})).toEqual({
            label: '#category in Guild',
            problems: ['it is not a kind of channel that holds messages'],
        });
    });

    it('asks for the thread permission in a thread', async () => {
        expect((await inspect({[A]: thread(B), [B]: textChannel()})).problems)
            .toEqual(['the bot lacks Send Messages in Threads there, so chat from the game cannot be posted']);
    });

    it('applies the overwrites of the parent channel to a thread', async () => {
        const parent = textChannel({
            permission_overwrites: [overwrite('g', OverwriteType.Role, {allow: SendMessagesInThreads})],
        });

        expect((await inspect({[A]: thread(B), [B]: parent})).problems).toEqual([]);
    });
});

describe('describeAccess', () => {
    it('says who uses a channel that works', () => {
        expect(describeAccess(A, {label: '#chat in Guild', problems: []}, ['One', 'Two'])).toEqual({
            level: 'info',
            text: `Discord channel #chat in Guild (${A}): the bot can read and send. Used by One, Two.`,
        });
    });

    it('warns with the reason and who is affected', () => {
        expect(describeAccess(A, {label: A, problems: ['it does not exist']}, ['One'])).toEqual({
            level: 'warn',
            text: `Discord channel ${A} cannot be used: it does not exist.`
                + ' Nothing is relayed for One until that is fixed.',
        });
    });
});

describe('channelFailure', () => {
    it('explains the answers that mean the channel is the problem', () => {
        expect(channelFailure({code: 10003})).toBe('it does not exist');
        expect(channelFailure({code: 50013})).toBe('the bot is not allowed to send messages in it');
    });

    it.each([[{code: 50035}], [{code: 'ECONNRESET'}], [new Error('x')], [null], ['x']])(
        'is null for anything else (%#)',
        (err) => {
            expect(channelFailure(err)).toBeNull();
        },
    );
});

describe('hasMessageContentIntent', () => {
    const answering = (flags: number): RestReader => ({get: async () => ({flags})});

    it('reads the intent from the application flags', async () => {
        expect(await hasMessageContentIntent(answering(1 << 18))).toBe(true);
        expect(await hasMessageContentIntent(answering(1 << 19))).toBe(true);
        expect(await hasMessageContentIntent(answering(1 << 15))).toBe(false);
    });

    it.each([[{}], [{flags: '262144'}], [null], ['x']])('is null when the answer has no flags (%#)', async (answer) => {
        const odd: RestReader = {get: async () => answer};

        expect(await hasMessageContentIntent(odd)).toBeNull();
    });

    it('is null when Discord does not answer', async () => {
        const failing: RestReader = {get: async () => { throw new Error('x'); }};

        expect(await hasMessageContentIntent(failing)).toBeNull();
    });
});

describe('checkChannel', () => {
    /** A connected bot over a fake Discord, recording what it was told to post. */
    const probeOf = (channels: Record<string, unknown>, everyone?: bigint, sendError?: Error) => {
        const posted: [string, string][] = [];
        const probe: ChannelProbe = {
            inspector: new ChannelInspector(new FakeDiscord(channels, everyone), 'bot'),
            send: async (id, content) => {
                if (sendError) throw sendError;
                posted.push([id, content]);
            },
        };

        return {probe, posted};
    };

    it('names a usable channel without posting when no test line is asked for', async () => {
        const {probe, posted} = probeOf({[A]: textChannel()});

        expect(await checkChannel(A, probe, null)).toEqual({ok: true, label: '#chat in Guild', problems: [], sent: false});
        expect(posted).toEqual([]);
    });

    it('posts the test line to a usable channel', async () => {
        const {probe, posted} = probeOf({[A]: textChannel()});

        expect(await checkChannel(` ${A} `, probe, 'test')).toEqual(
            {ok: true, label: '#chat in Guild', problems: [], sent: true},
        );
        expect(posted).toEqual([[A, 'test']]);
    });

    it('posts nothing to a channel the bot may not send in, and names the channel', async () => {
        const {probe, posted} = probeOf({[A]: textChannel()}, ViewChannel);

        expect(await checkChannel(A, probe, 'test')).toEqual({
            ok: false,
            label: '#chat in Guild',
            problems: [expect.stringContaining('Send Messages')],
            sent: false,
        });
        expect(posted).toEqual([]);
    });

    it('has no name for a channel that does not exist', async () => {
        const {probe} = probeOf({});

        expect(await checkChannel(A, probe, 'test')).toEqual(
            {ok: false, label: null, problems: ['it does not exist'], sent: false},
        );
    });

    it('reports a test line that Discord refuses', async () => {
        const refused = Object.assign(new Error('Missing Permissions'), {code: 50013});
        const {probe} = probeOf({[A]: textChannel()}, undefined, refused);

        expect(await checkChannel(A, probe, 'test')).toEqual({
            ok: false,
            label: '#chat in Guild',
            problems: ['the bot is not allowed to send messages in it'],
            sent: false,
        });
    });

    it('reports any other failure to post with what Discord said', async () => {
        const {probe} = probeOf({[A]: textChannel()}, undefined, new Error('socket hang up'));

        expect((await checkChannel(A, probe, 'test')).problems).toEqual(
            ['Discord refused the test line (socket hang up)'],
        );
    });

    it.each([
        ['', 'no channel ID is entered'],
        [null, 'no channel ID is entered'],
        ['off', '"off" relays nothing, so there is no channel to check'],
        ['general', 'the value is not a Discord channel ID'],
    ])('does not ask Discord about %j', async (raw, problem) => {
        const discord = new FakeDiscord({});
        const probe: ChannelProbe = {inspector: new ChannelInspector(discord, 'bot'), send: async () => {}};

        expect(await checkChannel(raw, probe, 'test')).toEqual({ok: false, label: null, problems: [problem], sent: false});
        expect(discord.calls).toEqual([]);
    });

    it('says so when the bot is not connected', async () => {
        expect((await checkChannel(A, null, 'test')).problems).toEqual([expect.stringContaining('not connected')]);
    });
});
