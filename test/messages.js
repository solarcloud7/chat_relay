import assert from 'node:assert/strict';

import {MessageTemplate, hostNotice, instanceNotice} from '../dist/node/src/messages.js';

describe('MessageTemplate', function() {
    it('fills in the instance name and the line', function() {
        const template = MessageTemplate.parse('[__instance_name__] __content__');
        assert.equal(template.render('S1', 'hi'), '[S1] hi');
        assert.equal(template.isFallback, false);
    });

    it('leaves the name out when the template does', function() {
        assert.equal(MessageTemplate.parse('__content__').render('S1', 'hi'), 'hi');
    });

    it('falls back to the default when there is no __content__', function() {
        for (const raw of ['[__instance_name__]', '', null, 7]) {
            const template = MessageTemplate.parse(raw);
            assert.equal(template.isFallback, true);
            assert.equal(template.render('S1', 'hi'), '[S1] hi');
        }
    });

    it('does not read a line as a replacement pattern', function() {
        assert.equal(MessageTemplate.parse('__content__').render('S1', 'a $& b $1'), 'a $& b $1');
    });

    it('does not expand an instance name that is a placeholder', function() {
        const template = MessageTemplate.parse('[__instance_name__] __content__');
        assert.equal(template.render('__content__', 'hi'), '[__content__] hi');
    });
});

describe('instanceNotice', function() {
    it('names the instance in every notice', function() {
        assert.equal(instanceNotice('Dev Two', 'starting', 'running'), '**INSTANCE Dev Two STARTED**');
        assert.equal(instanceNotice('Dev Two', 'starting', 'stopped'), '**INSTANCE Dev Two FAILED TO START**');
        assert.equal(instanceNotice('Dev Two', 'stopping', 'stopped'), '**INSTANCE Dev Two STOPPED**');
    });

    it('does not call a stop without a shutdown a crash, since a kill looks the same', function() {
        assert.equal(
            instanceNotice('Dev Two', 'running', 'stopped'),
            '**INSTANCE Dev Two STOPPED WITHOUT SHUTTING DOWN**',
        );
    });

    it('says nothing when a host or controller restart moves an instance through unknown', function() {
        assert.equal(instanceNotice('X', 'running', 'unknown'), null);
        assert.equal(instanceNotice('X', 'unknown', 'running'), null);
        assert.equal(instanceNotice('X', 'unknown', 'stopped'), null);
    });

    it('says nothing for a created or deleted instance', function() {
        assert.equal(instanceNotice('X', undefined, 'unassigned'), null);
        assert.equal(instanceNotice('X', 'stopped', 'deleted'), null);
    });
});

describe('hostNotice', function() {
    it('reports the start and the end of a connection', function() {
        assert.equal(hostNotice('h1', 'connect'), '**HOST h1 CONNECTED**');
        assert.equal(hostNotice('h1', 'close'), '**HOST h1 DISCONNECTED**');
    });

    it('says nothing for a connection that drops and resumes', function() {
        assert.equal(hostNotice('h1', 'drop'), null);
        assert.equal(hostNotice('h1', 'resume'), null);
    });
});
