import {describe, expect, it} from "vitest";

import {MessageTemplate, hostNotice, instanceNotice, isPlaceholder, secondsOf} from "../../lib/messages.js";

/** Wednesday 9 December 2026 at 08:05:03 UTC, in seconds since 1970. */
const SECONDS = Date.UTC(2026, 11, 9, 8, 5, 3) / 1000;

describe("MessageTemplate", () => {
	it("fills in the instance name and the line", () => {
		const template = MessageTemplate.parse("[{instance_name}] {content}");

		expect(template.render("S1", "hi", SECONDS)).toBe("[S1] hi");
		expect(template.isFallback).toBe(false);
	});

	it("leaves out what the template leaves out", () => {
		expect(MessageTemplate.parse("{content}").render("S1", "hi", SECONDS)).toBe("hi");
	});

	it.each(["[{instance_name}]", "[__instance_name__] __content__", "", null])(
		"falls back to the default for %j, which has no {content}",
		(raw) => {
			const template = MessageTemplate.parse(raw);

			expect(template.isFallback).toBe(true);
			expect(template.render("S1", "hi", SECONDS)).toBe("[S1] hi");
		},
	);

	it("does not read a line as a replacement pattern", () => {
		expect(MessageTemplate.parse("{content}").render("S1", "a $& b $1", SECONDS)).toBe("a $& b $1");
	});

	it("does not expand a placeholder that a chat line or an instance name brings", () => {
		const template = MessageTemplate.parse("[{instance_name}] {content}");

		expect(template.render("{content}", "see {instance_name} and {datetime:R}", SECONDS))
			.toBe("[{content}] see {instance_name} and {datetime:R}");
	});

	it("leaves braces around any other word alone", () => {
		expect(MessageTemplate.parse("{server} {} {content:x} {content}").render("S1", "hi", SECONDS))
			.toBe("{server} {} {content:x} hi");
	});

	it("puts the time where {datetime} is, as a Discord timestamp of the time of day", () => {
		expect(SECONDS).toBe(1796803503);
		expect(MessageTemplate.parse("{content} at {datetime}").render("S1", "hi", SECONDS))
			.toBe("hi at <t:1796803503:t>");
	});

	it.each(["t", "T", "d", "D", "f", "F", "s", "S", "R"])("writes the time in Discord's style %s", (style) => {
		expect(MessageTemplate.parse(`{datetime:${style}} {content}`).render("S1", "hi", SECONDS))
			.toBe(`<t:1796803503:${style}> hi`);
	});

	it.each([
		"{datetime:x}", "{datetime:r}", "{datetime:tt}", "{datetime:}", "{datetime:YYYY-MM-DD HH:mm:ss}",
	])("sends %s as typed, since it names no style of Discord's", (word) => {
		expect(isPlaceholder(word)).toBe(false);
		expect(MessageTemplate.parse(`${word} {content}`).render("S1", "hi", SECONDS)).toBe(`${word} hi`);
	});
});

describe("secondsOf", () => {
	it.each([
		["2026-12-09T08:05:03.000Z", SECONDS],
		["2026-12-09T08:05:03.999Z", SECONDS],
		["2026-12-09T08:05:03Z", SECONDS],
		["2026-12-09T09:05:03+01:00", SECONDS],
	])("reads %s as the second it is in", (stamp, seconds) => {
		expect(secondsOf(stamp)).toBe(seconds);
	});

	it.each([
		// The stamp of versions before: local time without a zone, which names no moment.
		"20261209 080503",
		"2026-12-09T08:05:03",
		"2026-13-45T99:99:99Z",
		"1796803503",
		"",
		1796803503,
		null,
	])("reads no moment from %j", (stamp) => {
		expect(secondsOf(stamp)).toBeNull();
	});
});

describe("instanceNotice", () => {
	it("names the instance in every notice", () => {
		expect(instanceNotice("Dev Two", "starting", "running")).toBe("**INSTANCE Dev Two STARTED**");
		expect(instanceNotice("Dev Two", "starting", "stopped")).toBe("**INSTANCE Dev Two FAILED TO START**");
		expect(instanceNotice("Dev Two", "stopping", "stopped")).toBe("**INSTANCE Dev Two STOPPED**");
	});

	it("does not call a stop without a shutdown a crash, since a kill looks the same", () => {
		expect(instanceNotice("Dev Two", "running", "stopped"))
			.toBe("**INSTANCE Dev Two STOPPED WITHOUT SHUTTING DOWN**");
	});

	it("says nothing when a host or controller restart moves an instance through unknown", () => {
		expect(instanceNotice("X", "running", "unknown")).toBeNull();
		expect(instanceNotice("X", "unknown", "running")).toBeNull();
		expect(instanceNotice("X", "unknown", "stopped")).toBeNull();
	});

	it("says nothing for a created or deleted instance", () => {
		expect(instanceNotice("X", undefined, "unassigned")).toBeNull();
		expect(instanceNotice("X", "stopped", "deleted")).toBeNull();
	});
});

describe("hostNotice", () => {
	it("reports the start and the end of a connection", () => {
		expect(hostNotice("h1", "connect")).toBe("**HOST h1 CONNECTED**");
		expect(hostNotice("h1", "close")).toBe("**HOST h1 DISCONNECTED**");
	});

	it("says nothing for a connection that drops and resumes", () => {
		expect(hostNotice("h1", "drop")).toBeNull();
		expect(hostNotice("h1", "resume")).toBeNull();
	});
});
