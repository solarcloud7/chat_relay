import type {Diagnostic} from './diagnostics.js';

/* Channel settings as types.
 *
 * A config value reaches the plugin as whatever was typed into a text field, or whatever
 * JSON could hold if the config file was edited by hand. So settings come in as `unknown` and `parseChannelSetting` is the only place that turns one into a
 * `ChannelId`. Everything that talks to Discord takes a `ChannelId`, which makes sending
 * to a value nobody checked a compile error rather than a failed request per chat line.
 *
 * Nothing here imports Clusterio or discord.js, so it runs on plain data.
 */

/** A Discord channel ID that passed `parseChannelSetting`. Nothing else produces one. */
export type ChannelId = string & {readonly __channelId: true};

/** One channel setting, read from the config. */
export type ChannelSetting =
    | {readonly kind: 'unset'}
    | {readonly kind: 'off'}
    | {readonly kind: 'channel', readonly id: ChannelId}
    | {readonly kind: 'invalid', readonly problem: string};

/** Which setting decided an instance's channel. */
export type SettingSource = 'instance' | 'default';

/** Where the chat of one instance goes, and which setting said so. */
export type ChannelRoute =
    | {readonly kind: 'unset'}
    | {readonly kind: 'off', readonly source: SettingSource}
    | {readonly kind: 'channel', readonly source: SettingSource, readonly id: ChannelId}
    | {readonly kind: 'invalid', readonly source: SettingSource, readonly problem: string};

/** What the directory needs to know about an instance. */
export interface InstanceView {
    readonly id: number;
    readonly name: string;
    readonly running: boolean;
    /** The instance's `chat_relay.channel_id`, as stored. */
    readonly channel: unknown;
}

// Discord IDs are 64-bit numbers written in decimal.
const CHANNEL_ID_RE = /^\d{17,20}$/;
const OFF = 'off';

const UNSET: ChannelSetting = {kind: 'unset'};
const NOT_AN_ID = 'is not a Discord channel ID';
// A Discord ID does not fit in a JSON number, so its last digits were lost when it was stored.
const IS_A_NUMBER = 'is stored as a number, which cannot hold a Discord ID exactly; store it as text, in quotes';

export function parseChannelSetting(raw: unknown): ChannelSetting {
    if (raw === null || raw === undefined) return UNSET;
    if (typeof raw === 'number') return {kind: 'invalid', problem: IS_A_NUMBER};
    if (typeof raw !== 'string') return {kind: 'invalid', problem: NOT_AN_ID};

    const text = raw.trim();
    if (text === '') return UNSET;
    if (text.toLowerCase() === OFF) return {kind: 'off'};

    return CHANNEL_ID_RE.test(text)
        ? {kind: 'channel', id: text as ChannelId}
        : {kind: 'invalid', problem: NOT_AN_ID};
}

/**
 * The channel settings of the cluster at one moment: the controller default and every
 * instance. Built from the live config for each use, so it is never stale.
 */
export class ChannelDirectory {
    private readonly defaultSetting: ChannelSetting;
    private readonly instances: readonly InstanceView[];

    constructor(defaultChannel: unknown, instances: Iterable<InstanceView>) {
        this.defaultSetting = parseChannelSetting(defaultChannel);
        this.instances = [...instances];
    }

    /** Channel for lines that belong to no instance, such as host notices. */
    get defaultChannel(): ChannelId | null {
        return this.defaultSetting.kind === 'channel' ? this.defaultSetting.id : null;
    }

    /**
     * The instance's own setting decides when it holds anything, and the default when it
     * does not. A mistyped value relays nothing: it does not fall through to a
     * channel nobody chose for the instance.
     */
    routeFor(instance: InstanceView): ChannelRoute {
        const candidates: [SettingSource, ChannelSetting][] = [
            ['instance', parseChannelSetting(instance.channel)],
            ['default', this.defaultSetting],
        ];

        for (const [source, setting] of candidates) {
            switch (setting.kind) {
                case 'unset': continue;
                case 'off': return {kind: 'off', source};
                case 'channel': return {kind: 'channel', source, id: setting.id};
                case 'invalid': return {kind: 'invalid', source, problem: setting.problem};
            }
        }

        return {kind: 'unset'};
    }

    channelFor(instance: InstanceView): ChannelId | null {
        const route = this.routeFor(instance);
        return route.kind === 'channel' ? route.id : null;
    }

    /** Running instances that print a message written in this Discord channel. */
    listeners(channelId: string): InstanceView[] {
        return this.instances.filter(instance => instance.running && this.channelFor(instance) === channelId);
    }

    hasInstanceChannel(): boolean {
        return this.instances.some(instance => this.channelFor(instance) !== null);
    }

    /** Every channel something is sent to, with the names of what uses it. */
    usage(hostNotices: boolean): Map<ChannelId, string[]> {
        const usage = new Map<ChannelId, string[]>();

        for (const instance of this.instances) {
            const channelId = this.channelFor(instance);
            if (channelId) usage.set(channelId, [...usage.get(channelId) ?? [], instance.name]);
        }

        // Host notices go to the default channel, whether or not an instance uses it.
        const fallback = hostNotices ? this.defaultChannel : null;
        if (fallback) usage.set(fallback, [...usage.get(fallback) ?? [], 'host notices']);

        return usage;
    }

    /** Every setting that cannot work as written. Known without sending anything. */
    problems(): Diagnostic[] {
        const problems: string[] = [];

        if (this.defaultSetting.kind === 'invalid') {
            problems.push(`chat_relay.default_channel_id ${this.defaultSetting.problem}. Nothing is relayed through it.`);
        }

        const withoutChannel: string[] = [];
        for (const instance of this.instances) {
            const own = parseChannelSetting(instance.channel);
            if (own.kind === 'invalid') {
                problems.push(
                    `chat_relay.channel_id of instance ${instance.name} ${own.problem}.`
                    + ' Nothing is relayed for the instance.',
                );
            }

            if (this.routeFor(instance).kind === 'unset') withoutChannel.push(instance.name);
        }

        if (withoutChannel.length > 0) {
            problems.push(
                `No Discord channel for ${withoutChannel.join(', ')}: set chat_relay.default_channel_id on the`
                + ' controller or chat_relay.channel_id on the instance. Their chat is not relayed.',
            );
        }

        return problems.map(text => ({level: 'warn', text}));
    }
}
