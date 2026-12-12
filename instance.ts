import type {InstancePluginContext} from "@clusterio/host";
import * as lib from "@clusterio/lib";
import {ChatEvent, ChatFromDiscordEvent, InviteNoticeEvent, sanitiseForFactorio} from "./index.js";
import {inviteUrl, parseInviteSetting, type InviteCode} from "./lib/invites.js";
import {OutboundQueue, actionLine, autosaveLine} from "./lib/outbound.js";

interface ChatMessage {
	/** When the line was said, as `Date.prototype.toISOString` writes it. */
	datetime: string;
	message: string;
}

// How many lines wait for a controller that cannot be reached. Past that the oldest is dropped.
const QUEUE_LIMIT = 200;

/** The command that prints the invite to one player, and to nobody when they have left again. */
export function inviteNoticeCommand(playerName: string, code: InviteCode): string {
	const line = `Join us on Discord: ${inviteUrl(code)}`;
	return `/sc local player = game.get_player("${lib.escapeString(playerName)}") ` +
		`if player and player.connected then player.print("${lib.escapeString(line)}") end`;
}

export default async function(context: InstancePluginContext) {
	const {instance, host, plugin, logger} = context;
	const queue = new OutboundQueue<ChatMessage>(
		QUEUE_LIMIT,
		({datetime, message}) => instance.sendTo("controller", new ChatEvent(instance.name, datetime, message)),
		() => host.connector.connected,
		{
			failed: err => logger.warn(`[Chat Relay] Failed to send chat to controller: ${err}`),
			full: limit => logger.warn(
				`[Chat Relay] ${limit} lines wait for the controller, which cannot be reached.` +
				" The oldest are dropped from here on.",
			),
			dropped: count => logger.warn(
				`[Chat Relay] ${count} lines were dropped while the controller could not be reached.`,
			),
		},
	);

	// Log-once guard: a busy channel plus a stopped instance or dead RCON would
	// otherwise write one error per message. Re-armed on controller connect.
	const warnedPrintFail = new Set<string>();

	const wait = (message: string) => queue.push({datetime: new Date().toISOString(), message});

	instance.hooks.controllerConnectionEvent.attach(plugin.name, async (event) => {
		if (event === "connect") {
			warnedPrintFail.clear();
			await queue.flush();
		}
	});

	instance.hooks.output.attach(plugin.name, async (output) => {
		if (output.type === "action") {
			const line = actionLine(output.action, output.message, instance.playersOnline.size);
			if (line !== null) { wait(line); }

			// Also after an action that is not relayed: a line that could not be sent is tried again.
			await queue.flush();
		} else if (output.type === "log") {
			const line = autosaveLine(output.message);
			if (line === null) { return; }

			wait(line);
			await queue.flush();
		}
	});

	instance.handle(ChatFromDiscordEvent, async (event: ChatFromDiscordEvent) => {
		// Sanitised here, and nowhere before: any producer can publish this event, and this is
		// the process that actually calls game.print.
		const author = sanitiseForFactorio(event.author_name, 40);
		const message = sanitiseForFactorio(event.message);
		if (!message) { return; }

		const line = `[DC] ${author}: ${message}`;

		try {
			// game.print reaches every player and does NOT fire on_console_chat,
			// so this cannot echo back out through the outbound half.
			await instance.sendRcon(`/sc game.print("${lib.escapeString(line)}")`);
			logger.info(`[Chat Relay] ${line}`);
		} catch (err) {
			if (!warnedPrintFail.has(instance.name)) {
				warnedPrintFail.add(instance.name);
				logger.error(`[Chat Relay] Failed to print Discord message in game:\n${(err as Error).stack}`);
			}
		}
	});

	instance.handle(InviteNoticeEvent, async (event: InviteNoticeEvent) => {
		// Read again here: any producer can publish this event, and this is the process
		// that puts the text in a command.
		const setting = parseInviteSetting(event.invite);
		const player = sanitiseForFactorio(event.player_name, 60);
		if (setting.kind !== "invite" || !player) { return; }

		try {
			await instance.sendRcon(inviteNoticeCommand(player, setting.code));
		} catch (err) {
			logger.warn(`[Chat Relay] Failed to print the Discord invite to ${player}: ${(err as Error).message}`);
		}
	});
}
