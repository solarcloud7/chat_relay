import assert from 'node:assert/strict';

import {ChannelDirectory, LegacyChannelTable, parseChannelSetting} from '../dist/node/src/channels.js';

const A = '123456789012345678';
const B = '223456789012345678';
const D = '323456789012345678';

const instance = (id, name, channel = null, running = true) => ({id, name, running, channel});
const texts = (diagnostics) => diagnostics.map(diagnostic => diagnostic.text);

describe('parseChannelSetting', function() {
    it('accepts a channel ID, with or without spaces around it', function() {
        assert.deepEqual(parseChannelSetting(A), {kind: 'channel', id: A});
        assert.deepEqual(parseChannelSetting(`  ${A} `), {kind: 'channel', id: A});
    });

    it('reads nothing as unset', function() {
        for (const value of [null, undefined, '', '   ']) {
            assert.equal(parseChannelSetting(value).kind, 'unset');
        }
    });

    it('reads off in any case', function() {
        for (const value of ['off', 'OFF', ' Off ']) {
            assert.equal(parseChannelSetting(value).kind, 'off');
        }
    });

    it('rejects text that is not an ID', function() {
        for (const value of ['general', '#chat', '1234567890123456', '123456789012345678901']) {
            assert.deepEqual(parseChannelSetting(value), {kind: 'invalid', problem: 'is not a Discord channel ID'});
        }
    });

    it('rejects a number and says why', function() {
        const setting = parseChannelSetting(123456789012345678);
        assert.equal(setting.kind, 'invalid');
        assert.match(setting.problem, /stored as a number/);
    });

    it('rejects everything else JSON or a prototype can hold', function() {
        for (const value of [Object, {}, [], true]) {
            assert.equal(parseChannelSetting(value).kind, 'invalid');
        }
    });
});

describe('LegacyChannelTable', function() {
    it('finds only its own entries', function() {
        const table = new LegacyChannelTable({S1: A});
        assert.deepEqual(table.settingFor('S1'), {kind: 'channel', id: A});

        for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
            assert.equal(table.settingFor(name).kind, 'unset');
        }
    });

    it('is empty for anything that is not a table', function() {
        for (const raw of [null, undefined, 'x', 7, [A]]) {
            assert.deepEqual(new LegacyChannelTable(raw).names(), []);
        }
    });
});

