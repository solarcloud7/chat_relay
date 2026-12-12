import {useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode} from "react";
import {RobotOutlined, SyncOutlined} from "@ant-design/icons";
import {Avatar, Button, Card, Form, Input, Space, Spin, Switch, Table, Typography} from "antd";
import {ControlContext, PageHeader, PageLayout, SectionHeader, useAccount, useInstances} from "@clusterio/web_ui";
import {parseChannelSetting} from "../lib/channels.js";
import {
	BotStatus, BotStatusRequest, CHECK_CHANNEL_PERMISSION, CheckChannelRequest, CheckInviteRequest,
	ListChannelsRequest, ListServersRequest, botAvatarUrl, botView, cleanTokenInput, type ChannelCheckResult,
	type ChannelListResult, type InviteCheckResult, type ServerListResult,
} from "../index.js";
import {parseInviteSetting} from "../lib/invites.js";
import {LookupCache, saveable} from "../lib/lookups.js";
import {isIncomplete} from "../lib/places.js";
import {
	DEFAULT_CHANNEL, HOST_NOTICES, INSTANCE_CHANNEL, INSTANCE_NOTICES, INVITE, TEMPLATE, TOKEN, type Edit,
	type Owner, type Value,
} from "../lib/settings.js";
import {
	ChannelIdField, ChannelSelect, LookupContext, ServerSelect, type ChannelCellProps, type Lookups,
} from "./ChannelInput.js";
import {InviteField} from "./InviteInput.js";
import {TemplateField} from "./TemplateInput.js";
import {useRelaySettings} from "./useRelaySettings.js";

const {Paragraph, Text} = Typography;

const TOKEN_PAGE = "https://discord.com/developers/applications";

const channelFieldOf = (owner: Owner) => (owner === null ? DEFAULT_CHANNEL : INSTANCE_CHANNEL);

/** The default, which is the first row, or one instance. */
interface Row {
	key: string;
	owner: Owner;
	name: string;
	/** The config of the instance could not be read, so the row shows nothing of it. */
	unread?: boolean;
}

const DEFAULT_ROW: Row = {key: "default", owner: null, name: "Default"};

/** The channel or invite an edit holds, with the cache that knows about it. */
function lookupOf({field, value}: Edit, lookups: Lookups) {
	if (field === DEFAULT_CHANNEL || field === INSTANCE_CHANNEL) {
		const setting = parseChannelSetting(value);
		const key = setting.kind === "channel" ? setting.id : null;
		return {invalid: setting.kind === "invalid", cache: lookups.channels, key};
	}
	if (field === INVITE) {
		const setting = parseInviteSetting(value);
		const key = setting.kind === "invite" ? setting.code : null;
		return {invalid: setting.kind === "invalid", cache: lookups.invites, key};
	}
	return null;
}

/** An edit that is known not to work: it is not a channel or invite, or Discord refused it. */
function isRefused(edit: Edit, lookups: Lookups): boolean {
	const lookup = lookupOf(edit, lookups);
	if (!lookup) { return false; }
	return lookup.invalid || (lookup.key !== null && saveable(lookup.cache.get(lookup.key)) === "no");
}

/** Why no bot is connected, in a few words, beside the token field. */
function BotLine({bot}: {bot: BotStatus | null}) {
	switch (bot?.state) {
		case "connecting":
			return <Space size={6}><Spin size="small" /><Text type="secondary">Connecting</Text></Space>;
		case "no_token":
			return <Text type="secondary">No token stored</Text>;
		case "refused":
			return <Text type="danger">Discord refused the token</Text>;
		case "unreachable":
			return <Text type="warning">Discord could not be reached</Text>;
		default:
			return null;
	}
}

/**
 * A part of the page: its name, then its settings in a card, as the config of a controller or
 * an instance is shown on its page.
 */
function Section({title, children}: {title: string, children: ReactNode}) {
	return <>
		<SectionHeader title={title} />
		<Card size="small">
			<Form layout="horizontal" labelCol={{flex: "220px"}} labelAlign="left" labelWrap colon={false}>
				{children}
			</Form>
		</Card>
	</>;
}

