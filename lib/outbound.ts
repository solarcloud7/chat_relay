import {escapeMarkup} from "./markup.js";

/* What an instance sends to the controller: the lines of its game, and the queue they wait in. */

// Message body only. `.+?` (not `\S+`) so a manual save named 'my map' still parses.
const SAVE_LINE = /Saving to (.+?) \((?:non-)?blocking\)\./;

// Factorio's autosaves are literally named '_autosave1'..'_autosaveN'.
const AUTOSAVE_NAME = /^_autosave(\d+)$/;

// A blueprint that is linked in chat is a long string of its own.
const BLUEPRINT_TAG = /\[special-item=.*?\]/g;

/** A player's name as the line shows it: in a code span, which a backtick in the name would end. */
function nameSpan(name: string): string {
	return `**\`${name.replaceAll("`", "")}\`**`;
}

/**
 * The line for something a player did, or null for an action that is not relayed. `message` is
 * what Factorio wrote for the action: `Ada: hello` for chat, `Ada joined the game` for a join.
 * What the player typed is escaped, so Discord shows it as typed. `playersOnline` is the count
 * before a leave is taken off.
 */
export function actionLine(action: string, message: string, playersOnline: number): string | null {
	const text = message.trim();

	if (action === "CHAT" || action === "SHOUT") {
		const colon = text.indexOf(":");
		const name = colon === -1 ? text : text.slice(0, colon);
		const said = colon === -1 ? "" : text.slice(colon + 1).trim();

		return `${nameSpan(name)}: ${escapeMarkup(said.replace(BLUEPRINT_TAG, "<blueprint>"))}`;
	}

	if (action === "JOIN" || action === "LEAVE" || action === "KICK") {
		const space = text.indexOf(" ");
		const name = space === -1 ? text : text.slice(0, space);
		const did = space === -1 ? "" : text.slice(space + 1).trim();
		const count = playersOnline + (action === "LEAVE" ? -1 : 0);

		return `${nameSpan(name)} ${escapeMarkup(did)} (${count})`;
	}

	return null;
}

/** The line for an autosave, from the line Factorio logs for it. Null for any other log line. */
export function autosaveLine(logLine: string): string | null {
	const save = SAVE_LINE.exec(logLine.trim());
	const slot = save ? AUTOSAVE_NAME.exec(save[1]) : null;
	const number = slot ? Number(slot[1]) : 0;

	return number ? `**AUTO SAVE SLOT ${number}**` : null;
}

/** What the queue tells its owner, for the log. */
export interface QueueReport {
	/** A line could not be sent. It stays first in the queue. */
	failed(err: unknown): void;
	/** The queue is full for the first time since it was last emptied: the oldest lines go from here on. */
	full(limit: number): void;
	/** The queue was emptied after it had been full. `count` lines were dropped in between. */
	dropped(count: number): void;
}

/**
 * The lines that wait to be sent, in the order they were said. While the controller cannot be
 * reached they wait here, up to `limit` of them: past that the oldest is dropped, so an outage
 * does not grow the queue without end or post hours of old chat when it is over.
 */
export class OutboundQueue<Line> {
	private readonly lines: Line[] = [];
	private flushing = false;
	private droppedCount = 0;

	constructor(
		private readonly limit: number,
		/** Sends one line. It may throw, or reject, when the line could not be sent. */
		private readonly send: (line: Line) => unknown,
		private readonly connected: () => boolean,
		private readonly report: QueueReport,
	) {}

	get length(): number {
		return this.lines.length;
	}

	push(line: Line): void {
		while (this.lines.length >= this.limit) {
			this.lines.shift();
			if (this.droppedCount === 0) { this.report.full(this.limit); }
			this.droppedCount += 1;
		}

		this.lines.push(line);
	}

	/** Send what is waiting, oldest first, until the queue is empty or a line cannot be sent. */
	async flush(): Promise<void> {
		if (this.flushing || !this.connected()) { return; }

		this.flushing = true;

		try {
			while (this.connected()) {
				// Taken off before it is sent: a line that is pushed meanwhile can then only drop
				// lines that still wait, and never the one that is on its way.
				const line = this.lines.shift();
				if (line === undefined) { break; }

				try {
					await this.send(line);
				} catch (err) {
					this.lines.unshift(line);
					this.report.failed(err);
					return;
				}
			}

			if (this.lines.length === 0 && this.droppedCount > 0) {
				this.report.dropped(this.droppedCount);
				this.droppedCount = 0;
			}
		} finally {
			this.flushing = false;
		}
	}
}
