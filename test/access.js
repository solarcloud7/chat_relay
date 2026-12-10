import assert from 'node:assert/strict';

import {
    ChannelInspector, channelFailure, describeAccess, effectivePermissions, hasMessageContentIntent,
} from '../dist/node/src/access.js';

const A = '123456789012345678';
const B = '223456789012345678';

const ADMINISTRATOR = 1n << 3n;
const VIEW = 1n << 10n;
const SEND = 1n << 11n;
const SEND_IN_THREADS = 1n << 38n;

const ROLE = 0;
const MEMBER = 1;

const can = (permissions, flag) => (permissions & flag) === flag;
const overwrite = (id, type, {allow = 0n, deny = 0n}) => ({id, type, allow: String(allow), deny: String(deny)});

/** A server `g` owned by `owner`, where @everyone has the given permissions. */
const guild = (everyone, roles = []) => ({
    id: 'g',
    name: 'Guild',
    owner_id: 'owner',
    roles: [{id: 'g', permissions: String(everyone)}, ...roles],
});

const bot = {userId: 'bot', roleIds: ['r1']};

describe('effectivePermissions', function() {
    it('starts from what @everyone may do', function() {
        const permissions = effectivePermissions(guild(VIEW | SEND), bot, []);
        assert.equal(can(permissions, VIEW), true);
        assert.equal(can(permissions, SEND), true);
    });

    it('adds only the roles the member holds', function() {
        const roles = [{id: 'r1', permissions: String(VIEW)}, {id: 'r9', permissions: String(SEND)}];
        const permissions = effectivePermissions(guild(0n, roles), bot, []);
        assert.equal(can(permissions, VIEW), true);
        assert.equal(can(permissions, SEND), false);
    });

    it('applies the channel overwrite for @everyone', function() {
        const permissions = effectivePermissions(guild(VIEW | SEND), bot, [overwrite('g', ROLE, {deny: SEND})]);
        assert.equal(can(permissions, VIEW), true);
        assert.equal(can(permissions, SEND), false);
    });

    it('lets a role overwrite allow what the @everyone overwrite denies', function() {
        const permissions = effectivePermissions(guild(VIEW, [{id: 'r1', permissions: '0'}]), bot, [
            overwrite('g', ROLE, {deny: VIEW}),
            overwrite('r1', ROLE, {allow: VIEW}),
        ]);
        assert.equal(can(permissions, VIEW), true);
    });

    it('ignores the overwrite of a role the member does not hold', function() {
        const permissions = effectivePermissions(guild(VIEW), bot, [overwrite('r2', ROLE, {deny: VIEW})]);
        assert.equal(can(permissions, VIEW), true);
    });

    it('applies the overwrite for the member last', function() {
        const denied = effectivePermissions(guild(VIEW | SEND), bot, [overwrite('bot', MEMBER, {deny: SEND})]);
        assert.equal(can(denied, SEND), false);

        const allowed = effectivePermissions(guild(VIEW), bot, [
            overwrite('g', ROLE, {deny: SEND}),
            overwrite('bot', MEMBER, {allow: SEND}),
        ]);
        assert.equal(can(allowed, SEND), true);
    });

    it('gives an administrator everything, whatever the overwrites say', function() {
        const roles = [{id: 'r1', permissions: String(ADMINISTRATOR)}];
        const permissions = effectivePermissions(guild(0n, roles), bot, [overwrite('g', ROLE, {deny: VIEW | SEND})]);
        assert.equal(can(permissions, VIEW), true);
        assert.equal(can(permissions, SEND), true);
    });

    it('gives the owner of the server everything', function() {
        const owner = {userId: 'owner', roleIds: []};
        const permissions = effectivePermissions(guild(0n), owner, [overwrite('g', ROLE, {deny: VIEW})]);
        assert.equal(can(permissions, VIEW), true);
    });
});

/** A Discord that knows the given channels, one server and the bot as a member without roles. */
function fakeDiscord(channels, everyone = VIEW | SEND) {
    return {
        calls: [],
        async get(route) {
            this.calls.push(route);

            if (route === '/guilds/g') return guild(everyone);
            if (route === '/guilds/g/members/bot') return {roles: []};

            const channel = channels[route.replace('/channels/', '')];
            if (channel instanceof Error) throw channel;
            if (!channel) throw Object.assign(new Error('Unknown Channel'), {code: 10003});

            return channel;
        },
    };
}

const textChannel = (extra = {}) => ({type: 0, name: 'chat', guild_id: 'g', permission_overwrites: [], ...extra});
const thread = (parent) => ({type: 11, name: 'thread', guild_id: 'g', parent_id: parent});
const inspect = (channels, everyone) => new ChannelInspector(fakeDiscord(channels, everyone), 'bot').inspect(A);