interface BotRowProps {
	bot: BotStatus | null;
	/** Whether the controller has said how the bot stands, or the question is over without an answer. */
	answered: boolean;
	/** The controller was asked how the bot stands, and the question failed. */
	failed: boolean;
	/** Whether a new token was asked for. */
	rotating: boolean;
	/** The token that is typed. */
	token: string;
	mayWrite: boolean;
	onToken: (token: string | null) => void;
	onRotate: (rotating: boolean) => void;
	/** Ask the controller again how the bot stands. */
	onRecheck: () => void;
}

/**
 * The bot: its picture and name while it is connected, with a button to replace its token, and
 * the field a token is pasted into while it is not.
 */
function BotRow({bot, answered, failed, rotating, token, mayWrite, onToken, onRotate, onRecheck}: BotRowProps) {
	const view = botView({answered, bot, failed, replacing: rotating || token !== ""});
	const connected = bot?.state === "connected";
	const intent = connected && bot.readsMessages === false && <Text type="warning">
		The bot does not have the Message Content intent, so nothing written in Discord reaches the
		game. Turn it on, on the Bot page of the Discord Developer Portal, then
		{" "}
		<Button type="link" size="small" className="cr-inline-link" onClick={onRecheck}>check again</Button>.
	</Text>;
	// Without the intent the gateway is refused too, which the line above already says.
	const deaf = connected && bot.readsMessages !== false && bot.inbound === "down" && <Text type="warning">
		Nothing written in Discord reaches the game right now: Discord closed the connection it arrives
		over, or would not open it. The bot asks for it again by itself.
		{" "}
		<Button type="link" size="small" className="cr-inline-link" onClick={onRecheck}>Check again</Button>
	</Text>;
	const warning = intent || deaf;

	if (view !== "field") {
		return <Form.Item label="Bot" extra={warning || undefined}>
			<Space wrap>
				{view === "connecting" && <BotLine bot={bot} />}
				{view === "unknown" && <>
					<Text type="warning">The controller did not say how the bot stands.</Text>
					<Button size="small" onClick={onRecheck}>Ask again</Button>
					{mayWrite && <Button size="small" onClick={() => onRotate(true)}>Enter a token</Button>}
				</>}
				{view === "bot" && <>
					<Avatar size="small" src={botAvatarUrl(bot)} icon={<RobotOutlined />} alt="" />
					<Text strong>{bot?.name}</Text>
					<Text type="success">Connected</Text>
					{mayWrite && <Button size="small" icon={<SyncOutlined />} onClick={() => onRotate(true)}>
						Rotate token
					</Button>}
				</>}
			</Space>
		</Form.Item>;
	}

	// A token that is typed for a bot that works, or that was asked for, can be given up: the
	// bot stays as it is.
	const cancel = () => {
		onToken(null);
		onRotate(false);
	};

	return <Form.Item
		label="Bot token"
		htmlFor="cr-token"
		extra={<Space direction="vertical" size={0}>
			<span>
				Find your token on the Bot page of
				the <a href={TOKEN_PAGE} target="_blank" rel="noreferrer">Discord Developer Portal</a>.
			</span>
			{warning}
		</Space>}
	>
		<Space wrap>
			<Input.Password
				id="cr-token"
				className="cr-token"
				autoComplete="new-password"
				autoFocus={rotating}
				value={token}
				status={bot?.state === "refused" && token === "" ? "error" : undefined}
				placeholder={connected ? "Paste a new token to replace the stored one" : "Paste the token of your bot"}
				disabled={!mayWrite}
				onChange={event => onToken(cleanTokenInput(event.target.value) || null)}
			/>
			{connected || rotating ? <Button size="small" onClick={cancel}>Cancel</Button> : <BotLine bot={bot} />}
		</Space>
	</Form.Item>;
}

interface ActionsProps {
	/** What has an unsaved change, by name. Empty when nothing has. */
	changed: string;
	/** What holds a value that cannot be used, by name. Empty when nothing does. */
	refused: string;
	/** The rows with a server and no channel, by name. Empty when there are none. */
	incomplete: string;
	saving: boolean;
	onDiscard: () => void;
	onSave: () => void;
}

