import {describe, expect, it} from 'vitest';

import {MessageTemplate, hostNotice, instanceNotice} from '../src/messages.js';

describe('MessageTemplate', () => {
    it('fills in the instance name and the line', () => {
        const template = MessageTemplate.parse('[{instance_name}] {content}');

        expect(template.render('S1', 'hi')).toBe('[S1] hi');
        expect(template.isFallback).toBe(false);
    });

    it('leaves the name out when the template does', () => {
        expect(MessageTemplate.parse('{content}').render('S1', 'hi')).toBe('hi');
    });

    it.each(['[{instance_name}]', '', null, 7])('falls back to the default for %j', (raw) => {
        const template = MessageTemplate.parse(raw);

        expect(template.isFallback).toBe(true);
        expect(template.render('S1', 'hi')).toBe('[S1] hi');
    });

    it('does not read a line as a replacement pattern', () => {
        expect(MessageTemplate.parse('{content}').render('S1', 'a $& b $1')).toBe('a $& b $1');
    });

    it('does not expand a placeholder typed in a chat line', () => {
        const template = MessageTemplate.parse('[{instance_name}] {content}');

        expect(template.render('S1', 'see {instance_name} and {content}')).toBe('[S1] see {instance_name} and {content}');
    });

    it('leaves braces around any other word alone', () => {
        expect(MessageTemplate.parse('{server} {} {content}').render('S1', 'hi')).toBe('{server} {} hi');
    });

    it('does not use the old underscore placeholders', () => {
        expect(MessageTemplate.parse('[__instance_name__] __content__').isFallback).toBe(true);
    });

    it('does not expand an instance name that is a placeholder', () => {
        const template = MessageTemplate.parse('[{instance_name}] {content}');

        expect(template.render('{content}', 'hi')).toBe('[{content}] hi');
    });
});

describe('instanceNotice', () => {
    it('names the instance in every notice', () => {
        expect(instanceNotice('Dev Two', 'starting', 'running')).toBe('**INSTANCE Dev Two STARTED**');
        expect(instanceNotice('Dev Two', 'starting', 'stopped')).toBe('**INSTANCE Dev Two FAILED TO START**');
        expect(instanceNotice('Dev Two', 'stopping', 'stopped')).toBe('**INSTANCE Dev Two STOPPED**');
    });

    it('does not call a stop without a shutdown a crash, since a kill looks the same', () => {
        expect(instanceNotice('Dev Two', 'running', 'stopped'))
            .toBe('**INSTANCE Dev Two STOPPED WITHOUT SHUTTING DOWN**');
    });

    it('says nothing when a host or controller restart moves an instance through unknown', () => {
        expect(instanceNotice('X', 'running', 'unknown')).toBeNull();
        expect(instanceNotice('X', 'unknown', 'running')).toBeNull();
        expect(instanceNotice('X', 'unknown', 'stopped')).toBeNull();
    });

    it('says nothing for a created or deleted instance', () => {
        expect(instanceNotice('X', undefined, 'unassigned')).toBeNull();
        expect(instanceNotice('X', 'stopped', 'deleted')).toBeNull();
    });
});

describe('hostNotice', () => {
    it('reports the start and the end of a connection', () => {
        expect(hostNotice('h1', 'connect')).toBe('**HOST h1 CONNECTED**');
        expect(hostNotice('h1', 'close')).toBe('**HOST h1 DISCONNECTED**');
    });

    it('says nothing for a connection that drops and resumes', () => {
        expect(hostNotice('h1', 'drop')).toBeNull();
        expect(hostNotice('h1', 'resume')).toBeNull();
    });
});
