import {useContext, useEffect, useState} from 'react';
import {Button, Input, Space, Typography} from 'antd';
import {ControlContext} from '@clusterio/web_ui';
import type {InputComponentProps} from '@clusterio/web_ui';
import {parseChannelSetting} from '../channels.js';
import {ChannelCheckResult, CheckChannelRequest} from '../index.js';

const {Text} = Typography;

// Long enough that an ID being typed or pasted is asked about once.
const LOOKUP_DELAY_MS = 500;

type Check =
    | {kind: 'none'}
    | {kind: 'found', result: ChannelCheckResult}
    | {kind: 'tested', result: ChannelCheckResult}
    | {kind: 'failed', reason: string};

export interface ChannelFieldProps {
    value: string | null;
    onChange: (value: string | null) => void;
    disabled?: boolean;
    placeholder?: string;
}

function CheckLine({check}: {check: Check}) {
    if (check.kind === 'none') return null;
    if (check.kind === 'failed') return <Text type="danger">{check.reason}</Text>;

    const {result} = check;
    if (!result.ok) {
        const channel = result.label ? `${result.label} cannot be used: ` : 'Cannot be used: ';
        return <Text type="danger">{channel}{result.problems.join('; ')}.</Text>;
    }
    return <Text type="success">
        {result.label ?? 'Channel found'}{result.sent ? ': test line sent.' : ''}
    </Text>;
}

/**
 * A channel ID field that says which channel the ID is, and has a button that posts a test
 * line there. Both ask the controller about what is typed, so a channel can be tried before
 * it is saved.
 */
export function ChannelField({value, onChange, disabled, placeholder}: ChannelFieldProps) {
    const control = useContext(ControlContext);
    const [check, setCheck] = useState<Check>({kind: 'none'});
    const [testing, setTesting] = useState(false);

    const text = value ?? '';
    const setting = parseChannelSetting(text);
    const channelId = setting.kind === 'channel' ? setting.id : null;

    useEffect(() => {
        setCheck({kind: 'none'});
        if (channelId === null) return undefined;

        // A reply for an ID that has since been edited must not be shown for the new one.
        let current = true;
        const timer = setTimeout(() => {
            control.send(new CheckChannelRequest(channelId, false)).then(
                (result) => { if (current) setCheck({kind: 'found', result}); },
                // Without the permission the field is still a plain field.
                () => {},
            );
        }, LOOKUP_DELAY_MS);

        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [control, channelId]);

    async function test() {
        if (channelId === null) return;
        const tested = channelId;
        setTesting(true);
        let outcome: Check;
        try {
            outcome = {kind: 'tested', result: await control.send(new CheckChannelRequest(tested, true))};
        } catch (err) {
            outcome = {kind: 'failed', reason: err instanceof Error ? err.message : String(err)};
        }
        setTesting(false);
        setCheck(outcome);
    }

    const tested = check.kind === 'tested' || check.kind === 'failed';
    const passed = check.kind === 'tested' && check.result.ok;

    return <Space direction="vertical" size={2}>
        <Space.Compact>
            <Input
                style={{width: 220}}
                value={text}
                placeholder={placeholder ?? 'Channel ID'}
                disabled={disabled}
                onChange={event => onChange(event.target.value === '' ? null : event.target.value)}
            />
            <Button
                color={tested ? (passed ? 'green' : 'danger') : 'default'}
                variant="outlined"
                loading={testing}
                disabled={channelId === null}
                title="Post a test line to this channel"
                onClick={test}
            >
                Test
            </Button>
        </Space.Compact>
        {setting.kind === 'invalid' && <Text type="warning">This {setting.problem}.</Text>}
        <CheckLine check={check} />
    </Space>;
}

/** The input of the channel config fields. */
export default function ChannelInput({value, onChange, disabled}: InputComponentProps) {
    return <ChannelField
        value={typeof value === 'string' ? value : null}
        onChange={onChange}
        disabled={disabled}
    />;
}