describe('ChannelInspector', function() {
    it('names a channel the bot can read and send in', async function() {
        assert.deepEqual(await inspect({[A]: textChannel()}), {label: '#chat in Guild', problems: []});
    });

    it('reads a server once for all of its channels', async function() {
        const discord = fakeDiscord({[A]: textChannel(), [B]: textChannel({name: 'other'})});
        const inspector = new ChannelInspector(discord, 'bot');
        await inspector.inspect(A);
        await inspector.inspect(B);

        assert.deepEqual(discord.calls.filter(route => route.startsWith('/guilds')), [
            '/guilds/g', '/guilds/g/members/bot',
        ]);
    });

    it('says when the channel does not exist', async function() {
        assert.deepEqual(await inspect({}), {label: A, problems: ['it does not exist']});
    });

    it('says when the bot cannot see the channel', async function() {
        const refused = Object.assign(new Error('Missing Access'), {code: 50001});
        assert.deepEqual((await inspect({[A]: refused})).problems, [
            'the bot cannot see it: it is not in that server, or lacks View Channel there',
        ]);
    });

    it('says when Discord could not be asked', async function() {
        assert.deepEqual((await inspect({[A]: new Error('getaddrinfo ENOTFOUND')})).problems, [
            'Discord could not be asked about it (getaddrinfo ENOTFOUND)',
        ]);
    });

    it('says when the bot may not send', async function() {
        const channel = textChannel({permission_overwrites: [overwrite('g', ROLE, {deny: SEND})]});
        assert.deepEqual((await inspect({[A]: channel})).problems, [
            'the bot lacks Send Messages there, so chat from the game cannot be posted',
        ]);
    });

    it('says when the bot may not view', async function() {
        assert.deepEqual((await inspect({[A]: textChannel()}, SEND)).problems, [
            'the bot lacks View Channel there, so it can neither read nor send',
        ]);
    });

    it('refuses a direct message', async function() {
        assert.deepEqual((await inspect({[A]: {type: 1}})).problems, [
            'it is a direct message, not a channel in a server',
        ]);
    });

    it('refuses a channel that holds no messages', async function() {
        assert.deepEqual(await inspect({[A]: {type: 4, name: 'category', guild_id: 'g'}}), {
            label: '#category in Guild',
            problems: ['it is not a kind of channel that holds messages'],
        });
    });

    it('asks for the thread permission in a thread', async function() {
        assert.deepEqual((await inspect({[A]: thread(B), [B]: textChannel()})).problems, [
            'the bot lacks Send Messages in Threads there, so chat from the game cannot be posted',
        ]);
    });

    it('applies the overwrites of the parent channel to a thread', async function() {
        const parent = textChannel({permission_overwrites: [overwrite('g', ROLE, {allow: SEND_IN_THREADS})]});
        assert.deepEqual((await inspect({[A]: thread(B), [B]: parent})).problems, []);
    });
});

describe('describeAccess', function() {
    it('says who uses a channel that works', function() {
        assert.deepEqual(describeAccess(A, {label: '#chat in Guild', problems: []}, ['One', 'Two']), {
            level: 'info',
            text: `Discord channel #chat in Guild (${A}): the bot can read and send. Used by One, Two.`,
        });
    });

    it('warns with the reason and who is affected', function() {
        assert.deepEqual(describeAccess(A, {label: A, problems: ['it does not exist']}, ['One']), {
            level: 'warn',
            text: `Discord channel ${A} cannot be used: it does not exist.`
                + ' Nothing is relayed for One until that is fixed.',
        });
    });
});

describe('channelFailure', function() {
    it('explains the answers that mean the channel is the problem', function() {
        assert.equal(channelFailure({code: 10003}), 'it does not exist');
        assert.equal(channelFailure({code: 50013}), 'the bot is not allowed to send messages in it');
    });

    it('is null for anything else', function() {
        for (const err of [{code: 50035}, {code: 'ECONNRESET'}, new Error('x'), null, 'x']) {
            assert.equal(channelFailure(err), null);
        }
    });
});

describe('hasMessageContentIntent', function() {
    it('reads the intent from the application flags', async function() {
        assert.equal(await hasMessageContentIntent({get: async () => ({flags: 1 << 18})}), true);
        assert.equal(await hasMessageContentIntent({get: async () => ({flags: 1 << 19})}), true);
        assert.equal(await hasMessageContentIntent({get: async () => ({flags: 1 << 15})}), false);
    });

    it('is null when Discord does not answer', async function() {
        const failing = {get: async () => { throw new Error('x'); }};
        assert.equal(await hasMessageContentIntent(failing), null);
    });
});