/** In the page's header: whether anything is unsaved, and the buttons that drop or store it. */
function Actions({changed, refused, incomplete, saving, onDiscard, onSave}: ActionsProps) {
	const dirty = changed !== "" || incomplete !== "";
	let status = <Text type="secondary">All changes saved</Text>;
	if (refused !== "") {
		status = <Text type="danger">{refused}: a value that cannot be used is not saved.</Text>;
	} else if (incomplete !== "") {
		status = <Text type="warning">{incomplete}: choose a channel, or clear the server.</Text>;
	} else if (dirty) {
		status = <Text type="warning">Unsaved changes: {changed}</Text>;
	}
	const blocked = changed === "" || refused !== "" || incomplete !== "";

	return <Space wrap>
		<span role="status">{status}</span>
		<Button disabled={!dirty || saving} onClick={onDiscard}>Discard changes</Button>
		<Button type="primary" disabled={blocked} loading={saving} onClick={onSave}>Save changes</Button>
	</Space>;
}

interface ChannelsTableProps {
	rows: Row[];
	/** The channel of a row, as its three cells take it. */
	channelOf: (row: Row) => ChannelCellProps;
	/** Read the configs again, for a row whose config could not be read. */
	onRetry: () => void;
}

/** The default and every instance: the server, channel and channel ID of each. */
function ChannelsTable({rows, channelOf, onRetry}: ChannelsTableProps) {
	return <Table
		pagination={false}
		rowKey="key"
		scroll={{x: "max-content"}}
		dataSource={rows}
		columns={[
			{
				title: "Instance",
				render: (_, row) => {
					if (row.owner === null) { return <Text strong>{row.name}</Text>; }
					if (!row.unread) { return row.name; }

					// Its cells are empty and cannot be typed in: empty, they would read as the default.
					return <Space size="small" wrap>
						{row.name}
						<Text type="danger">settings could not be read</Text>
						<Button type="link" size="small" className="cr-inline-link" onClick={onRetry}>Try again</Button>
					</Space>;
				},
			},
			{title: "Discord server", render: (_, row) => <ServerSelect {...channelOf(row)} />},
			{title: "Channel", render: (_, row) => <ChannelSelect {...channelOf(row)} />},
			{title: "Channel ID", render: (_, row) => <ChannelIdField {...channelOf(row)} />},
		]}
	/>;
}

/**
 * The plugin's own page, and the only place in the dashboard where its settings are entered:
 * the bot token, the default Discord channel and invite with those of every instance under
 * them, and how lines are written. It edits the controller config and each instance's own
 * config, so nothing is stored twice.
 */
