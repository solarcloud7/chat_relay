import type {ReactNode} from "react";
import {Card, Flex, Input, Typography} from "antd";
import {DEFAULT_TEMPLATE} from "../index.js";
import {parseMarkup, type Markup, type TimestampStyle} from "../lib/markup.js";
import {MAX_TEMPLATE_LENGTH, MessageTemplate, instanceNotice, isPlaceholder} from "../lib/messages.js";
import {Hint} from "./Hint.js";

const {Text} = Typography;

const PLACEHOLDERS = ["{content}", "{instance_name}", "{datetime}"];
// The time is not in the default template: Discord shows when each line was posted.
const DATETIME_HINT = "{datetime} adds when the line was said. Discord shows it to every reader in their own time" +
	" zone and language, and in full when they point at it. A letter picks how it is written: {datetime:t} 14:32," +
	" {datetime:T} 14:32:05, {datetime:d} 09/12/2026, {datetime:D} December 9, 2026, {datetime:f} December 9, 2026" +
	" at 14:32, {datetime:F} the same with the weekday, {datetime:s} 09/12/2026, 14:32, {datetime:S} the same with" +
	" seconds, {datetime:R} 5 minutes ago. Inside backticks it is not shown as a time.";
const EXAMPLE_INSTANCE = "Nauvis Hub";
// What an instance sends for a chat line and for a player joining.
const EXAMPLE_LINES = ["**`Ada`**: anyone have spare iron?", "**`Ada`** joined the game (3)"];

const DATE_FORMATS: Record<Exclude<TimestampStyle, "R">, Intl.DateTimeFormatOptions> = {
	t: {timeStyle: "short"},
	T: {timeStyle: "medium"},
	d: {dateStyle: "short"},
	D: {dateStyle: "long"},
	f: {dateStyle: "long", timeStyle: "short"},
	F: {dateStyle: "full", timeStyle: "short"},
	s: {dateStyle: "short", timeStyle: "short"},
	S: {dateStyle: "short", timeStyle: "medium"},
};

// The longest unit that fits is the one a relative time is written in.
const RELATIVE_UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
	["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1],
];

/** A time the way Discord writes it for whoever is looking at this page: their time zone, their language. */
function timestampText(seconds: number, format: TimestampStyle): string {
	// A number that is no date, such as one too large for one, is shown the way Discord shows
	// it. Formatting it would throw, and take the whole page with it.
	if (Number.isNaN(new Date(seconds * 1000).getTime())) { return "Invalid date"; }

	if (format !== "R") { return new Intl.DateTimeFormat(undefined, DATE_FORMATS[format]).format(seconds * 1000); }

	const ahead = seconds - Math.floor(Date.now() / 1000);
	const [unit, length] = RELATIVE_UNITS.find(([, size]) => Math.abs(ahead) >= size) ?? ["second", 1];
	return new Intl.RelativeTimeFormat(undefined, {numeric: "auto"}).format(Math.trunc(ahead / length), unit);
}

function show(nodes: readonly Markup[]): ReactNode[] {
	return nodes.map((node, index) => {
		if (typeof node === "string") { return node; }
		if (node.style === "code") { return <Text code key={index}>{node.text}</Text>; }
		if (node.style === "timestamp") {
			return <span key={index} className="cr-timestamp" title={timestampText(node.seconds, "F")}>
				{timestampText(node.seconds, node.format)}
			</span>;
		}

		const children = show(node.children);
		switch (node.style) {
			case "bold": return <strong key={index}>{children}</strong>;
			case "italic": return <em key={index}>{children}</em>;
			case "underline": return <u key={index}>{children}</u>;
			case "strike": return <s key={index}>{children}</s>;
			case "spoiler": return <span key={index} className="cr-spoiler">{children}</span>;
			// Every style is named above: a new one does not compile until it is named here.
			default: return node satisfies never;
		}
	});
}

/** A line the way Discord shows it: bold, italic, underline, strikethrough, code, spoilers and times. */
function DiscordLine({text}: {text: string}) {
	return <>{show(parseMarkup(text))}</>;
}

export interface TemplateFieldProps {
	/** The id of the text field, for its label. */
	id?: string;
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
}

/** The template field, with the lines it produces in Discord shown under it as it is typed. */
export function TemplateField({id, value: text, onChange, disabled}: TemplateFieldProps) {
	const template = MessageTemplate.parse(text);
	const now = Math.floor(Date.now() / 1000);
	const notice = instanceNotice(EXAMPLE_INSTANCE, "starting", "running");
	const unknown = [...new Set(text.match(/\{\w*(?::[^{}]*)?\}/g) ?? [])].filter(word => !isPlaceholder(word));
	return <Flex vertical gap="small">
		<Input
			id={id}
			className="cr-template"
			value={text}
			maxLength={MAX_TEMPLATE_LENGTH}
			disabled={disabled}
			onChange={event => onChange(event.target.value)}
		/>
		<Text type="secondary">
			Placeholders: {PLACEHOLDERS.map(word => <Text code key={word}>{word}</Text>)}
			{" "}
			<Hint text={DATETIME_HINT} />
		</Text>
		{template.isFallback && <Text type="warning">
			Without <Text code>{"{content}"}</Text> the template is not used, and lines are sent
			as <Text code>{DEFAULT_TEMPLATE}</Text>.
		</Text>}
		{unknown.length > 0 && <Text type="warning">
			{unknown.join(", ")}
			{unknown.length === 1 ? " is not a placeholder and is" : " are not placeholders and are"} sent
			as typed.
		</Text>}
		<Card size="small" title="Preview in Discord">
			<Flex vertical>
				{EXAMPLE_LINES.map(line => (
					<Text key={line}><DiscordLine text={template.render(EXAMPLE_INSTANCE, line, now)} /></Text>
				))}
				{notice && <Text>
					<DiscordLine text={notice} />
					{" "}
					<Text type="secondary">(start and stop notices ignore the template)</Text>
				</Text>}
			</Flex>
		</Card>
	</Flex>;
}
