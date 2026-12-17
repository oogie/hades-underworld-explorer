import test from 'node:test';
import assert from 'node:assert/strict';

import { mollweide, robinson, hammer, winkel3, polarNorth, polarSouth, contains, centred, centrable, wrapLng, R, MAP_PROJECTIONS, MAP_POLES, projectionKey } from '../src/shared/geo/projections.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);

test('Mollweide: het rekenvoorbeeld van Snyder (φ 50°, λ 15° vanaf de middenmeridiaan, R 1)', () => {
    const [x, y] = mollweide.forward(50, 15);
    near(x / R, 0.1788845, 1e-6, 'x');
    near(y / R, 0.9208758, 1e-6, 'y');
});

test('Mollweide: de rand van de wereld en de polen', () => {
    const [xmax, ymax] = mollweide.bounds;
    near(mollweide.forward(0, 180)[0], xmax, 1e-6);
    near(mollweide.forward(0, 180)[0], 2 * Math.SQRT2 * R, 1e-6);
    near(mollweide.forward(90, 0)[1], ymax, 1e-6);
    near(mollweide.forward(90, 123)[0], 0, 1e-6, 'de pool is één punt');
    assert.deepEqual(mollweide.inverse(0, ymax), [90, 0]);
});

test('Robinson: de uiterste maten zijn die van ESRI:54030', () => {
    near(robinson.forward(0, 180)[0], 17005833.3, 1, 'halve breedte');
    near(robinson.forward(90, 0)[1], 8625154.5, 1, 'halve hoogte');
    near(robinson.forward(-90, 0)[1], -8625154.5, 1);
    near(robinson.forward(0, 0)[0], 0, 1e-9);
});

test('Hammer: oppervlaktegetrouw, de wereld is de ellips van Mollweide en de polen zijn punten', () => {
    assert.deepEqual(hammer.bounds, mollweide.bounds);
    near(hammer.forward(0, 180)[0], 2 * Math.SQRT2 * R, 1e-6, 'halve breedte');
    near(hammer.forward(90, 0)[1], Math.SQRT2 * R, 1e-6, 'halve hoogte');
    near(hammer.forward(90, 123)[0], 0, 1e-6, 'de pool is één punt');
    near(hammer.forward(0, 0)[0], 0, 1e-9);
    //een vakje van h bij h graden beslaat overal R² cos φ h² (in radialen)
    const h = 1e-4, rad = Math.PI / 180;
    for (const [lat, lng] of [[0, 0], [30, 60], [-55, -140], [80, 170], [10, -179]]) {
        const [x0, y0] = hammer.forward(lat, lng);
        const [x1, y1] = hammer.forward(lat + h, lng);
        const [x2, y2] = hammer.forward(lat, lng + h);
        const area = Math.abs((x2 - x0) * (y1 - y0) - (x1 - x0) * (y2 - y0));
        near(area / (R * R * h * h * rad * rad), Math.cos(lat * rad), 1e-4, `oppervlak bij ${lat},${lng}`);
    }
    //de parallellen zijn bogen: op de rand ligt een breedte hoger dan op de middenmeridiaan
    assert.ok(hammer.forward(40, 180)[1] > hammer.forward(40, 0)[1]);
});

test('Winkel-Tripel: het gemiddelde van Aitoff en de equidistante cilinderprojectie op acos(2/π)', () => {
    near(winkel3.bounds[0], (1 + Math.PI / 2) * R, 1e-6);
    near(winkel3.bounds[1], Math.PI / 2 * R, 1e-6);
    const rad = Math.PI / 180;
    //op de middenmeridiaan zijn beide afstandsgetrouw: y = R φ
    for (const lat of [-90, -45, 10, 60, 90]) near(winkel3.forward(lat, 0)[1], R * lat * rad, 1e-6, `y bij ${lat}`);
    //op de evenaar: Aitoff geeft R λ, de cilinder R λ 2/π
    for (const lng of [-180, -30, 75, 180]) near(winkel3.forward(0, lng)[0], R * lng * rad * (1 + 2 / Math.PI) / 2, 1e-6, `x bij ${lng}`);
    //de pool is een rechte lijn van -R tot R op y = πR/2
    near(winkel3.forward(90, 180)[0], R, 1e-6, 'het eind van de poollijn');
    near(winkel3.forward(90, -90)[0], -R / 2, 1e-6);
    near(winkel3.forward(90, 77)[1], Math.PI / 2 * R, 1e-6);
    //Aitoff in een punt uitgeschreven (φ 50°, λ 15°): α = acos(cos φ cos λ/2)
    const phi = 50 * rad, lam = 15 * rad;
    const alpha = Math.acos(Math.cos(phi) * Math.cos(lam / 2));
    const [x, y] = winkel3.forward(50, 15);
    near(x / R, (lam * 2 / Math.PI + 2 * alpha * Math.cos(phi) * Math.sin(lam / 2) / Math.sin(alpha)) / 2, 1e-12, 'x');
    near(y / R, (phi + alpha * Math.sin(phi) / Math.sin(alpha)) / 2, 1e-12, 'y');
    //op de poollijn en erboven: de pool, met de lengte van de poollijn
    assert.deepEqual(winkel3.inverse(R / 2, Math.PI / 2 * R), [90, 90]);
    assert.ok(contains(winkel3, R / 2, Math.PI / 2 * R));
    assert.ok(!contains(winkel3, R * 1.01, Math.PI / 2 * R), 'voorbij het eind van de poollijn');
});