export default function RelayPage() {
	const control = useContext(ControlContext);
	const account = useAccount();
	const [instances] = useInstances();
	const [leftDefault, setLeftDefault] = useState<{channel: Value} | null>(null);
	const [bot, setBot] = useState<BotStatus | null>(null);
	const [botAnswered, setBotAnswered] = useState(false);
	const [botFailed, setBotFailed] = useState(false);
	const [botAsked, setBotAsked] = useState(0);
	const [rotating, setRotating] = useState(false);
	// The server chosen in a row's dropdown, by the row's key. It is stored nowhere: a row holds
	// one from when another server is chosen until its ID is typed over.
	const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map());

	// Without the controller config there are no defaults to show, and without the instance
	// configs no instances.
	const canReadController = Boolean(account.hasPermission("core.controller.get_config"));
	const canWriteController = Boolean(account.hasPermission("core.controller.update_config"));
	const canReadInstances = Boolean(account.hasPermission("core.instance.get_config"));
	const canWriteInstances = Boolean(account.hasPermission("core.instance.update_config"));
	const canAskBot = Boolean(account.hasPermission(CHECK_CHANNEL_PERMISSION));

	// One answer per channel and invite, shared by every row that shows it.
	const lookups = useMemo<Lookups>(() => ({
		channels: new LookupCache<ChannelCheckResult>(id => control.send(new CheckChannelRequest(id))),
		invites: new LookupCache<InviteCheckResult>(code => control.send(new CheckInviteRequest(code))),
		servers: new LookupCache<ServerListResult>(() => control.send(new ListServersRequest())),
		serverChannels: new LookupCache<ChannelListResult>(id => control.send(new ListChannelsRequest(id))),
	}), [control]);
	// Whether Save is offered depends on the answers, so the page is drawn again when one arrives.
	useSyncExternalStore(lookups.channels.subscribe, lookups.channels.getVersion);
	useSyncExternalStore(lookups.invites.subscribe, lookups.invites.getVersion);

	// Templates are never started, so they relay nothing.
	const relaying = canReadInstances
		? [...instances.values()]
			.filter(instance => !instance.isTemplate)
			.sort((a, b) => a.name.localeCompare(b.name))
		: [];
	const settings = useRelaySettings(relaying.map(instance => instance.id), canReadController);
	const {get, set, savedOf, edits} = settings;

	const instanceRows: Row[] = relaying.map(instance => ({
		key: String(instance.id), owner: instance.id, name: instance.name, unread: settings.unread.has(instance.id),
	}));
	const rows = canReadController ? [DEFAULT_ROW, ...instanceRows] : instanceRows;

	// Whether the stored token works. An account that may not ask sees the field alone.
	useEffect(() => {
		let current = true;
		const answer = (status: BotStatus | null, failed: boolean) => {
			if (current) {
				setBot(status);
				setBotFailed(failed);
				setBotAnswered(true);
			}
		};

		if (canAskBot) {
			// A question that fails is not an account that may not ask: the row says so, and asks again.
			control.send(new BotStatusRequest()).then(status => answer(status, false), () => answer(null, true));
		} else {
			Promise.resolve().then(() => answer(null, false));
		}

		return () => { current = false; };
	}, [control, botAsked, canAskBot]);

	// A token that was just stored is still being tried: ask again until Discord has answered.
	useEffect(() => {
		if (bot?.state !== "connecting") { return undefined; }

		const timer = setTimeout(() => setBotAsked(count => count + 1), 1000);
		return () => clearTimeout(timer);
	}, [bot]);

	// What a channel lookup says depends on which bot asks, and whether one is connected.
	const connection = bot ? `${bot.state}/${bot.name ?? ""}` : null;
	const lastConnection = useRef(connection);
	useEffect(() => {
		if (lastConnection.current !== null && lastConnection.current !== connection) {
			lookups.channels.clear();
			lookups.invites.clear();
			lookups.servers.clear();
			lookups.serverChannels.clear();
		}
		lastConnection.current = connection;
	}, [lookups, connection]);

	const text = (owner: Owner, field: string) => {
		const value = get(owner, field);
		return typeof value === "string" ? value : null;
	};

	const mayEdit = (owner: Owner) => (owner === null ? canWriteController : canWriteInstances);
	// What an instance row with an empty field uses: the default as it was when its field was last
	// left, saved or not. A default that is still being typed is not shown in every row.
	const fallback = leftDefault ?? {channel: savedOf(null, DEFAULT_CHANNEL)};
	const leaveDefault = () => setLeftDefault({channel: get(null, DEFAULT_CHANNEL)});
	const fallbackOf = (value: Value) => (typeof value === "string" ? value : null);
	// An instance row uses the default when the account may read it. The default row has none,
	// and neither has a row whose own setting is not known.
	const inherits = (row: Row) => row.owner !== null && canReadController && !row.unread;

	const nameOf = ({owner, field}: Edit) => {
		if (owner !== null) { return rows.find(row => row.owner === owner)?.name ?? String(owner); }
		if (field === TOKEN) { return "Bot token"; }
		if (field === TEMPLATE) { return "Message template"; }
		if (field === INVITE) { return "Invite"; }
		return field === DEFAULT_CHANNEL ? "Default" : "Notices";
	};
	const names = (list: readonly Edit[]) => [...new Set(list.map(nameOf))].join(", ");
	const changed = [...edits.values()];
	const refused = changed.filter(edit => isRefused(edit, lookups));
	// A row with a server and no channel is not a setting: stored, it would be an empty row.
	const incomplete = rows.filter((row) => {
		const setting = parseChannelSetting(get(row.owner, channelFieldOf(row.owner)));
		return isIncomplete(setting, picked.get(row.key) ?? null);
	});

	/**
	 * Store every value that was changed. Each channel and invite among them is looked up
	 * first, and nothing is stored while one of them cannot be used: its field then says so.
	 */
	const save = async () => {
		if (incomplete.length > 0) { return; }

		await settings.save({
			isRefused: async (edit) => {
				const lookup = lookupOf(edit, lookups);
				if (!lookup) { return false; }
				return lookup.invalid
					|| (lookup.key !== null && saveable(await lookup.cache.settled(lookup.key)) === "no");
			},
			onTokenStored: () => {
				setBot(new BotStatus("connecting", null, null));
				setBotFailed(false);
				setRotating(false);
			},
			// What is stored has a channel, which says its server.
			onAllStored: () => setPicked(new Map()),
		});
	};

	const pick = (row: Row, server: string | null) => setPicked((before) => {
		const next = new Map(before);
		if (server === null) {
			next.delete(row.key);
		} else {
			next.set(row.key, server);
		}
		return next;
	});
	const channelOf = (row: Row): ChannelCellProps => ({
		value: text(row.owner, channelFieldOf(row.owner)),
		disabled: !mayEdit(row.owner) || row.unread === true,
		placeholder: row.owner === null ? "Channel ID" : "",
		fallback: inherits(row) ? fallbackOf(fallback.channel) : undefined,
		picked: picked.get(row.key) ?? null,
		onType: (value) => {
			set(row.owner, channelFieldOf(row.owner), value);
			pick(row, null);
		},
		onChoose: (value, server) => {
			set(row.owner, channelFieldOf(row.owner), value);
			pick(row, server);
			// A default that is chosen is not still being typed: the rows behind it show it at once.
			if (row.owner === null) { setLeftDefault({channel: value}); }
		},
		onLeave: row.owner === null ? leaveDefault : undefined,
	});

	const typedToken = text(null, TOKEN) ?? "";
	// Every edit is dropped, and the instance rows show the stored default again.
	const discard = () => {
		settings.discard();
		setLeftDefault(null);
		setRotating(false);
		setPicked(new Map());
	};

	// Most of the page is the controller's settings, and every instance row falls back on them.
	const controllerUnread = settings.unread.has(null);
	const shown = settings.loaded && !controllerUnread;

	return <PageLayout nav={[{name: "Chat Relay"}]}>
		<PageHeader
			title="Chat Relay"
			extra={shown && (canWriteController || canWriteInstances) ? <Actions
				changed={names(changed)}
				refused={names(refused)}
				incomplete={incomplete.map(row => row.name).join(", ")}
				saving={settings.saving}
				onDiscard={discard}
				onSave={save}
			/> : undefined}
		/>
		{!settings.loaded && <Spin />}
		{settings.loaded && controllerUnread && <Paragraph type="danger">
			The settings of the controller could not be read.
			{" "}
			<Button type="link" size="small" className="cr-inline-link" onClick={settings.reload}>Try again</Button>
		</Paragraph>}
		{shown && <LookupContext.Provider value={lookups}>
			{(canReadController || canWriteController) && <Section title="Discord bot">
				<BotRow
					bot={bot}
					answered={botAnswered}
					failed={botFailed}
					rotating={rotating}
					token={typedToken}
					mayWrite={canWriteController}
					onToken={token => set(null, TOKEN, token)}
					onRotate={setRotating}
					onRecheck={() => setBotAsked(count => count + 1)}
				/>
			</Section>}

			{canReadController && <Section title="Discord invite">
				<Form.Item
					label="Invite"
					htmlFor="cr-invite"
					tooltip="Shown as a link to each player who joins, on every instance. Empty for none."
				>
					<InviteField
						id="cr-invite"
						value={text(null, INVITE)}
						onChange={value => set(null, INVITE, value)}
						disabled={!canWriteController}
					/>
				</Form.Item>
			</Section>}

			<SectionHeader title="Channels" />
			<Paragraph type="secondary">An empty row uses the default. Off means none.</Paragraph>
			<ChannelsTable rows={rows} channelOf={channelOf} onRetry={settings.reload} />

			{canReadController && <Section title="Messages">
				<Form.Item label="Message template" htmlFor="cr-template">
					<TemplateField
						id="cr-template"
						value={text(null, TEMPLATE) ?? ""}
						onChange={value => set(null, TEMPLATE, value === "" ? null : value)}
						disabled={!canWriteController}
					/>
				</Form.Item>
				<Form.Item
					label="Notify instance status"
					htmlFor="cr-instance-notices"
					tooltip="A line in the channel of an instance when it starts, stops or fails to start."
				>
					<Switch
						id="cr-instance-notices"
						checked={get(null, INSTANCE_NOTICES) === true}
						disabled={!canWriteController}
						onChange={checked => set(null, INSTANCE_NOTICES, checked)}
					/>
				</Form.Item>
				<Form.Item
					label="Notify host connections"
					htmlFor="cr-host-notices"
					tooltip="A line in the default channel when a host connects or disconnects."
				>
					<Switch
						id="cr-host-notices"
						checked={get(null, HOST_NOTICES) === true}
						disabled={!canWriteController}
						onChange={checked => set(null, HOST_NOTICES, checked)}
					/>
				</Form.Item>
			</Section>}
		</LookupContext.Provider>}
	</PageLayout>;
}
