import type * as lib from '@clusterio/lib';
import {Type} from '@sinclair/typebox';
import type {Static} from '@sinclair/typebox';

/* Shared declarations for the chat relay plugin.
 * `sanitiseForFactorio` is used by both processes: the controller cleans text
 * before it leaves, and the instance cleans it again before it reaches game.print.
 */

export const chatFromDiscord = Type.Object({
    author_name: Type.String(),
    channel_id: Type.String(),
    datetime: Type.String(),
    message: Type.String(),
});

export type ChatFromDiscord = Static<typeof chatFromDiscord>;

export class ChatFromDiscordEvent {
    declare ['constructor']: typeof ChatFromDiscordEvent;
    static type = 'event' as const;
    static src = 'controller' as const;
    static dst = 'instance' as const;
    static plugin = 'chat_relay' as const;
    static permission = null;

    constructor(
        public author_name: string,
        public channel_id: string,
        public datetime: string,
        public message: string,
    ) {}

    static jsonSchema = chatFromDiscord;

    static fromJSON(json: Static<typeof ChatFromDiscordEvent.jsonSchema>) {
        return new this(json.author_name, json.channel_id, json.datetime, json.message);
    }
}

export const MAX_INBOUND_LENGTH = 400;

// Factorio renders these, so a Discord user could spoof a colour, an item link,
// or a fake speaker line. Whitelist the real tags rather than matching \[.*\],
// which would also eat innocent text like 'array[0]' or '[lol]'.
const RICH_TEXT_RE = new RegExp(
    String.raw`\[/?(?:color|font|item|entity|technology|recipe|fluid|tile|virtual-signal`
    + String.raw`|gps|img|specialisation|achievement|train|planet|space-location|quality)(?:=[^\]]*)?\]`,
    'gi',
);

/** Make arbitrary text safe to print in-game. Shared by both processes. */
export function sanitiseForFactorio(text: string, limit = MAX_INBOUND_LENGTH): string {
    let clean = text
        .replace(RICH_TEXT_RE, '')
        .replace(/[\u0000-\u001f\u007f]/g, '')   // control chars, including newlines
        .replace(/\s+/g, ' ')
        .trim();

    // Code points, not UTF-16 units: emoji paste from Discord is real here, and a
    // lone surrogate in a Lua string sent over stdin is not something I'd trust.
    const chars = Array.from(clean);
    if (chars.length > limit) {
        clean = `${chars.slice(0, limit - 3).join('').trimEnd()}...`;
    }

    return clean;
}

export class ChatEvent {
    declare ['constructor']: typeof ChatEvent;
    static type = 'event' as const;
    static src = 'instance' as const;
    static dst = 'controller' as const;
    static plugin = 'chat_relay' as const;
    static permission = null;

    constructor(
        public instance_name: string,
        public datetime: string,
        public message: string,
    ) {}

    static jsonSchema = Type.Object({
        'instance_name': Type.String(),
        'datetime': Type.String(),
        'message': Type.String(),
    });

    static fromJSON(json: Static<typeof ChatEvent.jsonSchema>) {
        return new this(json.instance_name, json.datetime, json.message);
    }
}

declare module '@clusterio/lib' {
    interface ControllerConfigFields {
        'chat_relay.discord_bot_token': string;
        'chat_relay.datetime_on_message': boolean;
        'chat_relay.default_channel_id': string | null;
        'chat_relay.message_template': string;
        'chat_relay.notify_instance_status': boolean;
        'chat_relay.notify_host_connections': boolean;
        'chat_relay.discord_channel_mapping': Record<string, string>;
    }

    interface InstanceConfigFields {
        'chat_relay.channel_id': string | null;
    }
}

/** Value of the instance's `chat_relay.channel_id` that turns the relay off for it. */
export const CHANNEL_OFF = 'off';

/**
 * Pick the Discord channel for one instance. Its own setting wins, then the legacy
 * name-keyed mapping, then the controller default. Returns null when the relay is off
 * for the instance or nothing is configured for it.
 */
export function resolveChannelId(
    instanceChannel: unknown,
    legacyChannel: unknown,
    defaultChannel: unknown,
): string | null {
    const own = channelText(instanceChannel);
    if (own.toLowerCase() === CHANNEL_OFF) return null;

    return own || channelText(legacyChannel) || channelText(defaultChannel) || null;
}

/**
 * A config value as channel text. An ID typed into the legacy table through clusterioctl
 * is stored as a number, so the value is not always a string.
 */
export function channelText(value: unknown): string {
    return value === null || value === undefined ? '' : String(value).trim();
}

/** Fill `__instance_name__` and `__content__` in the template for lines sent to Discord. */
export function formatForDiscord(template: string, instanceName: string, content: string): string {
    // A replacer function, so a `$&` typed by a player is not treated as a pattern.
    return template.replace(/__instance_name__|__content__/g, (placeholder) => (
        placeholder === '__content__' ? content : instanceName
    ));
}

/** Timestamp put in front of lines sent to Discord, in the local time of the process. */
export function datetime(now = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export const plugin: lib.PluginDeclaration = {
    name: 'chat_relay',
    title: 'Chat Relay',
    description: 'Bidirectional chat relay between Factorio and Discord.',
    instanceEntrypoint: 'dist/node/instance.js',
    controllerEntrypoint: 'dist/node/controller.js',
    controllerConfigFields: {
        'chat_relay.discord_bot_token': {
            title: 'Discord Bot Token',
            description: 'API Token',
            type: 'string',
            credential: ['controller'],
        },
        'chat_relay.datetime_on_message': {
            title: 'Message Datetime',
            description: 'Append datetime in front',
            type: 'boolean',
            initialValue: true,
        },
        'chat_relay.default_channel_id': {
            title: 'Default Discord Channel',
            description:
                'Channel ID used by every instance that does not set chat_relay.channel_id in its own'
                + ' config. Host connection notices are sent here.',
            type: 'string',
            optional: true,
        },
        'chat_relay.message_template': {
            title: 'Message Template',
            description:
                'Template for lines sent to Discord. __instance_name__ is replaced with the name of the'
                + ' instance and __content__ with the line. Use __content__ alone to leave the name out.',
            type: 'string',
            initialValue: '[__instance_name__] __content__',
        },
        'chat_relay.notify_instance_status': {
            title: 'Notify Instance Status',
            description: 'Send a line to the channel of an instance when it starts, stops or fails to start.',
            type: 'boolean',
            initialValue: true,
        },
        'chat_relay.notify_host_connections': {
            title: 'Notify Host Connections',
            description: 'Send a line to the default channel when a host connects or disconnects.',
            type: 'boolean',
            initialValue: true,
        },
        'chat_relay.discord_channel_mapping': {
            title: 'Discord Channels (legacy)',
            description:
                'Instance name and Discord channel ID relations from before chat_relay.channel_id existed.'
                + ' Read only for an instance that has no channel in its own config.',
            type: 'object',
            initialValue: {},
        },
    },
    instanceConfigFields: {
        'chat_relay.channel_id': {
            title: 'Discord Channel',
            description:
                'Channel ID this instance relays chat to and from. Empty uses the controller\'s'
                + ' chat_relay.default_channel_id; "off" relays nothing for this instance.',
            type: 'string',
            optional: true,
        },
    },
    messages: [
        ChatEvent,
        ChatFromDiscordEvent,
    ],
    features: [
		'ScriptCommands',
	],
};
