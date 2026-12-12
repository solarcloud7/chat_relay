import {createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode} from "react";
import {Avatar, Input, Select, Space, Spin, Typography, type SelectProps} from "antd";
import {cleanChannelInput, parseChannelSetting} from "../lib/channels.js";
import {
	discordImageUrl, type ChannelCheckResult, type ChannelEntry, type ChannelListResult, type ChannelPlace,
	type CheckVerdict, type InviteCheckResult, type ServerEntry, type ServerListResult,
} from "../index.js";
import type {Lookup, LookupCache} from "../lib/lookups.js";
import {OFF_CHOICE, rowChannel, type RowChannel} from "../lib/places.js";

const {Text} = Typography;

/** What the page has been told about the channels and invites in its fields. */
export interface Lookups {
	readonly channels: LookupCache<ChannelCheckResult>;
	readonly invites: LookupCache<InviteCheckResult>;
	/** The servers the bot is in, under the one key `ALL_SERVERS`. */
	readonly servers: LookupCache<ServerListResult>;
	/** The channels of a server that the bot can use, by the server's ID. */
	readonly serverChannels: LookupCache<ChannelListResult>;
}

export const ALL_SERVERS = "all";

/** Set by the page that holds the fields. */
export const LookupContext = createContext<Lookups | null>(null);

export function useLookups(): Lookups {
	const lookups = useContext(LookupContext);
	if (!lookups) { throw new Error("A channel or invite field needs a LookupContext around it"); }
	return lookups;
}

/** The entry of one value, asked about when nobody has yet. Null is no value to ask about. */
export function useLookup<T>(cache: LookupCache<T>, key: string | null): Lookup<T> | undefined {
	const version = useSyncExternalStore(cache.subscribe, cache.getVersion);

	// Also after the cache was cleared: the value is still shown, so it is asked about again.
	useEffect(() => {
		if (key !== null) { cache.request(key); }
	}, [cache, key, version]);

	return key === null ? undefined : cache.get(key);
}

/** The address of a server's icon. */
const guildIconUrl = (guildId: string, icon: string | null) => discordImageUrl("icons", guildId, icon);

/** What Discord shows for a server without an icon: the first letter of each word of its name. */
function initials(name: string): string {
	return name.split(/\s+/).map(word => word.charAt(0)).join("").slice(0, 3);
}

