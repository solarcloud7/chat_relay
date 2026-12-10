import type * as lib from '@clusterio/lib';
import {DEFAULT_TEMPLATE} from './index.js';

/* The text of what is sent to Discord: chat lines through the template, and notices. */

const CONTENT = '{content}';
const PLACEHOLDER = /\{(instance_name|content)\}/g;

/** The template for chat lines. Always has `{content}` in it. */
export class MessageTemplate {
    private constructor(
        private readonly text: string,
        /** True when the configured template was unusable and the default stands in for it. */
        readonly isFallback: boolean,
    ) {}

    /** A template without `{content}` would post the same text for every line, so it is not used. */
    static parse(raw: unknown): MessageTemplate {
        return typeof raw === 'string' && raw.includes(CONTENT)
            ? new MessageTemplate(raw, false)
            : new MessageTemplate(DEFAULT_TEMPLATE, true);
    }

    render(instanceName: string, content: string): string {
        // One pass with a replacer function: a `$&` typed by a player is not a pattern, and a
        // `{content}` in a chat line or an instance name is not expanded again. Braces around
        // any other word are left as they are.
        return this.text.replace(PLACEHOLDER, (_match, name: string) => (
            name === 'content' ? content : instanceName
        ));
    }
}

type StatusChange = `${lib.InstanceStatus}:${lib.InstanceStatus}`;

// Status changes worth a line. A controller or host restart moves instances through
// `unknown`, which is deliberately not here.
const INSTANCE_NOTICES: Partial<Record<StatusChange, string>> = {
    'starting:running': 'STARTED',
    'starting:stopped': 'FAILED TO START',
    'stopping:stopped': 'STOPPED',
    // A crash and `instance kill` are the same status change, so the line claims neither.
    'running:stopped': 'STOPPED WITHOUT SHUTTING DOWN',
};

/**
 * The line for an instance's status change, or null when it is not worth one. The name is
 * part of the line and the template is not used: on a shared channel the name has to be
 * there whatever the template says.
 */
export function instanceNotice(
    instanceName: string,
    previous: lib.InstanceStatus | undefined,
    current: lib.InstanceStatus,
): string | null {
    if (previous === undefined) return null;

    const notice = INSTANCE_NOTICES[`${previous}:${current}`];
    return notice ? `**INSTANCE ${instanceName} ${notice}**` : null;
}

export type HostEvent = 'connect' | 'drop' | 'resume' | 'close';

// Every event is decided here. A dropped connection is still a session that can resume,
// so only the start and the end of one get a line.
const HOST_NOTICES: Record<HostEvent, string | null> = {
    connect: 'CONNECTED',
    drop: null,
    resume: null,
    close: 'DISCONNECTED',
};

export function hostNotice(hostName: string, event: HostEvent): string | null {
    const notice = HOST_NOTICES[event];
    return notice ? `**HOST ${hostName} ${notice}**` : null;
}
