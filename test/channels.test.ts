import {describe, expect, it} from 'vitest';

import {ChannelDirectory, LegacyChannelTable, parseChannelSetting} from '../src/channels.js';
import type {InstanceView} from '../src/channels.js';
import type {Diagnostic} from '../src/diagnostics.js';

const A = '123456789012345678';
const B = '223456789012345678';
const D = '323456789012345678';

// Names that an object answers to without having them as entries.
const INHERITED = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'];

const instance = (id: number, name: string, channel: unknown = null, running = true): InstanceView => (
    {id, name, running, channel}
);
const texts = (diagnostics: readonly Diagnostic[]) => diagnostics.map(diagnostic => diagnostic.text);

describe('parseChannelSetting', () => {
    it('accepts a channel ID, with or without spaces around it', () => {
        expect(parseChannelSetting(A)).toEqual({kind: 'channel', id: A});
        expect(parseChannelSetting(`  ${A} `)).toEqual({kind: 'channel', id: A});
    });

    it.each([null, undefined, '', '   '])('reads %j as unset', (value) => {
        expect(parseChannelSetting(value)).toEqual({kind: 'unset'});
    });

    it.each(['off', 'OFF', ' Off '])('reads %j as off', (value) => {
        expect(parseChannelSetting(value)).toEqual({kind: 'off'});
    });

    it.each(['general', '#chat', '1234567890123456', '123456789012345678901'])(
        'rejects %j, which is not an ID',
        (value) => {
            expect(parseChannelSetting(value)).toEqual({kind: 'invalid', problem: 'is not a Discord channel ID'});
        },
    );

    it('rejects a number and says why', () => {
        expect(parseChannelSetting(123456789012345678)).toEqual({
            kind: 'invalid',
            problem: expect.stringContaining('stored as a number'),
        });
    });

    it.each([[Object], [{}], [[]], [true]])('rejects a value that is not text (%#)', (value) => {
        expect(parseChannelSetting(value).kind).toBe('invalid');
    });
});

describe('LegacyChannelTable', () => {
    it('finds its own entries', () => {
        expect(new LegacyChannelTable({S1: A}).settingFor('S1')).toEqual({kind: 'channel', id: A});
    });

    it.each(INHERITED)('finds nothing for the name %s', (name) => {
        expect(new LegacyChannelTable({S1: A}).settingFor(name)).toEqual({kind: 'unset'});
    });

    it.each([[null], [undefined], ['x'], [7], [[A]]])('is empty for something that is not a table (%#)', (raw) => {
        expect(new LegacyChannelTable(raw).names()).toEqual([]);
    });
});

