import assert from 'node:assert/strict';

import {ChangeReporter, OncePerKey} from '../dist/node/src/diagnostics.js';

const warn = (text) => ({level: 'warn', text});

describe('ChangeReporter', function() {
    it('writes a line when it appears and not again while it stays', function() {
        const written = [];
        const reporter = new ChangeReporter(diagnostic => written.push(diagnostic.text));

        reporter.report([warn('a'), warn('b')]);
        reporter.report([warn('a'), warn('c')]);

        assert.deepEqual(written, ['a', 'b', 'c']);
    });

    it('writes a line again when it went away and came back', function() {
        const written = [];
        const reporter = new ChangeReporter(diagnostic => written.push(diagnostic.text));

        reporter.report([warn('a')]);
        reporter.report([]);
        reporter.report([warn('a')]);

        assert.deepEqual(written, ['a', 'a']);
    });

    it('writes everything again after a reset', function() {
        const written = [];
        const reporter = new ChangeReporter(diagnostic => written.push(diagnostic.text));

        reporter.report([warn('a')]);
        reporter.reset();
        reporter.report([warn('a')]);

        assert.deepEqual(written, ['a', 'a']);
    });
});

describe('OncePerKey', function() {
    it('runs once for each key until it is reset', function() {
        const ran = [];
        const guard = new OncePerKey();

        guard.once('x', () => ran.push('x'));
        guard.once('x', () => ran.push('x'));
        guard.once('y', () => ran.push('y'));
        guard.reset();
        guard.once('x', () => ran.push('x'));

        assert.deepEqual(ran, ['x', 'y', 'x']);
    });
});
