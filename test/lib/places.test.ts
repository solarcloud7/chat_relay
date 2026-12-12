import {describe, expect, it} from "vitest";

import {parseChannelSetting} from "../../lib/channels.js";
import {ChannelCheckResult, type ChannelPlace, type CheckVerdict} from "../../index.js";
import type {Lookup} from "../../lib/lookups.js";
import {OFF_CHOICE, isIncomplete, rowChannel} from "../../lib/places.js";

const A = "123456789012345678";
const B = "223456789012345678";

const place = (guildId: string, channelName = "chat"): ChannelPlace => (
	{channelName, guildId, guildName: `Server ${guildId}`, guildIcon: null}
);
const answered = (where: ChannelPlace | null, verdict: CheckVerdict = "ok"): Lookup<ChannelCheckResult> => (
	{state: "answered", result: new ChannelCheckResult(verdict, null, null, [], where)}
);
const ASKING = {state: "asking"} as const;
const UNSET = parseChannelSetting(null);
const IS_A = parseChannelSetting(A);

describe("rowChannel", () => {
	it("shows the server and channel that the row's own ID is", () => {
		const row = rowChannel({setting: IS_A, own: answered(place("g1")), picked: null, inherited: null});

		expect(row).toMatchObject({server: "g1", channel: A, place: place("g1"), inherited: false, incomplete: false});
	});

	it("shows the channel as loading while it is looked up, under the server it was chosen in", () => {
		const row = rowChannel({setting: IS_A, own: ASKING, picked: "g2", inherited: null});

		expect(row).toMatchObject({server: "g2", channel: A, place: null, loading: true, incomplete: false});
	});

	it("goes by where Discord says the channel is, not by the server that was chosen before", () => {
		const row = rowChannel({setting: IS_A, own: answered(place("g1")), picked: "g2", inherited: null});

		expect(row.server).toBe("g1");
	});

	it("shows no server for an ID that Discord could say nothing about", () => {
		const row = rowChannel({setting: IS_A, own: answered(null, "refused"), picked: null, inherited: null});

		expect(row).toMatchObject({server: null, channel: A, place: null, loading: false});
	});

	it("holds a chosen server with no channel, which is not a setting", () => {
		const inherited = {id: B, lookup: answered(place("g1"))};
		const row = rowChannel({setting: UNSET, own: undefined, picked: "g2", inherited});

		expect(row).toMatchObject({server: "g2", channel: null, inherited: false, incomplete: true});
	});

	it("shows the default dimmed in an empty row", () => {
		const inherited = {id: B, lookup: answered(place("g1", "general"))};
		const row = rowChannel({setting: UNSET, own: undefined, picked: null, inherited});

		expect(row).toMatchObject({server: "g1", channel: B, place: place("g1", "general"), inherited: true});
		expect(row.incomplete).toBe(false);
	});

	it("shows nothing in an empty row whose default cannot be used or is not known yet", () => {
		const empty = {server: null, channel: null, inherited: false, incomplete: false};
		const using = (lookup: Lookup<ChannelCheckResult> | undefined) => (
			rowChannel({setting: UNSET, own: undefined, picked: null, inherited: {id: B, lookup}})
		);

		expect(using(answered(place("g1"), "refused"))).toMatchObject(empty);
		expect(using(answered(null, "unchecked"))).toMatchObject(empty);
		expect(using(ASKING)).toMatchObject(empty);
		expect(using(undefined)).toMatchObject(empty);
		expect(rowChannel({setting: UNSET, own: undefined, picked: null, inherited: null})).toMatchObject(empty);
	});

	it("shows off as a choice of the server dropdown, with no channel", () => {
		const row = rowChannel({setting: parseChannelSetting("off"), own: undefined, picked: "g2", inherited: null});

		expect(row).toMatchObject({server: OFF_CHOICE, channel: null, inherited: false, incomplete: false});
	});

	it("keeps the chosen server beside an ID that is not one, without calling the row incomplete", () => {
		const row = rowChannel({setting: parseChannelSetting("12"), own: undefined, picked: "g2", inherited: null});

		expect(row).toMatchObject({server: "g2", channel: null, incomplete: false});
	});
});

describe("isIncomplete", () => {
	it("is a server with no channel, and nothing else", () => {
		expect(isIncomplete(UNSET, "g1")).toBe(true);
		expect(isIncomplete(UNSET, null)).toBe(false);
		expect(isIncomplete(parseChannelSetting(A), "g1")).toBe(false);
		expect(isIncomplete(parseChannelSetting("off"), "g1")).toBe(false);
	});
});
