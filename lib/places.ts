import type {ChannelSetting} from "./channels.js";
import type {ChannelCheckResult, ChannelPlace} from "../index.js";
import type {Lookup} from "./lookups.js";

// What a row of the channel table shows in its server and channel dropdowns.
//
// Only the channel ID is stored. The server a row shows is worked out from it, by looking the
// channel up, except between choosing another server and choosing a channel in it: then the
// row holds a server and no channel, which is not a setting and cannot be saved.
//
// Nothing here imports React or Clusterio, so it runs on plain data.
//

/** What the server dropdown holds for "off": no channel, and no default either. */
export const OFF_CHOICE = "off";

export interface RowChannelInput {
	/** The row's own setting, as it is typed or chosen. */
	readonly setting: ChannelSetting;
	/** What is known about the row's own channel. */
	readonly own: Lookup<ChannelCheckResult> | undefined;
	/** The server that was chosen in the dropdown. It is stored nowhere. */
	readonly picked: string | null;
	/** The default an empty row uses, with what is known about it. Null for a row without one. */
	readonly inherited: {readonly id: string, readonly lookup: Lookup<ChannelCheckResult> | undefined} | null;
}

export interface RowChannel {
	/** The ID of the server that is shown, `OFF_CHOICE`, or null for none. */
	readonly server: string | null;
	/** The ID of the channel that is shown, or null for none. */
	readonly channel: string | null;
	/** What the server and the channel are called, when Discord said. */
	readonly place: ChannelPlace | null;
	/** Both are the default's, which the row uses while it is empty: they are drawn dimmed. */
	readonly inherited: boolean;
	/** The channel is being looked up. */
	readonly loading: boolean;
	/** A server is chosen and no channel in it. A row left like this cannot be saved. */
	readonly incomplete: boolean;
}

const NONE: RowChannel = {
	server: null, channel: null, place: null, inherited: false, loading: false, incomplete: false,
};

function placeOf(lookup: Lookup<ChannelCheckResult> | undefined): ChannelPlace | null {
	return lookup?.state === "answered" ? lookup.result.place : null;
}

export function rowChannel({setting, own, picked, inherited}: RowChannelInput): RowChannel {
	if (setting.kind === "off") { return {...NONE, server: OFF_CHOICE}; }

	if (setting.kind === "channel") {
		// The channel says which server it is in. Until Discord has said, the server it was
		// chosen under is shown.
		const place = placeOf(own);
		return {
			...NONE,
			server: place?.guildId ?? picked,
			channel: setting.id,
			place,
			loading: own?.state === "asking",
		};
	}

	if (picked !== null) { return {...NONE, server: picked, incomplete: isIncomplete(setting, picked)}; }

	// A default that cannot be used is shown in no row but its own.
	if (setting.kind === "unset" && inherited?.lookup?.state === "answered") {
		const {verdict, place} = inherited.lookup.result;
		if (verdict === "ok" && place) {
			return {...NONE, server: place.guildId, channel: inherited.id, place, inherited: true};
		}
	}

	return NONE;
}

/** Whether a row holds a server and no channel in it. */
export function isIncomplete(setting: ChannelSetting, picked: string | null): boolean {
	return picked !== null && setting.kind === "unset";
}
