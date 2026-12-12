import {describe, expect, it} from "vitest";

import {
	MAX_INVITE_CODE_LENGTH, cleanInviteInput, inviteOf, parseInviteSetting,
} from "../../lib/invites.js";

describe("parseInviteSetting", () => {
	it.each([
		[" abc123 ", "abc123"],
		["factorio-architects", "factorio-architects"],
		["http://discord.gg/abc123", "abc123"],
		["https://www.discord.com/invite/abc123", "abc123"],
		["discordapp.com/invite/abc123/", "abc123"],
	])("reads the code out of %j", (raw, code) => {
		expect(parseInviteSetting(raw)).toEqual({kind: "invite", code});
	});

	it.each([null, ""])("has no invite for %j", (raw) => {
		expect(parseInviteSetting(raw)).toEqual({kind: "unset"});
	});

	it("reads off as none, however it is written", () => {
		expect(parseInviteSetting(" Off ")).toEqual({kind: "off"});
	});

	it.each([
		"abc 123",
		'abc123") game.print("x',
		"a",
		"a".repeat(MAX_INVITE_CODE_LENGTH + 1),
		"https://example.com/invite/abc123",
		"https://discord.gg.example.com/abc123",
		"https://discord.com/channels/1/2",
		7,
	])("refuses %j", (raw) => {
		expect(parseInviteSetting(raw).kind).toBe("invalid");
	});
});

describe("inviteOf", () => {
	it("is the code of the invite that is set, however it was written", () => {
		expect(inviteOf("abc123")).toBe("abc123");
		expect(inviteOf("https://discord.gg/abc123")).toBe("abc123");
	});

	it.each([null, "", "off", "not a code", 5])("is none for %j", (value) => {
		expect(inviteOf(value)).toBeNull();
	});
});

describe("cleanInviteInput", () => {
	it.each([
		["  factorio  ", "factorio"],
		["https://discord.gg/abc123", "abc123"],
		["discord.com/invite/abc-123/?event=42#top", "abc-123"],
		// Nothing that could turn the printed link into another address, or leave its Lua string.
		['abc"..os.exit()..', "abcosexit"],
		["abc/../../evil", "abc"],
	])("keeps of %j only %j", (typed, kept) => {
		expect(cleanInviteInput(typed)).toBe(kept);
	});

	it("cuts what is typed to the longest code there is", () => {
		const kept = cleanInviteInput("a".repeat(200));

		expect(kept).toHaveLength(MAX_INVITE_CODE_LENGTH);
		expect(parseInviteSetting(kept).kind).toBe("invite");
	});
});
