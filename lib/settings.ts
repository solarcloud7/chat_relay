import {DEFAULT_TEMPLATE} from "../index.js";

/* The settings the Chat Relay page edits, as it holds them between reading and storing them. */

// The config fields the page edits. The ones of the controller are the token, the defaults
// and how lines are written; an instance has a channel of its own.
export const TOKEN = "chat_relay.discord_bot_token";
export const DEFAULT_CHANNEL = "chat_relay.default_channel_id";
export const INSTANCE_CHANNEL = "chat_relay.channel_id";
// One invite for the cluster: an instance has none of its own.
export const INVITE = "chat_relay.discord_invite";
export const TEMPLATE = "chat_relay.message_template";
export const INSTANCE_NOTICES = "chat_relay.notify_instance_status";
export const HOST_NOTICES = "chat_relay.notify_host_connections";

// The token is not among them: the controller never sends it out.
export const CONTROLLER_FIELDS: readonly string[] = [DEFAULT_CHANNEL, INVITE, TEMPLATE, INSTANCE_NOTICES, HOST_NOTICES];
export const INSTANCE_FIELDS: readonly string[] = [INSTANCE_CHANNEL];

/** Whose config a field is in: an instance, or null for the controller. */
export type Owner = number | null;
/** Null is a setting that is not set. */
export type Value = string | boolean | null;

/** A value that was changed on the page and is not stored yet. */
export interface Edit {
	readonly owner: Owner;
	readonly field: string;
	readonly value: Value;
}

export const keyOf = (owner: Owner, field: string) => `${owner ?? "controller"}/${field}`;
export const fieldsOf = (owner: Owner) => (owner === null ? CONTROLLER_FIELDS : INSTANCE_FIELDS);

/** A config value as the page holds it. An empty text is a setting that is not set. */
export function valueOf(raw: unknown): Value {
	if (typeof raw === "boolean") { return raw; }
	return typeof raw === "string" && raw !== "" ? raw : null;
}

/** The values of one config that the page shows, each under its key. */
export function valuesOf(owner: Owner, config: unknown): [string, Value][] {
	const fields = typeof config === "object" && config !== null ? config as Record<string, unknown> : {};
	return fieldsOf(owner).map(field => [keyOf(owner, field), valueOf(fields[field])]);
}

/** What is sent to store a value: the config requests take text. */
export function wireOf({field, value}: Edit): string {
	if (typeof value === "boolean") { return String(value); }
	// The template cannot be stored empty. Emptied, it is the default one again.
	if (field === TEMPLATE && !value) { return DEFAULT_TEMPLATE; }
	return value ?? "";
}

/** The edits with one more value entered. A value that is the stored one again is no edit. */
export function withEdit(
	edits: ReadonlyMap<string, Edit>,
	stored: Value,
	edit: Edit,
): ReadonlyMap<string, Edit> {
	const next = new Map(edits);
	const key = keyOf(edit.owner, edit.field);

	if (edit.value === stored) {
		next.delete(key);
	} else {
		next.set(key, edit);
	}
	return next;
}

/**
 * The edits that are left after some were stored. An edit that was changed again while it was
 * being stored is still an edit.
 */
export function withoutStored(
	edits: ReadonlyMap<string, Edit>,
	stored: ReadonlyMap<string, Edit>,
): ReadonlyMap<string, Edit> {
	const next = new Map(edits);
	for (const [key, edit] of stored) {
		if (next.get(key)?.value === edit.value) { next.delete(key); }
	}
	return next;
}
