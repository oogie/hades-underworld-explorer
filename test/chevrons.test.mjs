// De carets langs de omhullenden van een slice-reeks: aantal, verdeling en richting.

import test from 'node:test';
import assert from 'node:assert/strict';

import { chevronsAlong } from '../src/shared/workbench/tools/chevrons.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('een korte lijn krijgt geen caret, een iets langere precies één in het midden', () => {
    assert.deepEqual(chevronsAlong([{ x: 0, y: 0 }, { x: 3, y: 0 }]), []);
    const one = chevronsAlong([{ x: 0, y: 0 }, { x: 20, y: 0 }]);
    assert.equal(one.length, 1);
    assert.ok(near(one[0][1].x, 10) && near(one[0][1].y, 0));
});

test('om de spacing een caret, symmetrisch verdeeld', () => {
    const out = chevronsAlong([{ x: 0, y: 0 }, { x: 100, y: 0 }], { spacing: 40 });
    assert.deepEqual(out.map((c) => Math.round(c[1].x)), [30, 70]);
});

test('de punt wijst in de looprichting en de benen liggen erachter, weerszijden van de lijn', () => {
    const [[leg1, tip, leg2]] = chevronsAlong([{ x: 0, y: 0 }, { x: 0, y: 20 }], { size: 5, halfAngle: 45 });
    assert.ok(near(tip.y, 10));
    assert.ok(leg1.y < tip.y && leg2.y < tip.y);               //achter de punt (de lijn loopt naar +y)
    assert.ok(near(leg1.x, -leg2.x) && !near(leg1.x, 0));      //links en rechts van de lijn
    assert.ok(near(Math.hypot(leg1.x - tip.x, leg1.y - tip.y), 5));
});

test('een gebogen lijn: de caret volgt het segment waar hij op ligt', () => {
    const pts = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 80 }];
    const out = chevronsAlong(pts, { spacing: 1000 });   //één caret, halverwege: op (20, 30), in het tweede segment
    assert.equal(out.length, 1);
    const [leg1, tip] = out[0];
    assert.ok(near(tip.x, 20) && near(tip.y, 30));
    assert.ok(leg1.y < tip.y);   //het tweede segment loopt naar +y, dus de benen liggen bij -y
});
