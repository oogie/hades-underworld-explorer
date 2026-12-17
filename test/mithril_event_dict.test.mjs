// De EventDict-shim: Mithril's listenerobject krijgt een toString, zodat een extensie die
// addEventListener omwikkelt en listener.toString() aanroept de render niet breekt.

import test from 'node:test';
import assert from 'node:assert/strict';
import m from 'mithril';

import { patchEventDict } from '../src/shared/helpers/mithril_event_dict.js';

//Minimaal nep-document met een addEventListener dat de extensie naspeelt (listener.toString()).
function extensionDocument() {
    const doc = { activeElement: null };
    doc.createElement = () => ({
        ownerDocument: doc,
        namespaceURI: 'http://www.w3.org/1999/xhtml',
        appendChild() { }, insertBefore() { }, removeChild() { },
        addEventListener(type, listener) { listener.toString(); }, removeEventListener() { },
    });
    return doc;
}

test('zonder shim breekt een extensie die listener.toString() aanroept de render', () => {
    const root = extensionDocument().createElement('div');
    assert.throws(() => m.render(root, m('i', { onclick() { } })), /toString is not a function/);
});

test('met shim heeft het listenerobject een toString en slaagt de render, ook als de extensie al actief is', () => {
    const proto = patchEventDict();   //zonder document-argument: raakt het echte DOM niet
    assert.equal(typeof proto.toString, 'function');

    const root = extensionDocument().createElement('div');
    m.render(root, m('i', { onclick() { } }));
    assert.equal(typeof root.vnodes[0].events.toString(), 'string');
    assert.equal(typeof root.vnodes[0].events.handleEvent, 'function');   //de normale werking blijft
});