/** The server, with its icon, and the channel in it when there is one to name. */
export function ServerBadge({place}: {place: ChannelPlace}) {
	const icon = guildIconUrl(place.guildId, place.guildIcon);

	return <Space size="small" align="center">
		<Avatar shape="square" size="small" src={icon} alt="" className="cr-server-icon">
			{initials(place.guildName)}
		</Avatar>
		<Text>{place.guildName}</Text>
		{place.channelName !== "" && <Text code>#{place.channelName}</Text>}
	</Space>;
}

/**
 * What a field is asked about: its text once the field is left, not every key typed into it.
 * A text the field is given while it is not being typed in, such as the saved one, counts at
 * once. Enter leaves the field.
 */
export function useSettled<T>(value: T) {
	const [focused, setFocused] = useState(false);
	const [settled, setSettled] = useState(value);

	useEffect(() => {
		if (!focused) { setSettled(value); }
	}, [focused, value]);

	return {
		settled,
		/**
		 * The field holds what it was last left with. Clicking into it changes nothing: what
		 * is shown beside it stays until the text is edited.
		 */
		current: settled === value,
		field: {
			onFocus: () => setFocused(true),
			onBlur: () => setFocused(false),
			onPressEnter: (event: {currentTarget: {blur(): void}}) => event.currentTarget.blur(),
		},
	};
}

/** What a field shows beside it, and whether its box is marked as wrong. */
export interface FieldStatus {
	readonly error: boolean;
	readonly beside: ReactNode;
}

const NOTHING: FieldStatus = {error: false, beside: null};

/** A refusal: a word or two in red, with the whole reason for whoever hovers. */
export function refusal(brief: string, problems: readonly string[] = []): FieldStatus {
	return {
		error: true,
		beside: <Text type="danger" title={problems.join("; ") || undefined}>{brief}</Text>,
	};
}

interface Checked {
	readonly verdict: CheckVerdict;
	readonly brief: string | null;
	readonly problems: readonly string[];
}

/**
 * What to show for a field, from the lookup of its value. Nothing is said while the value is
 * still being typed, or about a value that could not be checked.
 */
export function fieldStatus<T extends Checked>(
	invalid: boolean,
	current: boolean,
	own: Lookup<T> | undefined,
	found: (result: T) => ReactNode,
): FieldStatus {
	if (invalid) { return current ? refusal("invalid") : NOTHING; }

	if (own) {
		if (!current) { return NOTHING; }
		if (own.state === "asking") { return {error: false, beside: <Spin size="small" />}; }
		if (own.state === "failed" || own.result.verdict === "unchecked") { return NOTHING; }
		if (own.result.verdict === "refused") { return refusal(own.result.brief ?? "invalid", own.result.problems); }
		return {error: false, beside: found(own.result)};
	}

	return NOTHING;
}

/** A default is shown in the fields behind it unless it is being looked up or was refused. */
export function showsDefault(lookup: Lookup<Checked> | undefined): boolean {
	return lookup?.state === "failed" || (lookup?.state === "answered" && lookup.result.verdict !== "refused");
}

/** A lookup that is read and not asked for: the field that holds the value asks. */
function useEntry<T>(cache: LookupCache<T>, key: string | null): Lookup<T> | undefined {
	useSyncExternalStore(cache.subscribe, cache.getVersion);
	return key === null ? undefined : cache.get(key);
}

/**
 * The channel of one row of the table, which three cells show: the server dropdown, the
 * channel dropdown and the ID field. The ID is what is stored. The dropdowns show where it
 * is, and choosing in them fills it in.
 */
export interface ChannelCellProps {
	value: string | null;
	disabled?: boolean;
	/** What the ID field shows while it is empty and has no default behind it. */
	placeholder?: string;
	/**
	 * The setting that applies while the row is empty: the controller default, for an instance.
	 * When it can be used it is shown dimmed in all three cells. Leave it out for a row that
	 * has no default behind it.
	 */
	fallback?: string | null;
	/** The server that was chosen in this row's dropdown, which is stored nowhere. */
	picked: string | null;
	/** A text was typed into the ID field. */
	onType: (value: string | null) => void;
	/** A dropdown was chosen in: the setting that makes, and the server the row is now under. */
	onChoose: (value: string | null, server: string | null) => void;
	/** Called when the ID field is left, after its last change. */
	onLeave?: () => void;
}

function useRowChannel({value, fallback, picked}: ChannelCellProps): RowChannel {
	const {channels} = useLookups();

	const setting = parseChannelSetting(value);
	const behind = setting.kind === "unset" && fallback !== undefined ? parseChannelSetting(fallback) : null;
	const defaultId = behind?.kind === "channel" ? behind.id : null;
	const own = useEntry(channels, setting.kind === "channel" ? setting.id : null);
	const lookup = useEntry(channels, defaultId);

	return rowChannel({setting, own, picked, inherited: defaultId === null ? null : {id: defaultId, lookup}});
}

/** A server by its icon and name, as the dropdown lists it. */
function ServerLabel({server, dimmed}: {server: ServerEntry, dimmed?: boolean}) {
	const icon = dimmed ? "cr-server-icon cr-server-icon-inherited" : "cr-server-icon";

	return <Space size="small" align="center">
		<Avatar shape="square" size="small" src={guildIconUrl(server.id, server.icon)} alt="" className={icon}>
			{initials(server.name)}
		</Avatar>
		{server.name}
	</Space>;
}

/**
 * The server a row's channel is in, chosen from the servers the bot is in. Choosing another
 * one empties the row's channel and its ID. "Off" is chosen here too, and clearing the
 * dropdown empties the row.
 */
export function ServerSelect(props: ChannelCellProps) {
	const {servers} = useLookups();
	const row = useRowChannel(props);
	const list = useLookup(servers, ALL_SERVERS);
	const listed = list?.state === "answered" && list.result.listed ? list.result.servers : null;

	// A server that is not listed, because Discord was not asked, is still shown by its name.
	const known = [...listed ?? []];
	if (row.place && !known.some(server => server.id === row.place?.guildId)) {
		known.push({id: row.place.guildId, name: row.place.guildName, icon: row.place.guildIcon});
	}
	const inherited = row.inherited ? known.find(server => server.id === row.server) : undefined;

	return <Select
		className="cr-place-select"
		aria-label="Discord server"
		showSearch
		allowClear
		optionFilterProp="name"
		options={[
			...known.map(server => ({value: server.id, name: server.name, label: <ServerLabel server={server} />})),
			{value: OFF_CHOICE, name: "Off", label: "Off: no channel"},
		]}
		value={row.inherited ? undefined : row.server ?? undefined}
		placeholder={inherited ? <ServerLabel server={inherited} dimmed /> : "Server"}
		loading={row.loading || list?.state === "asking"}
		disabled={props.disabled || listed === null}
		onChange={(next?: string) => {
			if (next === undefined) {
				props.onChoose(null, null);
			} else if (next === OFF_CHOICE) {
				props.onChoose(OFF_CHOICE, null);
			} else {
				props.onChoose(null, next);
			}
		}}
	/>;
}

type Options = NonNullable<SelectProps["options"]>;

/** The channels of a server as the dropdown lists them: under the name of their category. */
function channelOptions(channels: readonly ChannelEntry[]): Options {
	const options: Options = [];
	const groups = new Map<string, Options>();

	for (const {id, name, category} of channels) {
		const option = {value: id, name, label: `#${name}`};
		if (category === null) {
			options.push(option);
			continue;
		}

		let group = groups.get(category);
		if (!group) {
			group = [];
			groups.set(category, group);
			options.push({label: category, options: group});
		}
		group.push(option);
	}

	return options;
}

/**
 * The channel of a row, chosen from the channels of its server that the bot can read and send
 * in. A row that uses the default lists the channels of the default's server.
 */
export function ChannelSelect(props: ChannelCellProps) {
	const {serverChannels} = useLookups();
	const row = useRowChannel(props);
	const server = row.server !== null && row.server !== OFF_CHOICE ? row.server : null;
	const list = useLookup(serverChannels, server);
	const listed = list?.state === "answered" && list.result.listed ? list.result.channels : null;

	const options = channelOptions(listed ?? []);
	const inList = row.channel !== null && (listed ?? []).some(channel => channel.id === row.channel);
	// A channel that is not listed, such as a thread, is still shown by its name.
	if (row.channel !== null && !inList && row.place) {
		options.unshift({value: row.channel, name: row.place.channelName, label: `#${row.place.channelName}`});
	}
	const shown = row.channel !== null && (inList || row.place) ? row.channel : undefined;

	let placeholder: string | undefined;
	if (row.inherited && row.place) {
		placeholder = `#${row.place.channelName}`;
	} else if (server !== null) {
		placeholder = "Channel";
	}

	return <Select
		className="cr-place-select"
		aria-label="Discord channel"
		showSearch
		optionFilterProp="name"
		options={options}
		value={row.inherited ? undefined : shown}
		placeholder={placeholder}
		status={row.incomplete ? "warning" : undefined}
		loading={row.loading || list?.state === "asking"}
		disabled={props.disabled || server === null || listed === null}
		onChange={(next: string) => props.onChoose(next, server)}
	/>;
}

/**
 * The channel ID of a row, which is what is stored. Beside it, in a word, why it cannot be
 * used. The channel is looked up once the field is left.
 */
export function ChannelIdField(props: ChannelCellProps) {
	const {value, onType, disabled, placeholder, fallback, picked, onLeave} = props;
	const {channels} = useLookups();

	const text = value ?? "";
	const setting = parseChannelSetting(text);
	const inherited = setting.kind === "unset" && fallback !== undefined ? parseChannelSetting(fallback) : null;
	const defaultId = inherited?.kind === "channel" ? inherited.id : null;
	const {settled, current, field} = useSettled(text);
	const left = parseChannelSetting(settled);

	const own = useLookup(channels, left.kind === "channel" ? left.id : null);
	const behind = useLookup(channels, defaultId);
	// Where the channel is, is said by the dropdowns before this field.
	const status = fieldStatus(
		setting.kind === "invalid", current, setting.kind === "channel" ? own : undefined, () => null,
	);

	return <Space>
		<Input
			className="cr-channel-id"
			aria-label="Discord channel ID"
			value={text}
			status={status.error ? "error" : undefined}
			// An empty field shows the default it uses, greyed out, and nothing when there is none
			// or when another server is chosen for the row.
			placeholder={picked === null && defaultId !== null && showsDefault(behind) ? defaultId : placeholder}
			disabled={disabled}
			onChange={(event) => {
				const typed = cleanChannelInput(event.target.value);
				onType(typed === "" ? null : typed);
			}}
			{...field}
			onBlur={() => { field.onBlur(); onLeave?.(); }}
		/>
		{status.beside}
	</Space>;
}
