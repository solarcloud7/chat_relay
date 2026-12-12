import {describe, expect, it} from "vitest";

import {DEFAULT_TEMPLATE} from "../../index.js";
import {
	DEFAULT_CHANNEL, INSTANCE_CHANNEL, INSTANCE_NOTICES, TEMPLATE, TOKEN, keyOf, valueOf, valuesOf, wireOf, withEdit,
	withoutStored, type Edit,
} from "../../lib/settings.js";

const edit = (field: string, value: Edit["value"], owner: Edit["owner"] = null): Edit => ({owner, field, value});

describe("valueOf", () => {
	it("holds a text and a switch as they are", () => {
		expect(valueOf("123")).toBe("123");
		expect(valueOf(false)).toBe(false);
	});

	it.each(["", null, undefined, 7])("holds %j as a setting that is not set", (raw) => {
		expect(valueOf(raw)).toBeNull();
	});
});

describe("valuesOf", () => {
	it("reads the fields of an instance from its config", () => {
		expect(valuesOf(4, {[INSTANCE_CHANNEL]: "123", "instance.name": "Nauvis"})).toEqual([
			[keyOf(4, INSTANCE_CHANNEL), "123"],
		]);
	});

	it("reads the fields of the controller, and never the token", () => {
		const values = new Map(valuesOf(null, {[DEFAULT_CHANNEL]: "123", [TOKEN]: "secret", [INSTANCE_NOTICES]: true}));

		expect(values.get(keyOf(null, DEFAULT_CHANNEL))).toBe("123");
		expect(values.get(keyOf(null, INSTANCE_NOTICES))).toBe(true);
		expect(values.has(keyOf(null, TOKEN))).toBe(false);
	});

	it("reads every field as not set from a config that is no config", () => {
		expect(valuesOf(4, null)).toEqual([[keyOf(4, INSTANCE_CHANNEL), null]]);
	});
});

describe("wireOf", () => {
	it("sends a switch as text, and a setting that is not set as an empty text", () => {
		expect(wireOf(edit(INSTANCE_NOTICES, false))).toBe("false");
		expect(wireOf(edit(DEFAULT_CHANNEL, null))).toBe("");
		expect(wireOf(edit(DEFAULT_CHANNEL, "123"))).toBe("123");
	});

	it("sends the default template for one that was emptied", () => {
		expect(wireOf(edit(TEMPLATE, null))).toBe(DEFAULT_TEMPLATE);
	});
});

describe("withEdit", () => {
	it("holds a value that differs from the stored one", () => {
		const edits = withEdit(new Map(), "123", edit(DEFAULT_CHANNEL, "456"));

		expect([...edits.values()]).toEqual([edit(DEFAULT_CHANNEL, "456")]);
	});

	it("holds no edit for a value that is the stored one again", () => {
		const typed = withEdit(new Map(), "123", edit(DEFAULT_CHANNEL, "456"));

		expect(withEdit(typed, "123", edit(DEFAULT_CHANNEL, "123")).size).toBe(0);
	});

	it("keeps the edits of other fields and other owners", () => {
		let edits = withEdit(new Map(), null, edit(INSTANCE_CHANNEL, "1", 4));
		edits = withEdit(edits, null, edit(INSTANCE_CHANNEL, "2", 5));
		edits = withEdit(edits, null, edit(DEFAULT_CHANNEL, "3"));

		expect(edits.size).toBe(3);
		expect(edits.get(keyOf(4, INSTANCE_CHANNEL))?.value).toBe("1");
	});

	it("leaves the edits it was given as they were", () => {
		const before = new Map();
		withEdit(before, null, edit(DEFAULT_CHANNEL, "3"));

		expect(before.size).toBe(0);
	});
});

describe("withoutStored", () => {
	it("drops the edits that were stored", () => {
		const stored = new Map([[keyOf(null, DEFAULT_CHANNEL), edit(DEFAULT_CHANNEL, "3")]]);
		const edits = new Map([...stored, [keyOf(4, INSTANCE_CHANNEL), edit(INSTANCE_CHANNEL, "1", 4)]]);

		expect([...withoutStored(edits, stored).keys()]).toEqual([keyOf(4, INSTANCE_CHANNEL)]);
	});

	it("keeps an edit that was changed again while it was being stored", () => {
		const stored = new Map([[keyOf(null, DEFAULT_CHANNEL), edit(DEFAULT_CHANNEL, "3")]]);
		const edits = new Map([[keyOf(null, DEFAULT_CHANNEL), edit(DEFAULT_CHANNEL, "34")]]);

		expect(withoutStored(edits, stored).size).toBe(1);
	});
});
