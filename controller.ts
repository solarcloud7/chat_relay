import type {ControllerPluginContext, InstanceRecord} from "@clusterio/controller";
import type * as lib from "@clusterio/lib";
import {DiscordBot} from "./discord/index.js";
import type {InstanceView} from "./lib/channels.js";
import {
	BotStatusRequest, ChannelCheckResult, ChannelListResult, ChatEvent, ChatFromDiscordEvent,
	CheckChannelRequest, CheckInviteRequest, InviteCheckResult, InviteNoticeEvent, ListChannelsRequest,
	ListServersRequest, ServerListResult,
} from "./index.js";
import {inviteOf, inviteUrl} from "./lib/invites.js";
import {secondsOf} from "./lib/messages.js";
import {Relay} from "./relay.js";

// Controller-side half of the chat relay: it hands the cluster to the relay (relay.ts), tells it
// what happens there, and answers what the dashboard asks.
//

// The controller settings that are only checked, with nothing to reconnect, when one changes.
const SETTINGS_CHECKED: ReadonlySet<string> = new Set([
	"chat_relay.message_template", "chat_relay.discord_invite",
]);

export default async function(context: ControllerPluginContext) {
	const {controller, logger, plugin} = context;

	const viewOf = (instance: Readonly<InstanceRecord>): InstanceView => ({
		id: instance.id,
		name: instance.config.get("instance.name"),
		running: instance.status === "running",
		channel: instance.config.get("chat_relay.channel_id"),
	});

	// The connection to Discord. A line that is written there arrives at the relay.
	const bot = new DiscordBot(logger, message => relay.receive(message), () => relay.gatewayLost());

	const relay = new Relay(bot, {
		config: () => ({
			token: controller.config.get("chat_relay.discord_bot_token") ?? undefined,
			defaultChannel: controller.config.get("chat_relay.default_channel_id"),
			template: controller.config.get("chat_relay.message_template"),
			invite: controller.config.get("chat_relay.discord_invite"),
			instanceNotices: controller.config.get("chat_relay.notify_instance_status"),
			hostNotices: controller.config.get("chat_relay.notify_host_connections"),
		}),
		instances: () => {
			const instances: InstanceView[] = [];
			for (const instance of controller.instances.values()) {
				// A template is never started, so it has no chat and needs no channel of its own.
				if (instance.status === "deleted" || instance.config.get("instance.is_template")) { continue; }
				instances.push(viewOf(instance));
			}
			return instances;
		},
		print: async (instanceId, authorName, message) => {
			await controller.sendTo({instanceId}, new ChatFromDiscordEvent(authorName, message));
		},
	}, logger);

	controller.handle(ChatEvent, async (request: ChatEvent, src: lib.Address) => {
		// The address the event arrived from says which instance sent it. The name in
		// the payload is only what that instance called itself when it queued the line.
		const instance = controller.instances.get(src.id);
		if (!instance) { return; }

		// A line is stamped by the instance when it is said, and may arrive later. A stamp that
		// names no moment is from an instance on an older version: the line is given the time now.
		const seconds = secondsOf(request.datetime) ?? Math.floor(Date.now() / 1000);
		await relay.chat(viewOf(instance), seconds, request.message);
	});

	// The top of the plugin's page: whether the token that is stored works.
	controller.handle(BotStatusRequest, () => relay.botStatus());

	// The dashboard's channel fields: the server and channel of what is typed there.
	controller.handle(CheckChannelRequest, async (request: CheckChannelRequest) => {
		const check = await bot.checkChannel(request.channel);
		return new ChannelCheckResult(check.verdict, check.brief, check.label, [...check.problems], check.place);
	});

	// The dashboard's server dropdowns: the servers the bot is in.
	controller.handle(ListServersRequest, async () => {
		const servers = await bot.listServers();
		return new ServerListResult(servers !== null, servers ?? []);
	});

	// The dashboard's channel dropdowns: the channels of one server that the bot can use.
	controller.handle(ListChannelsRequest, async (request: ListChannelsRequest) => {
		const channels = await bot.listChannels(request.server);
		return new ChannelListResult(channels !== null, channels ?? []);
	});

	// The dashboard's invite fields: where the link that is typed there leads.
	controller.handle(CheckInviteRequest, async (request: CheckInviteRequest) => {
		const check = await bot.checkInvite(request.invite);
		return new InviteCheckResult(
			check.verdict, check.brief, [...check.problems], check.place, check.members, check.online,
			check.expiresAt,
		);
	});

	// A player who joins is told where the Discord server is, by the instance they joined. The
	// invite is one for the cluster: set, every instance prints it.
	controller.hooks.playerEvent.attach(plugin.name, async (instance, event) => {
		if (event.type !== "join") { return; }

		const code = inviteOf(controller.config.get("chat_relay.discord_invite"));
		if (!code) { return; }

		try {
			await controller.sendTo({instanceId: instance.id}, new InviteNoticeEvent(event.name, inviteUrl(code)));
		} catch (err) {
			logger.warn(`[Chat Relay] The invite could not be sent to ${event.name}: ${(err as Error).message}`);
		}
	});

	controller.config.on("fieldChanged", (field) => {
		if (field === "chat_relay.discord_bot_token") {
			relay.tokenChanged();
		} else if (field === "chat_relay.default_channel_id") {
			relay.channelsChanged();
		} else if (SETTINGS_CHECKED.has(field)) {
			relay.settingsChanged();
		}
	});

	controller.hooks.instanceConfigFieldChanged.attach(plugin.name, async (_instance, field) => {
		// The name is in the check lines, so a rename is a change too.
		if (field === "chat_relay.channel_id" || field === "instance.name") { relay.channelsChanged(); }
	});

	controller.hooks.instanceStatusChanged.attach(plugin.name, async (instance, prev) => {
		relay.instanceStatusChanged(viewOf(instance), prev ?? undefined, instance.status);
	});

	controller.hooks.hostConnectionEvent.attach(plugin.name, async (connection, event) => {
		relay.hostEvent(controller.hosts.get(connection.id)?.name ?? String(connection.id), event);
	});

	controller.hooks.shutdown.attach(plugin.name, () => relay.shutdown());

	await relay.start();
}