describe('ChannelDirectory', function() {
    const one = instance(1, 'One');
    const two = instance(2, 'Two', B);
    const off = instance(3, 'Three', 'off');
    const typo = instance(4, 'Four', 'general');

    describe('routeFor', function() {
        const directory = new ChannelDirectory(D, {}, [one, two, off, typo]);

        it('uses the default for an instance without its own channel', function() {
            assert.deepEqual(directory.routeFor(one), {kind: 'channel', source: 'default', id: D});
        });

        it('lets the instance setting win', function() {
            assert.deepEqual(directory.routeFor(two), {kind: 'channel', source: 'instance', id: B});
        });

        it('relays nothing for an instance set to off', function() {
            assert.deepEqual(directory.routeFor(off), {kind: 'off', source: 'instance'});
            assert.equal(directory.channelFor(off), null);
        });

        it('does not fall through to the default when the instance setting is mistyped', function() {
            assert.equal(directory.routeFor(typo).kind, 'invalid');
            assert.equal(directory.channelFor(typo), null);
        });

        it('reads the legacy table between the instance setting and the default', function() {
            const legacy = new ChannelDirectory(D, {One: A, Two: A}, [one, two]);
            assert.deepEqual(legacy.routeFor(one), {kind: 'channel', source: 'legacy', id: A});
            assert.equal(legacy.channelFor(two), B);
        });

        it('sends an instance named like an object property to the default', function() {
            for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
                const named = instance(9, name);
                const directory = new ChannelDirectory(D, {S1: A}, [named]);
                assert.deepEqual(directory.routeFor(named), {kind: 'channel', source: 'default', id: D});
            }
        });

        it('does not fall through to the default from a legacy entry stored as a number', function() {
            const directory = new ChannelDirectory(D, {One: 123456789012345678}, [one]);
            assert.equal(directory.routeFor(one).kind, 'invalid');
        });

        it('is unset when nothing is configured', function() {
            const directory = new ChannelDirectory(null, {}, [one]);
            assert.deepEqual(directory.routeFor(one), {kind: 'unset'});
            assert.equal(directory.hasInstanceChannel(), false);
        });

        it('treats off in the default as off for every instance', function() {
            const directory = new ChannelDirectory('off', {}, [one]);
            assert.deepEqual(directory.routeFor(one), {kind: 'off', source: 'default'});
            assert.equal(directory.defaultChannel, null);
        });

        it('relays nothing through a mistyped default', function() {
            const directory = new ChannelDirectory('#chat', {}, [one]);
            assert.equal(directory.channelFor(one), null);
            assert.equal(directory.defaultChannel, null);
        });
    });

    describe('listeners', function() {
        it('are the running instances that use the channel', function() {
            const stopped = instance(5, 'Five', null, false);
            const directory = new ChannelDirectory(D, {}, [one, two, stopped]);

            assert.deepEqual(directory.listeners(D).map(found => found.name), ['One']);
            assert.deepEqual(directory.listeners(B).map(found => found.name), ['Two']);
            assert.deepEqual(directory.listeners(A), []);
        });
    });

    describe('usage', function() {
        it('lists every channel with what uses it, running or not', function() {
            const stopped = instance(5, 'Five', null, false);
            const directory = new ChannelDirectory(D, {}, [one, two, stopped]);

            assert.deepEqual([...directory.usage()], [[D, ['One', 'Five', 'host notices']], [B, ['Two']]]);
        });

        it('is empty when nothing is configured', function() {
            assert.deepEqual([...new ChannelDirectory(null, {}, [one]).usage()], []);
        });
    });

    describe('problems', function() {
        it('finds nothing wrong with a working setup', function() {
            assert.deepEqual(new ChannelDirectory(D, {}, [one, two, off]).problems(), []);
            assert.deepEqual(new ChannelDirectory('off', {}, [one]).problems(), []);
        });

        it('names a mistyped instance channel', function() {
            assert.deepEqual(texts(new ChannelDirectory(D, {}, [one, typo]).problems()), [
                'chat_relay.channel_id of instance Four is not a Discord channel ID.'
                + ' Nothing is relayed for the instance.',
            ]);
        });

        it('names a mistyped default', function() {
            assert.deepEqual(texts(new ChannelDirectory('#chat', {}, [two]).problems()), [
                'chat_relay.default_channel_id is not a Discord channel ID. Nothing is relayed through it.',
            ]);
        });

        it('lists the instances without a channel in one line', function() {
            assert.deepEqual(texts(new ChannelDirectory(null, {}, [one, instance(6, 'Six')]).problems()), [
                'No Discord channel for One, Six: set chat_relay.default_channel_id on the controller or'
                + ' chat_relay.channel_id on the instance. Their chat is not relayed.',
            ]);
        });

        it('names a legacy entry without an instance and one stored as a number', function() {
            const directory = new ChannelDirectory(D, {Gone: A, One: 123456789012345678}, [one]);

            assert.deepEqual(texts(directory.problems()), [
                'chat_relay.discord_channel_mapping entry Gone matches no instance and is ignored.',
                'chat_relay.discord_channel_mapping entry One is stored as a number, which cannot hold a'
                + ' Discord ID exactly; store it as text, in quotes. Nothing is relayed through it.',
            ]);
        });

        it('reports them as warnings', function() {
            const [problem] = new ChannelDirectory('#chat', {}, [two]).problems();
            assert.equal(problem.level, 'warn');
        });
    });
});