for (const proj of [mollweide, robinson, hammer, winkel3]) {
    test(`${proj.key}: heen en terug over een raster`, () => {
        for (let lat = -90; lat <= 90; lat += 7.5) {
            for (let lng = -180; lng <= 180; lng += 15) {
                const [x, y] = proj.forward(lat, lng);
                const [lat2, lng2] = proj.inverse(x, y);
                near(lat2, lat, 1e-7, `lat bij ${lat},${lng}`);
                if (Math.abs(lat) < 90) near(lng2, lng, 1e-7, `lng bij ${lat},${lng}`);
                assert.ok(contains(proj, x, y), `binnen bij ${lat},${lng}`);
            }
        }
    });

    test(`${proj.key}: buiten de wereldrand geeft inverse een eindige waarde en contains false`, () => {
        const [xmax, ymax] = proj.bounds;
        assert.ok(!contains(proj, xmax, ymax), 'de hoek van de omhullende');
        assert.ok(!contains(proj, 0, ymax * 1.01), 'boven de pool');
        assert.ok(!contains(proj, xmax * 1.001, 0), 'net voorbij de evenaarrand');
        for (const [x, y] of [[xmax * 3, ymax * 3], [0, -ymax * 2], [xmax, ymax]]) {
            const [lat, lng] = proj.inverse(x, y);
            assert.ok(Number.isFinite(lat) && Number.isFinite(lng), `eindig bij ${x},${y}`);
            assert.ok(Math.abs(lat) <= 90 && Math.abs(lng) <= 360);
        }
    });

    test(`${proj.key}: doorlopend voorbij ±180, voor lijnen over de datumgrens`, () => {
        const [x1] = proj.forward(10, 170);
        const [x2] = proj.forward(10, 190);
        const [x3] = proj.forward(10, 210);
        //bij rechte parallellen in gelijke stappen; bij Hammer en Winkel-Tripel (bogen) alleen verder naar rechts
        if (proj === hammer || proj === winkel3) assert.ok(x1 < x2 && x2 < x3 && x3 - x2 < 2 * (x2 - x1));
        else near(x3 - x2, x2 - x1, 1e-6);
        const [lat, lng] = proj.inverse(...proj.forward(10, 190));
        near(lat, 10, 1e-7);
        near(lng, 190, 1e-7, 'net buiten de wereldrand loopt inverse door');
        assert.ok(!contains(proj, ...proj.forward(10, 190)));
    });

    test(`${proj.key}: de rand van de wereld valt binnen de omhullende en op de wereldrand zelf`, () => {
        const [xmax, ymax] = proj.bounds;
        for (const [lat, lng] of proj.outline(5)) {
            const [x, y] = proj.forward(lat, lng);
            assert.ok(Math.abs(x) <= xmax + 1e-6 && Math.abs(y) <= ymax + 1e-6, `binnen de omhullende bij ${lat},${lng}`);
            assert.ok(contains(proj, x, y), `de rand hoort erbij, bij ${lat},${lng}`);
            if (Math.abs(lat) < 90) assert.ok(!contains(proj, x * 1.001, y), `net buiten de rand bij ${lat},${lng}`);
        }
    });
}

test('de paneelkeuzes: mercator eerst, dan de eigen projecties; de wereldkaarten hebben een middenmeridiaan, mercator en de poolkaart niet', () => {
    assert.deepEqual(MAP_PROJECTIONS.map((p) => p.value), ['mercator', 'robinson', 'mollweide', 'hammer', 'winkel3', 'polar']);
    assert.deepEqual(MAP_PROJECTIONS.map((p) => centrable(p.value)), [false, true, true, true, true, false]);
});

test('de poolkaart is één keuze met de pool als kind; de sleutel van de projectie volgt uit beide', () => {
    assert.deepEqual(MAP_POLES.map((p) => p.value), [90, -90]);
    assert.equal(projectionKey('polar', 90), 'polar_north');
    assert.equal(projectionKey('polar', -90), 'polar_south');
    assert.equal(projectionKey('polar', '-90'), 'polar_south', 'de waarde kan als tekst uit een instellingenbestand komen');
    assert.equal(projectionKey('polar', undefined), 'polar_north', 'zonder pool: noord');
    assert.equal(projectionKey('mercator', -90), 'mercator');
    assert.equal(projectionKey('mollweide'), 'mollweide');
});

