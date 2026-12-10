import type {ReactNode} from 'react';
import {Form, Input, Typography} from 'antd';
import type {InputComponentProps} from '@clusterio/web_ui';
import {DEFAULT_TEMPLATE, datetime} from '../index.js';
import {MessageTemplate, instanceNotice} from '../messages.js';

const {Text} = Typography;

const PLACEHOLDERS = ['{instance_name}', '{content}'];
const EXAMPLE_INSTANCE = 'Nauvis Hub';
// What an instance sends for a chat line and for a player joining.
const EXAMPLE_LINES = ['**`Ada`**: anyone have spare iron?', '**`Ada`** joined the game (3)'];

/** The two pieces of Discord markup the relay's own lines use: `**bold**` and `` `code` ``. */
function discordMarkup(text: string): ReactNode[] {
    return text.split(/(\*\*.+?\*\*|`.+?`)/).map((part, index) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return <strong key={index}>{discordMarkup(part.slice(2, -2))}</strong>;
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
            return <Text code key={index}>{part.slice(1, -1)}</Text>;
        }
        return part;
    });
}

/** The template field, with the lines it produces in Discord shown under it as it is typed. */
export default function TemplateInput({value, onChange, disabled}: InputComponentProps) {
    const stamped = Form.useWatch('chat_relay.datetime_on_message', Form.useFormInstance());
    const text = typeof value === 'string' ? value : '';
    const template = MessageTemplate.parse(text);
    const stamp = stamped === false ? '' : `${datetime()} `;
    const notice = instanceNotice(EXAMPLE_INSTANCE, 'starting', 'running');
    const unknown = [...new Set(text.match(/\{\w*\}/g) ?? [])].filter(word => !PLACEHOLDERS.includes(word));

    return <div>
        <Input
            style={{width: 360}}
            value={text}
            disabled={disabled}
            onChange={event => onChange(event.target.value)}
        />
        <div style={{marginTop: 4, lineHeight: 1.6}}>
            <div>
                <Text type="secondary">
                    Placeholders: {PLACEHOLDERS.map(word => <Text code key={word}>{word}</Text>)}
                </Text>
            </div>
            {template.isFallback && <div>
                <Text type="warning">
                    Without <Text code>{'{content}'}</Text> the template is not used, and lines are sent
                    as <Text code>{DEFAULT_TEMPLATE}</Text>.
                </Text>
            </div>}
            {unknown.length > 0 && <div>
                <Text type="warning">
                    {unknown.join(', ')} {unknown.length === 1 ? 'is not a placeholder and is' : 'are not placeholders and are'} sent
                    as typed.
                </Text>
            </div>}
            <div><Text type="secondary">In Discord, for an instance named {EXAMPLE_INSTANCE}:</Text></div>
            {EXAMPLE_LINES.map(line => (
                <div key={line}>{discordMarkup(stamp + template.render(EXAMPLE_INSTANCE, line))}</div>
            ))}
            {notice && <div>
                {discordMarkup(stamp + notice)} <Text type="secondary">(start and stop notices ignore the template)</Text>
            </div>}
        </div>
    </div>;
}
