//Mithril registreert per element één EventDict (object zonder prototype) als listener. Sommige
//browserextensies omwikkelen addEventListener en roepen listener.toString() aan; dat gooit dan
//"listener.toString is not a function" en de render breekt af. Deze shim geeft het
//EventDict-prototype alsnog een toString. Hij moet één keer worden aangeroepen, vóór de eerste
//m.mount of m.route. De dummy-render loopt over een nep-element en niet over het echte DOM, want
//daar zit die extensie ook.

import m from 'mithril';

function fakeRoot() {
    const doc = { activeElement: null };
    doc.createElement = () => ({
        ownerDocument: doc,
        namespaceURI: 'http://www.w3.org/1999/xhtml',
        appendChild() { }, insertBefore() { }, removeChild() { },
        addEventListener() { }, removeEventListener() { },
    });
    return doc.createElement('div');
}

export function patchEventDict() {
    try {
        const root = fakeRoot();
        m.render(root, m('i', { onclick() { } }));
        const proto = Object.getPrototypeOf(root.vnodes[0].events);
        m.render(root, []);
        if (proto && typeof proto.toString !== 'function') {
            proto.toString = function toString() { return 'function handleEvent() { [mithril EventDict] }'; };
        }
        return proto;
    } catch {
        return null;   //nooit de start van de app blokkeren
    }
}
