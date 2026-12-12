import {Input, Space, Typography} from "antd";
import type {InviteCheckResult} from "../index.js";
import {cleanInviteInput, parseInviteSetting} from "../lib/invites.js";
import {ServerBadge, fieldStatus, useLookup, useLookups, useSettled} from "./ChannelInput.js";

const {Text} = Typography;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InviteFieldProps {
	/** The id of the text field, for its label. */
	id?: string;
	value: string | null;
	onChange: (value: string | null) => void;
	disabled?: boolean;
}

/**
 * When the link stops working, for one that does. Soon is a warning: the link is printed to
 * every player who joins.
 */
function Expiry({expiresAt}: {expiresAt: string | null}) {
	const at = expiresAt === null ? null : new Date(expiresAt);
	if (at === null || Number.isNaN(at.getTime())) { return null; }

	const when = at.toLocaleString(undefined, {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"});
	return <Text
		type={at.getTime() - Date.now() < 7 * DAY_MS ? "warning" : "secondary"}
		title="The link is printed to every player who joins: use an invite that never expires"
	>
		expires {when}
	</Text>;
}

function InviteLine({result}: {result: InviteCheckResult}) {
	if (!result.place) { return null; }

	// How many are there is for whoever hovers: it would not fit on the line.
	const counts = [
		result.members === null ? null : `${result.members.toLocaleString()} members`,
		result.online === null ? null : `${result.online.toLocaleString()} online`,
	].filter(Boolean).join(", ");

	return <Space size={6} align="center">
		<span title={counts || undefined}><ServerBadge place={result.place} /></span>
		<Expiry expiresAt={result.expiresAt} />
	</Space>;
}

/**
 * The invite code field, which says on the same line where the invite leads and, for one that
 * expires, when it stops working, or in a word why it cannot be used. The invite is looked up
 * once the field is left.
 */
export function InviteField({id, value, onChange, disabled}: InviteFieldProps) {
	const {invites} = useLookups();

	const text = value ?? "";
	const setting = parseInviteSetting(text);
	const {settled, current, field} = useSettled(text);
	const left = parseInviteSetting(settled);

	const own = useLookup(invites, left.kind === "invite" ? left.code : null);
	const status = fieldStatus(
		setting.kind === "invalid", current, setting.kind === "invite" ? own : undefined,
		result => <InviteLine result={result} />,
	);

	return <Space wrap>
		<Input
			id={id}
			className="cr-invite"
			addonBefore="discord.gg/"
			value={text}
			status={status.error ? "error" : undefined}
			placeholder="invite code"
			disabled={disabled}
			onChange={(event) => {
				// The field holds the code: a whole link that is pasted is cut down to it.
				const typed = cleanInviteInput(event.target.value);
				onChange(typed === "" ? null : typed);
			}}
			{...field}
		/>
		{status.beside}
	</Space>;
}