test('poolkaart: de pool in het midden, de straal evenredig met de afstand tot de pool, de andere pool op de rand', () => {
    near(polarNorth.forward(90, 123)[0], 0, 1e-6, 'de pool is één punt');
    near(polarNorth.forward(90, 123)[1], 0, 1e-6);
    near(Math.hypot(...polarNorth.forward(0, 45)), Math.PI / 2 * R, 1e-6, 'de evenaar op een kwart omtrek');
    near(Math.hypot(...polarNorth.forward(-90, 45)), Math.PI * R, 1e-6, 'de zuidpool op de rand');
    assert.deepEqual(polarNorth.bounds, [Math.PI * R, Math.PI * R]);
    //noord: 0° onderaan, 90E rechts (oost tegen de klok in, van boven gezien); zuid: 0° bovenaan, 90E rechts
    const r = Math.PI / 2 * R;
    near(polarNorth.forward(0, 0)[1], -r, 1e-6, 'noord: 0° onder');
    near(polarNorth.forward(0, 90)[0], r, 1e-6, 'noord: 90E rechts');
    near(polarNorth.forward(0, 180)[1], r, 1e-6, 'noord: 180° boven');
    near(polarSouth.forward(0, 0)[1], r, 1e-6, 'zuid: 0° boven');
    near(polarSouth.forward(0, 90)[0], r, 1e-6, 'zuid: 90E rechts');
    assert.deepEqual(polarSouth.inverse(0, 0), [-90, 0]);
});

for (const proj of [polarNorth, polarSouth]) {
    test(`${proj.key}: heen en terug over een raster, de hele wereld binnen de schijf`, () => {
        for (let lat = -90; lat <= 90; lat += 7.5) {
            for (let lng = -179; lng <= 180; lng += 15) {
                const [x, y] = proj.forward(lat, lng);
                const [lat2, lng2] = proj.inverse(x, y);
                near(lat2, lat, 1e-7, `lat bij ${lat},${lng}`);
                if (Math.abs(lat) < 90) near(lng2, lng, 1e-7, `lng bij ${lat},${lng}`);
                assert.ok(contains(proj, x, y), `binnen bij ${lat},${lng}`);
                assert.ok(proj.hasLng(x, y));
            }
        }
        assert.ok(!contains(proj, Math.PI * R * 1.001, 0), 'net voorbij de rand');
        assert.ok(!contains(proj, Math.PI * R, Math.PI * R), 'de hoek van de omhullende');
        const [lat, lng] = proj.inverse(Math.PI * R * 2, Math.PI * R);
        assert.equal(lat, -proj.pole, 'voorbij de rand: de andere pool');
        assert.ok(Number.isFinite(lng));
        assert.equal(centred(proj, 90), proj, 'geen middenmeridiaan');
        const rim = proj.outline(10);
        assert.equal(rim.length, 36);
        assert.ok(rim.every(([lat]) => lat === -proj.pole));
    });
}

test('de wereldrand van Mollweide: langs -180 omhoog, langs 180 omlaag, met middenmeridiaan verschoven', () => {
    const rim = mollweide.outline(45);
    assert.deepEqual(rim, [[-90, -180], [-45, -180], [0, -180], [45, -180], [90, -180], [90, 180], [45, 180], [0, 180], [-45, 180], [-90, 180]]);
    assert.deepEqual(centred(mollweide, 180).outline(90).map(([, lng]) => lng), [0, 0, 0, 360, 360, 360]);
});

test('centred: de wereld loopt van lon0-180 tot lon0+180; inverse geeft de lengte doorlopend terug', () => {
    const pacific = centred(mollweide, 180);
    assert.equal(pacific.lon0, 180);
    near(pacific.forward(0, 180)[0], 0, 1e-6, '180° staat in het midden');
    near(pacific.forward(0, 0)[0], -mollweide.bounds[0], 1e-6, '0° op de linkerrand');
    near(pacific.forward(0, 360)[0], mollweide.bounds[0], 1e-6, '360° op de rechterrand');
    const [, lng] = pacific.inverse(...pacific.forward(10, 350));
    near(lng, 350, 1e-7, 'niet naar -10 gevouwen');
    assert.ok(contains(pacific, ...pacific.forward(10, 350)));
    assert.ok(!contains(pacific, mollweide.bounds[0] * 1.001, 0));
    assert.equal(centred(mollweide, 0), mollweide, 'zonder verschuiving de projectie zelf');
    assert.equal(centred(robinson, 270).lon0, -90, '270E is -90');
    for (const proj of [hammer, winkel3]) {
        const asia = centred(proj, 90);
        near(asia.forward(0, 90)[0], 0, 1e-6, `${proj.key}: 90° staat in het midden`);
        const [lat2, lng2] = asia.inverse(...asia.forward(-35, 260));
        near(lat2, -35, 1e-7);
        near(lng2, 260, 1e-7, `${proj.key}: niet naar -100 gevouwen`);
        assert.ok(contains(asia, ...asia.forward(-35, 260)));
    }
});

test('wrapLng: in -180..180, de randen zelf blijven staan', () => {
    assert.deepEqual([181, -181, 540, 541, 180, -180, 0].map(wrapLng), [-179, 179, 180, -179, 180, -180, 0]);
});
