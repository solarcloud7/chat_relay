import {describe, expect, it} from "vitest";

import {inviteNoticeCommand} from "../instance.js";
import {parseInviteSetting, type InviteCode} from "../lib/invites.js";

const codeOf = (raw: string): InviteCode => {
	const setting = parseInviteSetting(raw);
	if (setting.kind !== "invite") { throw new Error(`${raw} is not an invite`); }
	return setting.code;
};

describe("inviteNoticeCommand", () => {
	it("prints the short link to the one player, if they are still there", () => {
		expect(inviteNoticeCommand("Ada", codeOf("https://discord.com/invite/abc123"))).toBe(
			'/sc local player = game.get_player("Ada") ' +
			'if player and player.connected then player.print("Join us on Discord: https://discord.gg/abc123") end',
		);
	});

	it("keeps a quote or a backslash in a name inside the Lua string", () => {
		expect(inviteNoticeCommand('a"b\\c', codeOf("discord.gg/x1"))).toContain('game.get_player("a\\"b\\\\c")');
	});

	it("keeps an apostrophe or a line break in a name inside the Lua string", () => {
		expect(inviteNoticeCommand("a'b\nc", codeOf("discord.gg/x1"))).toContain('game.get_player("a\\\'b\\nc")');
	});
});
