import type * as lib from "@clusterio/lib";
import {DEFAULT_TEMPLATE} from "../index.js";
import {TIMESTAMP_STYLES, discordTimestamp, type TimestampStyle} from "./markup.js";

// A template is one line of chat with a few placeholders. Longer than this is a mistake.
export const MAX_TEMPLATE_LENGTH = 200;

/* The text of what is sent to Discord: chat lines through the template, and notices. */

const CONTENT = "{content}";

/** How `{datetime}` is written without a style of its own: the time of day, `14:32`. */
export const DEFAULT_TIMESTAMP_STYLE: TimestampStyle = "t";

// `{datetime:t}` names one of Discord's styles. With anything else after the colon it is not a placeholder.
const PLACEHOLDER = new RegExp(
	String.raw`\{(?:(instance_name|content)|datetime(?::([${TIMESTAMP_STYLES.join("")}]))?)\}`, "g",
);
const WHOLE_PLACEHOLDER = new RegExp(`^${PLACEHOLDER.source}$`);

/** True for `{instance_name}`, `{content}`, `{datetime}` and `{datetime:<style>}`. */
export function isPlaceholder(word: string): boolean {
	return WHOLE_PLACEHOLDER.test(word);
}

// A moment as `Date.prototype.toISOString` writes it, or with an offset in place of the Z.
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * When a line was said, as whole seconds since 1970, or null when `stamp` does not say. An
 * instance stamps its lines with `new Date().toISOString()`. One that runs a version from before
 * that wrote its local time without a zone, which names no moment.
 */
export function secondsOf(stamp: unknown): number | null {
	if (typeof stamp !== "string" || !ISO_MOMENT.test(stamp)) { return null; }

	const milliseconds = Date.parse(stamp);
	return Number.isFinite(milliseconds) ? Math.floor(milliseconds / 1000) : null;
}

/** The template for chat lines. Always has `{content}` in it. */
export class MessageTemplate {
	private constructor(
		private readonly text: string,
		/** True when the configured template was unusable and the default stands in for it. */
		readonly isFallback: boolean,
	) {}

	/** A template without `{content}` would post the same text for every line, so it is not used. */
	static parse(raw: unknown): MessageTemplate {
		return typeof raw === "string" && raw.includes(CONTENT)
			? new MessageTemplate(raw, false)
			: new MessageTemplate(DEFAULT_TEMPLATE, true);
	}

	/**
	 * `seconds` is when the line was said, in whole seconds since 1970. It is sent as a Discord
	 * timestamp, which every reader sees in their own time zone and language.
	 */
	render(instanceName: string, content: string, seconds: number): string {
		// One pass with a replacer function: a `$&` typed by a player is not a pattern, and a
		// `{content}` in a chat line or an instance name is not expanded again. Braces around
		// any other word are left as they are.
		return this.text.replace(PLACEHOLDER, (_match, name: string | undefined, style: TimestampStyle | undefined) => {
			if (name === "content") { return content; }
			if (name === "instance_name") { return instanceName; }
			return discordTimestamp(seconds, style ?? DEFAULT_TIMESTAMP_STYLE);
		});
	}
}

type StatusChange = `${lib.InstanceStatus}:${lib.InstanceStatus}`;

// Status changes worth a line. A controller or host restart moves instances through
// `unknown`, which is deliberately not here.
const INSTANCE_NOTICES: Partial<Record<StatusChange, string>> = {
	"starting:running": "STARTED",
	"starting:stopped": "FAILED TO START",
	"stopping:stopped": "STOPPED",
	// A crash and `instance kill` are the same status change, so the line claims neither.
	"running:stopped": "STOPPED WITHOUT SHUTTING DOWN",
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
	if (previous === undefined) { return null; }

	const notice = INSTANCE_NOTICES[`${previous}:${current}`];
	return notice ? `**INSTANCE ${instanceName} ${notice}**` : null;
}

export type HostEvent = "connect" | "drop" | "resume" | "close";

// Every event is decided here. A dropped connection is still a session that can resume,
// so only the start and the end of one get a line.
const HOST_NOTICES: Record<HostEvent, string | null> = {
	connect: "CONNECTED",
	drop: null,
	resume: null,
	close: "DISCONNECTED",
};

export function hostNotice(hostName: string, event: HostEvent): string | null {
	const notice = HOST_NOTICES[event];
	return notice ? `**HOST ${hostName} ${notice}**` : null;
}