describe('ChannelDirectory', () => {
    const one = instance(1, 'One');
    const two = instance(2, 'Two', B);
    const off = instance(3, 'Three', 'off');
    const typo = instance(4, 'Four', 'general');
    const stopped = instance(5, 'Five', null, false);

    describe('routeFor', () => {
        const directory = new ChannelDirectory(D, {}, [one, two, off, typo]);

        it('uses the default for an instance without its own channel', () => {
            expect(directory.routeFor(one)).toEqual({kind: 'channel', source: 'default', id: D});
        });

        it('lets the instance setting win', () => {
            expect(directory.routeFor(two)).toEqual({kind: 'channel', source: 'instance', id: B});
        });

        it('relays nothing for an instance set to off', () => {
            expect(directory.routeFor(off)).toEqual({kind: 'off', source: 'instance'});
            expect(directory.channelFor(off)).toBeNull();
        });

        it('does not fall through to the default when the instance setting is mistyped', () => {
            expect(directory.routeFor(typo).kind).toBe('invalid');
            expect(directory.channelFor(typo)).toBeNull();
        });

        it('reads the legacy table between the instance setting and the default', () => {
            const legacy = new ChannelDirectory(D, {One: A, Two: A}, [one, two]);

            expect(legacy.routeFor(one)).toEqual({kind: 'channel', source: 'legacy', id: A});
            expect(legacy.channelFor(two)).toBe(B);
        });

        it.each(INHERITED)('sends an instance named %s to the default', (name) => {
            const named = instance(9, name);
            const legacy = new ChannelDirectory(D, {S1: A}, [named]);

            expect(legacy.routeFor(named)).toEqual({kind: 'channel', source: 'default', id: D});
        });

        it('does not fall through to the default from a legacy entry stored as a number', () => {
            const legacy = new ChannelDirectory(D, {One: 123456789012345678}, [one]);

            expect(legacy.routeFor(one).kind).toBe('invalid');
        });

        it('is unset when nothing is configured', () => {
            const empty = new ChannelDirectory(null, {}, [one]);

            expect(empty.routeFor(one)).toEqual({kind: 'unset'});
            expect(empty.hasInstanceChannel()).toBe(false);
        });

        it('treats off in the default as off for every instance', () => {
            const silenced = new ChannelDirectory('off', {}, [one]);

            expect(silenced.routeFor(one)).toEqual({kind: 'off', source: 'default'});
            expect(silenced.defaultChannel).toBeNull();
        });

        it('relays nothing through a mistyped default', () => {
            const mistyped = new ChannelDirectory('#chat', {}, [one]);

            expect(mistyped.channelFor(one)).toBeNull();
            expect(mistyped.defaultChannel).toBeNull();
        });
    });

    describe('listeners', () => {
        it('are the running instances that use the channel', () => {
            const directory = new ChannelDirectory(D, {}, [one, two, stopped]);

            expect(directory.listeners(D).map(found => found.name)).toEqual(['One']);
            expect(directory.listeners(B).map(found => found.name)).toEqual(['Two']);
            expect(directory.listeners(A)).toEqual([]);
        });
    });

    describe('usage', () => {
        it('lists every channel with what uses it, running or not', () => {
            const directory = new ChannelDirectory(D, {}, [one, two, stopped]);

            expect([...directory.usage(true)]).toEqual([[D, ['One', 'Five', 'host notices']], [B, ['Two']]]);
        });

        it('leaves host notices out when they are off', () => {
            const directory = new ChannelDirectory(D, {}, [one, two]);

            expect([...directory.usage(false)]).toEqual([[D, ['One']], [B, ['Two']]]);
        });

        it('counts the default channel for host notices alone', () => {
            const directory = new ChannelDirectory(D, {}, [two]);

            expect([...directory.usage(true)]).toEqual([[B, ['Two']], [D, ['host notices']]]);
            expect([...directory.usage(false)]).toEqual([[B, ['Two']]]);
        });

        it('is empty when nothing is configured', () => {
            expect([...new ChannelDirectory(null, {}, [one]).usage(true)]).toEqual([]);
        });
    });

    describe('problems', () => {
        it('finds nothing wrong with a working setup', () => {
            expect(new ChannelDirectory(D, {}, [one, two, off]).problems()).toEqual([]);
            expect(new ChannelDirectory('off', {}, [one]).problems()).toEqual([]);
        });

        it('names a mistyped instance channel', () => {
            expect(texts(new ChannelDirectory(D, {}, [one, typo]).problems())).toEqual([
                'chat_relay.channel_id of instance Four is not a Discord channel ID.'
                + ' Nothing is relayed for the instance.',
            ]);
        });

        it('names a mistyped default', () => {
            expect(texts(new ChannelDirectory('#chat', {}, [two]).problems())).toEqual([
                'chat_relay.default_channel_id is not a Discord channel ID. Nothing is relayed through it.',
            ]);
        });

        it('lists the instances without a channel in one line', () => {
            expect(texts(new ChannelDirectory(null, {}, [one, instance(6, 'Six')]).problems())).toEqual([
                'No Discord channel for One, Six: set chat_relay.default_channel_id on the controller or'
                + ' chat_relay.channel_id on the instance. Their chat is not relayed.',
            ]);
        });

        it('names a legacy entry without an instance and one stored as a number', () => {
            const directory = new ChannelDirectory(D, {Gone: A, One: 123456789012345678}, [one]);

            expect(texts(directory.problems())).toEqual([
                'chat_relay.discord_channel_mapping entry Gone matches no instance and is ignored.',
                'chat_relay.discord_channel_mapping entry One is stored as a number, which cannot hold a'
                + ' Discord ID exactly; store it as text, in quotes. Nothing is relayed through it.',
            ]);
        });

        it('reports them as warnings', () => {
            expect(new ChannelDirectory('#chat', {}, [two]).problems()).toEqual([
                expect.objectContaining({level: 'warn'}),
            ]);
        });
    });
});
