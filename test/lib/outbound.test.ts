import {describe, expect, it, vi} from "vitest";

import {OutboundQueue, actionLine, autosaveLine, type QueueReport} from "../../lib/outbound.js";

describe("actionLine", () => {
	it("writes a chat line with the name set apart from what was said", () => {
		expect(actionLine("CHAT", "Ada: anyone have spare iron?", 3)).toBe("**`Ada`**: anyone have spare iron?");
		expect(actionLine("SHOUT", " Ada (shout): hi ", 3)).toBe("**`Ada (shout)`**: hi");
	});

	it("keeps what comes after a second colon", () => {
		expect(actionLine("CHAT", "Ada: ratio is 3:2", 1)).toBe("**`Ada`**: ratio is 3:2");
	});

	it.each([
		["a masked link", "[free items](https://example.com/x)", "\\[free items\\](https://example.com/x)"],
		["a mention of a member", "<@123456789012345678> hi", "\\<@123456789012345678\\> hi"],
		["a mention of a channel", "see <#123456789012345678>", "see \\<#123456789012345678\\>"],
		["a timestamp", "at <t:1>", "at \\<t:1\\>"],
		["bold, italics and a spoiler", "**a** _b_ ||c||", "\\*\\*a\\*\\* \\_b\\_ \\|\\|c\\|\\|"],
		["code and strikethrough", "`a` ~~b~~", "\\`a\\` \\~\\~b\\~\\~"],
		["a backslash", "a\\*b", "a\\\\\\*b"],
		["a heading, a quote and a list, which only start a line", "# a > b - c", "# a \\> b - c"],
	])("shows %s as it was typed", (_what, said, sent) => {
		expect(actionLine("CHAT", `Ada: ${said}`, 1)).toBe(`**\`Ada\`**: ${sent}`);
	});

	it("leaves a link as it was typed, so it still leads there", () => {
		const link = "https://wiki.factorio.com/Rail_signal#Chain_signals";
		expect(actionLine("CHAT", `Ada: read ${link} *now*`, 1)).toBe(`**\`Ada\`**: read ${link} \\*now\\*`);
	});

	it("ends a link at a character that is formatting", () => {
		expect(actionLine("CHAT", "Ada: https://example.com/a*b*", 1)).toBe("**`Ada`**: https://example.com/a\\*b\\*");
	});

	it("names a linked blueprint instead of posting its string", () => {
		expect(actionLine("CHAT", "Ada: take [special-item=0eNqVkd] and go", 1))
			.toBe("**`Ada`**: take \\<blueprint\\> and go");
	});

	it("keeps a backtick in a name from ending the code span the name is in", () => {
		expect(actionLine("CHAT", "A`da: hi", 1)).toBe("**`Ada`**: hi");
	});

	it("writes a line without a colon as a name that said nothing", () => {
		expect(actionLine("CHAT", "Ada", 1)).toBe("**`Ada`**: ");
	});

	it("counts the players after a join, a leave and a kick", () => {
		expect(actionLine("JOIN", "Ada joined the game", 3)).toBe("**`Ada`** joined the game (3)");
		expect(actionLine("LEAVE", "Ada left the game", 3)).toBe("**`Ada`** left the game (2)");
		expect(actionLine("KICK", "Ada was kicked by Bob. Reason: [x](https://example.com).", 3))
			.toBe("**`Ada`** was kicked by Bob. Reason: \\[x\\](https://example.com). (3)");
	});

	it.each(["BAN", "COMMAND", "PROMOTE"])("relays nothing for %s", (action) => {
		expect(actionLine(action, "Ada did something", 1)).toBeNull();
	});
});

describe("autosaveLine", () => {
	it("names the slot of an autosave", () => {
		expect(autosaveLine("Saving to _autosave3 (blocking).")).toBe("**AUTO SAVE SLOT 3**");
		expect(autosaveLine("  Saving to _autosave12 (non-blocking).  ")).toBe("**AUTO SAVE SLOT 12**");
	});

	it.each([
		"Saving to my map (blocking).",
		"Saving to _autosave (blocking).",
		"Saving finished",
		"",
	])("is nothing for %j", (line) => {
		expect(autosaveLine(line)).toBeNull();
	});
});

describe("OutboundQueue", () => {
	const setup = (limit = 3) => {
		const sent: string[] = [];
		const state = {connected: true, failing: false};
		const report = {failed: vi.fn(), full: vi.fn(), dropped: vi.fn()} satisfies QueueReport;
		const queue = new OutboundQueue<string>(limit, async (line) => {
			if (state.failing) { throw new Error("link down"); }
			sent.push(line);
		}, () => state.connected, report);

		return {queue, sent, state, report};
	};

	it("sends lines in the order they were said", async () => {
		const {queue, sent} = setup();
		queue.push("a");
		queue.push("b");
		await queue.flush();

		expect(sent).toEqual(["a", "b"]);
		expect(queue.length).toBe(0);
	});

	it("keeps lines while the controller cannot be reached, and sends them once it can", async () => {
		const {queue, sent, state} = setup();
		state.connected = false;
		queue.push("a");
		await queue.flush();
		expect(sent).toEqual([]);

		state.connected = true;
		await queue.flush();
		expect(sent).toEqual(["a"]);
	});

	it("keeps a line that could not be sent first in the queue", async () => {
		const {queue, sent, state, report} = setup();
		state.failing = true;
		queue.push("a");
		queue.push("b");
		await queue.flush();

		expect(report.failed).toHaveBeenCalledTimes(1);
		expect(queue.length).toBe(2);

		state.failing = false;
		await queue.flush();
		expect(sent).toEqual(["a", "b"]);
	});

	it("drops the oldest lines past its limit, and says so once", async () => {
		const {queue, sent, state, report} = setup(3);
		state.connected = false;
		for (const line of ["a", "b", "c", "d", "e"]) { queue.push(line); }

		expect(queue.length).toBe(3);
		expect(report.full).toHaveBeenCalledTimes(1);
		expect(report.full).toHaveBeenCalledWith(3);

		state.connected = true;
		await queue.flush();
		expect(sent).toEqual(["c", "d", "e"]);
		expect(report.dropped).toHaveBeenCalledWith(2);
	});

	it("says again that it is full after it was emptied", async () => {
		const {queue, state, report} = setup(1);
		state.connected = false;
		queue.push("a");
		queue.push("b");
		state.connected = true;
		await queue.flush();

		state.connected = false;
		queue.push("c");
		queue.push("d");

		expect(report.full).toHaveBeenCalledTimes(2);
	});

	it("never drops the line that is being sent", async () => {
		const sent: string[] = [];
		let release = () => {};
		const report = {failed: vi.fn(), full: vi.fn(), dropped: vi.fn()} satisfies QueueReport;
		const queue = new OutboundQueue<string>(1, line => new Promise<void>((resolve) => {
			release = () => { sent.push(line); resolve(); };
		}), () => true, report);

		queue.push("a");
		const flushing = queue.flush();
		// Two more lines arrive while "a" is on its way: the queue holds one, so "b" is dropped.
		queue.push("b");
		queue.push("c");
		release();
		await vi.waitFor(() => expect(sent).toEqual(["a"]));
		release();
		await flushing;

		expect(sent).toEqual(["a", "c"]);
	});

	it("sends one line at a time, however often it is asked to", async () => {
		const {queue, sent} = setup();
		queue.push("a");
		queue.push("b");
		await Promise.all([queue.flush(), queue.flush()]);

		expect(sent).toEqual(["a", "b"]);
	});
});
