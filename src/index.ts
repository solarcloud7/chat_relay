import type * as lib from '@clusterio/lib';
import {Type} from '@sinclair/typebox';
import type {Static} from '@sinclair/typebox';

/* Shared declarations for the chat relay plugin.
 * `sanitiseForFactorio` is used by both processes: the controller cleans text
 * before it leaves, and the instance cleans it again before it reaches game.print.
 */

/** Names of the dashboard inputs in src/web, as the config fields below refer to them. */
export const CHANNEL_INPUT = 'chat_relay.channel';
export const TEMPLATE_INPUT = 'chat_relay.template';

export const CHECK_CHANNEL_PERMISSION = 'chat_relay.channel.check';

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

/** What Discord says about a channel: whether the bot can use it, and what it is called. */
export class ChannelCheckResult {
    constructor(
        /** The bot can read and send there, and the test line was posted if one was asked for. */
        public ok: boolean,
        /** `#channel in Server`, or null when Discord would not say. */
        public label: string | null,
        /** Why the channel cannot be used. Empty when `ok`. */
        public problems: string[],
        /** A test line was posted to the channel. */
        public sent: boolean,
    ) {}

    static jsonSchema = Type.Object({
        'ok': Type.Boolean(),
        'label': Type.Union([Type.String(), Type.Null()]),
        'problems': Type.Array(Type.String()),
        'sent': Type.Boolean(),
    });

    static fromJSON(json: Static<typeof ChannelCheckResult.jsonSchema>) {
        return new this(json.ok, json.label, json.problems, json.sent);
    }
}

/**
 * Asked by the dashboard: look a channel up, and post a test line to it when asked to. The
 * channel is whatever is typed in the field, saved or not.
 */
export class CheckChannelRequest {
    declare ['constructor']: typeof CheckChannelRequest;
    static type = 'request' as const;
    static src = 'control' as const;
    static dst = 'controller' as const;
    static plugin = 'chat_relay' as const;
    static permission = CHECK_CHANNEL_PERMISSION;
    static Response = ChannelCheckResult;

    constructor(
        public channel: string,
        public sendTestMessage: boolean,
    ) {}

    static jsonSchema = Type.Object({
        'channel': Type.String(),
        'sendTestMessage': Type.Boolean(),
    });

    static fromJSON(json: Static<typeof CheckChannelRequest.jsonSchema>) {
        return new this(json.channel, json.sendTestMessage);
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
    }

    interface InstanceConfigFields {
        'chat_relay.channel_id': string | null;
    }

    interface Permissions {
        'chat_relay.channel.check': never;
    }
}

/** Template for chat lines sent to Discord, and what stands in for one without `{content}`. */
export const DEFAULT_TEMPLATE = '[{instance_name}] {content}';

/** Timestamp put in front of lines sent to Discord, in the local time of the process. */
export function datetime(now = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export const plugin: lib.PluginDeclaration = {
    name: 'chat_relay',
    title: 'Chat Relay',
    description: 'Bidirectional chat relay between Factorio and Discord.',
    instanceEntrypoint: 'dist/node/src/instance.js',
    controllerEntrypoint: 'dist/node/src/controller.js',
    webEntrypoint: './web',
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
                + ' config. Host connection notices are sent here. Empty or "off" for none.',
            type: 'string',
            optional: true,
            inputComponent: CHANNEL_INPUT,
        },
        'chat_relay.message_template': {
            title: 'Message Template',
            description:
                'Template for chat lines sent to Discord. {instance_name} is replaced with the name of'
                + ' the instance and {content} with the line. Use {content} alone to leave the name out.'
                + ' A template without {content} is ignored.',
            type: 'string',
            initialValue: DEFAULT_TEMPLATE,
            inputComponent: TEMPLATE_INPUT,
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
    },
    instanceConfigFields: {
        'chat_relay.channel_id': {
            title: 'Discord Channel',
            description:
                'Channel ID this instance relays chat to and from. Empty uses the controller\'s'
                + ' chat_relay.default_channel_id; "off" relays nothing for this instance. Anyone who may'
                + ' edit this instance\'s config can connect it to any channel the bot is in.',
            type: 'string',
            optional: true,
            inputComponent: CHANNEL_INPUT,
        },
    },
    messages: [
        ChatEvent,
        ChatFromDiscordEvent,
        CheckChannelRequest,
    ],
    permissions: [
        {
            name: CHECK_CHANNEL_PERMISSION,
            title: 'Check Discord channels',
            description:
                'Look up the name of any Discord channel the bot is in, and post a test line to it,'
                + ' from the channel fields in the dashboard.',
            grantByDefault: false,
        },
    ],
    features: [
		'ScriptCommands',
	],
};
