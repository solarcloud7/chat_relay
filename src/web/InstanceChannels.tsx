import {useContext, useEffect, useState} from 'react';
import {Button, Table, Typography} from 'antd';
import * as lib from '@clusterio/lib';
import {ControlContext, notifyErrorHandler, useAccount, useInstances} from '@clusterio/web_ui';
import {parseChannelSetting} from '../channels.js';
import {ChannelField} from './ChannelInput.js';

const {Paragraph, Title} = Typography;

const CHANNEL_FIELD = 'chat_relay.channel_id';

interface Row {
    id: number;
    name: string;
}

/** `chat_relay.channel_id` out of an instance config as the controller sends it. */
function channelOf(config: unknown): string | null {
    const value = (config as Record<string, unknown> | null)?.[CHANNEL_FIELD];
    return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Every instance's channel in one place, on the controller page. This is a second place to
 * edit `chat_relay.channel_id` of each instance, not a second copy of it: what is saved here
 * is the instance's own config, the same value the instance page shows.
 */
export default function InstanceChannels() {
    const control = useContext(ControlContext);
    const account = useAccount();
    const [instances] = useInstances();
    const [saved, setSaved] = useState<ReadonlyMap<number, string | null>>(new Map());
    const [edits, setEdits] = useState<ReadonlyMap<number, string | null>>(new Map());
    const [saving, setSaving] = useState<number | null>(null);

    const canRead = Boolean(account.hasPermission('core.instance.get_config'));
    const canWrite = Boolean(account.hasPermission('core.instance.update_config'));
    // Templates are never started, so they relay nothing.
    const rows: Row[] = [...instances.values()]
        .filter(instance => !instance.isTemplate)
        .map(instance => ({id: instance.id, name: instance.name}))
        .sort((a, b) => a.name.localeCompare(b.name));
    const ids = rows.map(row => row.id).join(',');

    useEffect(() => {
        if (!canRead) return undefined;

        let current = true;
        Promise.all(rows.map(async (row) => (
            [row.id, channelOf(await control.send(new lib.InstanceConfigGetRequest(row.id)))] as const
        ))).then(
            (channels) => { if (current) setSaved(new Map(channels)); },
            notifyErrorHandler('Error reading the Discord channels of the instances'),
        );

        return () => { current = false; };
    }, [control, canRead, ids]);

    if (!canRead || rows.length === 0) return null;

    const valueOf = (id: number) => (edits.has(id) ? edits.get(id) ?? null : saved.get(id) ?? null);
    const edit = (id: number, value: string | null) => {
        const next = new Map(edits);
        if (value === (saved.get(id) ?? null)) {
            next.delete(id);
        } else {
            next.set(id, value);
        }
        setEdits(next);
    };

    async function save(id: number) {
        const value = valueOf(id);
        setSaving(id);
        try {
            await control.send(new lib.InstanceConfigSetFieldRequest(id, CHANNEL_FIELD, value ?? ''));
            setSaved(new Map(saved).set(id, value));
            const next = new Map(edits);
            next.delete(id);
            setEdits(next);
        } catch (err) {
            notifyErrorHandler('Error saving the Discord channel')(err instanceof Error ? err : new Error(String(err)));
        }
        setSaving(null);
    }

    return <>
        <Title level={5} style={{marginTop: 16}}>Chat Relay channels</Title>
        <Paragraph type="secondary">
            The Discord channel of each instance, as set in the instance&apos;s own config. An instance
            without one uses the default channel from the controller config above.
        </Paragraph>
        <Table<Row>
            size="small"
            pagination={false}
            rowKey="id"
            dataSource={rows}
            columns={[
                {title: 'Instance', dataIndex: 'name', width: 240},
                {
                    title: 'Discord channel',
                    render: (_, row) => <ChannelField
                        value={valueOf(row.id)}
                        onChange={value => edit(row.id, value)}
                        disabled={!canWrite}
                        placeholder="Default channel"
                    />,
                },
                {
                    title: '',
                    width: 100,
                    render: (_, row) => <Button
                        type="primary"
                        size="small"
                        // A value that is not a channel is not saved: it would relay nothing.
                        disabled={
                            !canWrite || !edits.has(row.id)
                            || parseChannelSetting(valueOf(row.id)).kind === 'invalid'
                        }
                        loading={saving === row.id}
                        onClick={() => save(row.id)}
                    >
                        Save
                    </Button>,
                },
            ]}
        />
    </>;
}
