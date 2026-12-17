// Het tekengereedschap van Slices: één doorsnede, of de twee eindprofielen van een reeks langs een
// rechte lijn of een bezier-curve. Grepen op begin, eind en midden van elk profiel, op de
// controlepunten van de curve, en een verplaats- en draaigreep voor de hele figuur. De mechaniek
// (markers, slepen, labels, afronden, in- en uithaken op MapCanvas) komt uit map_tool.js; de
// geometrie staat in de werkbladstate (geo/slicepath.js).
//
// Een doorsnede kan ook als beginpunt + azimut + lengte vastliggen (geo/sliceazimuth.js; tot 360°):
// de enkele doorsnede in modus 'azimuth', de twee eindprofielen van een reeks in 'lineAzimuth' en
// 'curveAzimuth'. Zo'n doorsnede heeft drie grepen: het beginpunt (verplaatst de lijn), een
// draaigreep achter het beginpunt, in het verlengde van de lijn (draait om het beginpunt; een
// stippellijntje verbindt hem met het beginpunt) en een lengtegreep vlak bij het begin, net onder de
// lijn, met een pijl die met de lijn meedraait. Die schuift alleen langs de lijn: vooruit maakt de
// lijn langer, terug korter, en na loslaten ligt hij weer bij het begin. Een reeks in deze vorm houdt
// daarnaast de verplaats- en draaigreep van de hele figuur; het pad loopt door de beginpunten.
//
// Een draaireeks (modus 'rotate', geo/slicerotate.js) is een waaier van doorsnedes om één draaipunt.
// Grepen: het draaipunt (verplaatst alles), een draaigreep op de eerste en een op de laatste richting
// (elk draait zijn eigen rand van de waaier, de andere blijft staan; tot een hele omloop) en de
// lengtegreep bij het draaipunt. Een boogje met carets om het draaipunt toont de draairichting.
//
// Een reeks langs een pad (modus 'path', geo/slicetrack.js): doorsnedes loodrecht op een pad van losse
// punten. Een greep per padpunt (slepen verplaatst; dubbelklik, rechtsklik of Delete haalt het weg), op
// het midden van elk padstuk een kleine greep die bij het slepen daar een punt invoegt, de lengtegreep
// bij het begin van het pad en een greep die het hele pad verplaatst. Het aantal grepen groeit mee met
// het aantal punten (de andere modi hebben een vaste lijst). Met "add points" aan (setAdding) zet elke
// klik op de kaart een punt aan het eind van het pad.
//
// De richting begin -> eind doet ertoe: die bepaalt wat er in het plaatje links en rechts komt.
// Daarom is de begingreep gevuld en de eindgreep open, met een L en een R erin, en heeft het tweede
// eindprofiel van een reeks omgekeerde kleuren, zodat je ziet welke de eerste is. Langs de twee
// omhullenden van een reeks lopen carets van A naar B: de volgorde waarin de doorsnedes gemaakt worden.

import L from 'leaflet';
import './slice_tool.css';

import { normalizeAngle, clamp, snapAngle } from '../../geo/sphere.js';
import * as arcs from '../../geo/slicearc.js';
import * as lines from '../../geo/sliceline.js';
import * as paths from '../../geo/slicepath.js';
import * as azimuths from '../../geo/sliceazimuth.js';
import * as rotates from '../../geo/slicerotate.js';
import * as tracks from '../../geo/slicetrack.js';
import { createMapTool, snapPoint, formatPoint } from './map_tool.js';


//afstand van de draaigreep buiten de greep waar hij aan hangt, in beeldpunten zodat hij niet meeschaalt
const ROTATION_OFFSET_PX = 30;
const SNAP_TITLE = ' (hold Shift to snap to the grid)';
//de grepen van de vorm punt + azimut + lengte, in beeldpunten vanaf het beginpunt: de lengtegreep zo ver
//langs de lijn en zo ver eronder, de draaigreep zo ver achter het beginpunt (de lijn loopt ervan af)
const LENGTH_OFFSET_PX = 30;
const LENGTH_BELOW_PX = 16;
const AZIMUTH_ROTATE_OFFSET_PX = 40;
//de twee draaigrepen van een draaireeks liggen op hun eigen richting, zo ver van het draaipunt; op
//verschillende afstand, zodat ze bij een hele omloop (zelfde richting) niet op elkaar liggen
const TURN_OFFSET_PX = { first: 64, last: 96 };

//de greep waar de draaigreep aan hangt: het eind van de doorsnede, bij een reeks van profiel B; in de
//standaardfiguur (west-oost, B onder A) is dat rechtsonder, en hij draait met de figuur mee. Bij een
//reeks in de azimutvorm is het het beginpunt van B: de draaigreep ligt dan in het verlengde van het pad
function rotationAnchor(model, mode) {
    if (paths.isAzimuthMode(mode)) return model.b.point;
    return arcs.handlePositions(arcs.makeArc(mode === 'simple' ? model : model.b)).end;
}

//de richting van de (eerste) doorsnede in zijn anker (midden of beginpunt), 0..360 met de klok mee vanaf noord
function azimuthOf(model, mode) {
    return lines.anchorOf(mode === 'simple' ? model : model.a).azimuth;
}

function compass(deg) {
    return ((Math.round(deg) % 360) + 360) % 360;
}


// ---------------------------------------------------------------------------
// De grepen per modus. Elke greep weet waar hij ligt en wat hij aan het model verandert.
//   { key, className, title, position(model, ctx), drag(model, latlng, ctx) -> model,
//     start(model, latlng, ctx)?, label(model, ctx)? }
// Zonder label toont de greep zijn coördinaat; met een modifier-toets ligt die op hele graden.
// ---------------------------------------------------------------------------

//een greep van één doorsnede: bij simpel het model zelf, bij een reeks profiel `name` (a of b)
function profileHandle(name, kind) {
    const target = (model) => (name ? model[name] : model);
    const label = name ? ` ${name.toUpperCase()}` : '';
    const titles = {
        center: `move profile${label}`,
        start: `start of profile${label}: the left side of the image`,
        end: `end of profile${label}: the right side of the image`,
    };

    return {
        key: `${name || 'one'}_${kind}`,
        className: `handle_${kind}`,
        title: titles[kind] + SNAP_TITLE,
        html: { start: 'L', end: 'R' }[kind] || '',
        position: (model) => arcs.handlePositions(arcs.makeArc(target(model)))[kind],
        drag: (model, ll, ctx) => {
            const patch = kind === 'center'
                ? arcs.dragCenter(target(model), ll.lng, ll.lat)
                : arcs.dragEndpoint(target(model), kind, ll.lng, ll.lat);

            if (!name) return { ...model, ...patch };

            const next = { ...model, [name]: { ...target(model), ...patch } };
            return kind !== 'center' && ctx.linked() ? paths.equalizeLengths(next, name) : next;
        },
    };
}

//het middelpunt van een curve-profiel neemt het controlepunt dat eraan vasthaakt met dezelfde
//verplaatsing mee, zoals het handvat van een bezier-anker meebeweegt met dat anker
function curveCentreHandle(name) {
    const control = name === 'a' ? 'c1' : 'c2';
    const base = profileHandle(name, 'center');

    return {
        ...base,
        drag: (model, ll) => {
            const before = lines.describe(model[name]).center;
            const profile = { ...model[name], ...arcs.dragCenter(model[name], ll.lng, ll.lat) };
            const after = lines.describe(profile).center;
            return { ...model, [name]: profile, [control]: paths.shiftControl(model[control], before, after) };
        },
    };
}

//een bezier-controlepunt: een gewoon lon/lat-punt dat je vrij sleept
function controlHandle(which) {
    return {
        key: which,
        className: 'handle_control',
        title: `curve control point ${which === 'c1' ? '1' : '2'}` + SNAP_TITLE,
        position: (model) => model[which],
        drag: (model, ll) => ({ ...model, [which]: { lat: clamp(ll.lat, -arcs.LIMITS.maxLat, arcs.LIMITS.maxLat), lng: normalizeAngle(ll.lng) } }),
    };
}

//de hele figuur verslepen
const FIGURE_HANDLE = {
    key: 'figure',
    className: 'handle_figure',
    title: 'move everything' + SNAP_TITLE,
    position: (model, ctx) => paths.figureCentre(model, ctx.mode),
    drag: (model, ll, ctx) => paths.moveFigure(model, ctx.mode, ll),
};

//de hele figuur draaien om haar middelpunt; de hoek volgt de aanwijzer op het scherm. Gedraaid wordt
//vanaf de figuur zoals hij bij het pakken lag, zodat afronden (de richting op 15°) niet blijft hangen
//op een eerdere afgeronde stap.
//Op een bol verandert een draaiing om het middelpunt van een reeks de richting van profiel A niet
//precies met de draaihoek (bij 20° afstand scheelt het al een paar graden). Eén correctie is dus ook
//niet exact: dan hing de figuur een halve graad van de muisstand af terwijl het label 60° zei. Daarom
//herhaald tot de richting op het raster staat; dan is de figuur bij één label altijd dezelfde
function snapRotation(model, mode) {
    let next = model;
    const target = snapAngle(azimuthOf(next, mode));
    for (let i = 0; i < 20; i++) {
        const off = normalizeAngle(target - azimuthOf(next, mode));
        if (Math.abs(off) < 1e-7) break;
        next = paths.rotateFigure(next, mode, off);
    }
    return next;
}

const ROTATE_HANDLE = {
    key: 'rotate',
    ownSnap: true,
    className: 'handle_rotate',
    title: 'rotate everything (hold Shift for steps of 15°)',
    position: (model, ctx) => ctx.pushOut(paths.figureCentre(model, ctx.mode), rotationAnchor(model, ctx.mode), ROTATION_OFFSET_PX),
    //het stippellijntje van de greep naar het punt waar hij aan hangt
    tether: { shape: 'rotateLine', anchor: (model, ctx) => rotationAnchor(model, ctx.mode) },
    start: (model, ll, ctx) => {
        ctx.grab = { angle: ctx.screenAngle(paths.figureCentre(model, ctx.mode), ll), model };
    },
    drag: (model, ll, ctx) => {
        const { mode } = ctx;
        const start = ctx.grab.model;
        const next = paths.rotateFigure(start, mode, normalizeAngle(ctx.screenAngle(paths.figureCentre(start, mode), ll) - ctx.grab.angle));
        return ctx.snap ? snapRotation(next, mode) : next;
    },
    label: (model, ctx) => `${compass(azimuthOf(model, ctx.mode))}°`,
};

// De grepen van de vorm punt + azimut + lengte (model: {point, azimuth, length})

//een punt vlak voorbij het beginpunt op de lijn: geeft de richting van de lijn op het scherm
const ahead = (model) => azimuths.near(model, Math.min(model.length, 1));

//de richting van de lijn bij het beginpunt, in graden op het scherm (met de klok mee vanaf rechts)
const lineAngle = (model, ctx) => ctx.screenAngle(model.point, ahead(model));

//hetzelfde op booglengte x vanaf het beginpunt: op de kaart is de lijn krom, dus verderop wijst hij anders.
//Gemeten over een klein stukje lijn; valt de kaartrand (±180) daar net in, dan over het stukje ervoor
function lineAngleAt(model, ctx, x) {
    const arc = azimuths.makeArc(model);
    const at = (d) => { const p = arcs.at(arc, d); return { lat: p.lat, lng: normalizeAngle(p.lng) }; };
    const step = 0.5;
    const [a, b] = [at(x), at(x + step)];
    return Math.abs(b.lng - a.lng) > 180 ? ctx.screenAngle(at(x - step), a) : ctx.screenAngle(a, b);
}

//de verschuiving op het scherm naar "net onder de lijn", bij een lijn die daar onder `angle` loopt: loodrecht
//op de lijn, aan de onderkant van het scherm (bij een lijn recht omhoog of omlaag: rechts ervan)
//side: +1 of -1, welke kant van de lijn dat is. Tijdens het slepen blijft de kant van het pakken staan,
//anders springt de greep naar de overkant zodra de lijn onderweg door de verticaal draait
function belowLine(angle, side) {
    const a = angle * Math.PI / 180;
    let [x, y] = [-Math.sin(a), Math.cos(a)];
    const flip = side ? side < 0 : (y < -1e-9 || (Math.abs(y) <= 1e-9 && x < 0));
    if (flip) [x, y] = [-x, -y];
    return { x: x * LENGTH_BELOW_PX, y: y * LENGTH_BELOW_PX, side: flip ? -1 : 1 };
}

//de pil van een lengtegreep, met een getekende dubbele pijl: een teken uit het lettertype staat niet in het midden
const LENGTH_HTML = '<span><svg width="16" height="8" viewBox="0 0 16 8" aria-hidden="true"><path d="M4 1 1 4l3 3M12 1l3 3-3 3M1.5 4h13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

//De drie grepen van één doorsnede in deze vorm: de enkele doorsnede (name null: het model zelf), of
//profiel `name` (a of b) van een reeks. `control` is bij een curve het controlepunt dat aan dit
//beginpunt vasthaakt (c1 of c2) en ermee meeschuift.
function azimuthHandles(name, control) {
    const target = (model) => (name ? model[name] : model);
    const put = (model, profile) => (name ? { ...model, [name]: profile } : profile);
    const other = name === 'a' ? 'b' : 'a';
    const label = name ? ` ${name.toUpperCase()}` : '';
    const key = (kind) => `${name || 'azimuth'}_${kind}`;

    const point = {
        key: key('point'),
        className: 'handle_start',
        title: `start of profile${label} (the left side of the image): moves the whole profile, azimuth and length stay` + SNAP_TITLE,
        html: 'L',
        position: (model) => target(model).point,
        drag: (model, ll) => {
            const profile = azimuths.movePoint(target(model), ll.lng, ll.lat);
            const next = put(model, profile);
            return control ? { ...next, [control]: paths.shiftControl(model[control], target(model).point, profile.point) } : next;
        },
    };

    //de lijn draait om het beginpunt tot hij recht van de aanwijzer af loopt
    const rotate = {
        key: key('rotate'),
        ownSnap: true,
        className: 'handle_rotate',
        title: `rotate profile${label} around its start (hold Shift for steps of 15°)`,
        //achter het beginpunt, in het verlengde van de lijn: de lijn wijst van de greep af
        position: (model, ctx) => ctx.offsetFrom(target(model).point, ahead(target(model)), -AZIMUTH_ROTATE_OFFSET_PX),
        tether: { shape: `turnLine${label.trim()}`, anchor: (model) => target(model).point },
        drag: (model, ll, ctx) => put(model, azimuths.pointAt(target(model), ll.lng, ll.lat, ctx.snap ? 15 : 0, 180)),
        label: (model) => `${compass(target(model).azimuth)}°`,
    };

    //De lengtegreep. De aanwijzer wordt op de grootcirkel van de lijn geprojecteerd; wat hij daarlangs
    //aflegt sinds het pakken komt bij de lengte (grenzen in sliceazimuth.LIMITS). De afgelegde weg wordt
    //stap voor stap opgeteld, zodat slepen voorbij 180° niet terugspringt.
    //Terug gesleept tot voorbij het beginpunt keert de lijn om (azimut 180° verder) en groeit hij aan de
    //andere kant. In een reeks keert het andere profiel dan mee om, zodat het lint heel blijft (alleen
    //dit profiel omkeren zou de reeks een halve slag laten draaien); met gekoppelde lengtes krijgt het
    //andere profiel ook de nieuwe lengte.
    //Tijdens het slepen staat de greep bij die projectie, net onder de lijn (dragPosition), dus hij kan
    //alleen langs de lijn. De pil draait met de lijn mee (rotation, in graden op het scherm): in rust
    //met de richting bij het begin, tijdens het slepen met de richting van de lijn op de plek waar hij
    //dan is.
    const length = {
        key: key('length'),
        ownSnap: true,
        className: 'handle_length',
        title: `drag along profile${label} to make it longer or shorter; drag back past the start to turn it the other way (hold Shift for whole steps)`,
        html: LENGTH_HTML,
        rotation: (model, ctx, dragging) => (dragging ? lineAngleAt(target(ctx.grab.model), ctx, ctx.grab.x) : lineAngle(target(model), ctx)),
        position: (model, ctx) => {
            const profile = target(model);
            const below = belowLine(lineAngle(profile, ctx));
            return ctx.offsetScreen(ctx.offsetFrom(profile.point, ahead(profile), LENGTH_OFFSET_PX), below.x, below.y);
        },
        start: (model, ll, ctx) => {
            const profile = target(model);
            ctx.grab = { model, x: azimuths.along(profile, ll.lng, ll.lat), travelled: 0, side: belowLine(lineAngle(profile, ctx)).side };
        },
        drag: (model, ll, ctx) => {
            const start = ctx.grab.model;
            const profile = target(start);
            const x = azimuths.along(profile, ll.lng, ll.lat);
            ctx.grab.travelled += normalizeAngle(x - ctx.grab.x);
            ctx.grab.x = x;
            //voorbij het beginpunt terug gesleept: de lijn keert om en groeit aan de andere kant
            const next = azimuths.lengthen(profile, ctx.grab.travelled, ctx.snap || 0, true);
            if (!name) return next;

            const turned = next.azimuth !== profile.azimuth;
            const partner = turned ? { ...start[other], azimuth: azimuths.compass(start[other].azimuth + 180) } : start[other];
            const series = { ...start, [name]: next, [other]: partner };
            return ctx.linked() ? paths.equalizeLengths(series, name) : series;
        },
        dragPosition: (model, ctx) => {
            const profile = target(ctx.grab.model);
            const p = arcs.at(azimuths.makeArc(profile), ctx.grab.x);
            const below = belowLine(lineAngleAt(profile, ctx, ctx.grab.x), ctx.grab.side);
            return ctx.offsetScreen({ lat: p.lat, lng: normalizeAngle(p.lng) }, below.x, below.y);
        },
        label: (model) => `${target(model).length.toFixed(1)}°`,
    };

    //tekenvolgorde: het beginpunt bovenop
    return [rotate, length, point];
}

// De grepen van een draaireeks (model: {point, azimuth, length, sweep, pivot, count})

//de straal uit het draaipunt in de eerste en in de laatste richting: daar zitten de grepen aan
const TURN_RAY = {
    first: (model) => rotates.ray(model),
    last: (model) => rotates.ray(model, rotates.endAzimuth(model)),
};

//Een draaigreep op de eerste of de laatste richting. Hij draait zijn eigen rand van de waaier om het
//draaipunt; de andere rand blijft staan, dus de draaihoek verandert mee. Wat de aanwijzer om het
//draaipunt draait wordt stap voor stap opgeteld (zoals bij de lengtegreep), zodat de draaihoek voorbij
//180° doorloopt tot een hele omloop, en niet omklapt als de aanwijzer over het draaipunt schiet.
function turnHandle(which) {
    const ray = TURN_RAY[which];
    return {
        key: `rotate_${which}`,
        ownSnap: true,
        className: 'handle_rotate',
        title: (which === 'first'
            ? 'direction of the first profile: drag around the pivot, the last direction stays'
            : 'direction where the rotation ends: drag around the pivot, up to a full turn either way')
            + ' (hold Shift for steps of 15°)',
        position: (model, ctx) => ctx.offsetFrom(model.point, ahead(ray(model)), TURN_OFFSET_PX[which]),
        tether: { shape: which === 'first' ? 'turnLineA' : 'turnLineB', anchor: (model) => model.point },
        start: (model, ll, ctx) => {
            ctx.grab = { model, angle: rotates.bearingTo(model, ll.lng, ll.lat), turned: 0 };
        },
        drag: (model, ll, ctx) => {
            const start = ctx.grab.model;
            const angle = rotates.bearingTo(start, ll.lng, ll.lat);
            //op het draaipunt zelf valt er geen richting aan te wijzen
            if (angle === null) return model;
            if (ctx.grab.angle !== null) {
                const [min, max] = rotates.turnRange(start, which);
                ctx.grab.turned = clamp(ctx.grab.turned + normalizeAngle(angle - ctx.grab.angle), min, max);
            }
            ctx.grab.angle = angle;
            return rotates.turn(start, which, ctx.grab.turned, ctx.snap ? 15 : 0);
        },
        label: (model) => (which === 'first'
            ? `${compass(model.azimuth)}°`
            : `${compass(rotates.endAzimuth(model))}° (${model.sweep > 0 ? '+' : '−'}${Math.abs(model.sweep).toFixed(0)}°)`),
    };
}

//het draaipunt: verslepen verplaatst de hele waaier, richtingen en lengte blijven staan
const PIVOT_HANDLE = {
    key: 'rotate_pivot',
    //rood met een witte rand (slice_tool.css), zodat hij zich losmaakt van de blauwe draaigrepen
    className: 'handle_figure handle_pivot',
    title: 'pivot: every profile passes through this point; drag to move everything' + SNAP_TITLE,
    position: (model) => model.point,
    drag: (model, ll) => rotates.movePivot(model, ll.lng, ll.lat),
};

//De lengtegreep van een draaireeks: als die van één doorsnede (azimuthHandles), langs de eerste
//richting. Alle doorsnedes krijgen de nieuwe lengte; ligt het draaipunt in het midden, dan groeien ze
//aan beide kanten. Terugslepen voorbij het draaipunt keert hier niets om: de lengte stopt op zijn minimum.
//rayOf(model): het stuk lijn waar de greep langs schuift, als {point, azimuth, length}; lengthen(model, delta, step)
function seriesLengthHandle({ key, title, rayOf, lengthen }) {
    return {
        key,
        ownSnap: true,
        className: 'handle_length',
        title,
        html: LENGTH_HTML,
        rotation: (model, ctx, dragging) => (dragging ? lineAngleAt(rayOf(ctx.grab.model), ctx, ctx.grab.x) : lineAngle(rayOf(model), ctx)),
        position: (model, ctx) => {
            const ray = rayOf(model);
            const below = belowLine(lineAngle(ray, ctx));
            return ctx.offsetScreen(ctx.offsetFrom(ray.point, ahead(ray), LENGTH_OFFSET_PX), below.x, below.y);
        },
        start: (model, ll, ctx) => {
            const ray = rayOf(model);
            ctx.grab = { model, x: azimuths.along(ray, ll.lng, ll.lat), travelled: 0, side: belowLine(lineAngle(ray, ctx)).side };
        },
        drag: (model, ll, ctx) => {
            const start = ctx.grab.model;
            const x = azimuths.along(rayOf(start), ll.lng, ll.lat);
            ctx.grab.travelled += normalizeAngle(x - ctx.grab.x);
            ctx.grab.x = x;
            return lengthen(start, ctx.grab.travelled, ctx.snap || 0);
        },
        dragPosition: (model, ctx) => {
            const ray = rayOf(ctx.grab.model);
            const p = arcs.at(azimuths.makeArc(ray), ctx.grab.x);
            const below = belowLine(lineAngleAt(ray, ctx, ctx.grab.x), ctx.grab.side);
            return ctx.offsetScreen({ lat: p.lat, lng: normalizeAngle(p.lng) }, below.x, below.y);
        },
        label: (model) => `${model.length.toFixed(1)}°`,
    };
}

const TURN_LENGTH_HANDLE = seriesLengthHandle({
    key: 'rotate_length',
    title: 'drag along the first profile to make all profiles longer or shorter (hold Shift for whole steps)',
    rayOf: TURN_RAY.first,
    lengthen: rotates.lengthen,
});

// De grepen van een reeks langs een pad (model: {points, length, flipped, anchor, count})

//de lengtegreep: langs de eerste doorsnede, vanaf het begin van het pad; alle doorsnedes krijgen de nieuwe lengte
const PATH_LENGTH_HANDLE = seriesLengthHandle({
    key: 'path_length',
    title: 'drag along the first profile to make all profiles longer or shorter (hold Shift for whole steps)',
    rayOf: tracks.firstRay,
    lengthen: tracks.lengthen,
});

//De greep die het hele pad verplaatst. Hij ligt niet op het pad (daar liggen de punten zelf) maar een
//stukje onder het midden ervan; verschoven wordt van waar hij gepakt is naar de aanwijzer, vanaf het
//pad zoals het bij het pakken lag.
const PATH_MOVE_OFFSET_PX = 28;
const PATH_MOVE_HANDLE = {
    key: 'path_move',
    className: 'handle_figure',
    title: 'move the whole path' + SNAP_TITLE,
    position: (model, ctx) => ctx.offsetScreen(tracks.centre(model), 0, PATH_MOVE_OFFSET_PX),
    start: (model, ll, ctx) => {
        ctx.grab = { model, from: { lat: ll.lat, lng: ll.lng } };
    },
    drag: (model, ll, ctx) => tracks.move(ctx.grab.model, ctx.grab.from, ll),
};

//een padpunt: slepen verplaatst het; weghalen met dubbelklik, rechtsklik (lang indrukken) of Delete
function pathPointHandle(index) {
    return {
        key: `path_point_${index}`,
        className: 'handle_control handle_path_point',
        title: `path point ${index + 1}: drag to move, double-click or press Delete to remove` + SNAP_TITLE,
        position: (model) => model.points[index],
        drag: (model, ll) => tracks.movePoint(model, index, ll.lng, ll.lat),
        remove: (model) => tracks.removePoint(model, index),
    };
}

//het midden van het padstuk na punt `index`: slepen voegt daar een punt in. Ingevoegd wordt in het pad
//zoals het bij het pakken lag, zodat één sleepbeweging één punt geeft.
function pathInsertHandle(index) {
    return {
        key: `path_insert_${index}`,
        className: 'handle_path_insert',
        size: 10,
        title: 'drag to add a path point here' + SNAP_TITLE,
        position: (model) => tracks.midpoints(model)[index],
        start: (model, ll, ctx) => {
            ctx.grab = { model };
        },
        drag: (model, ll, ctx) => tracks.insertPoint(ctx.grab.model, index, { lat: ll.lat, lng: ll.lng }),
        //tijdens het slepen: de plek van het nieuwe punt (de greep zelf ligt dan niet meer op een midden)
        label: (model) => formatPoint(model.points[index + 1] || model.points[index]),
    };
}

//de grepen die met het aantal padpunten meegroeien: per punt een, en per padstuk een om in te voegen.
//Tekenvolgorde: de punten boven de invoeggrepen
const PATH_DYNAMIC = [
    { count: (model) => model.points.length - 1, spec: pathInsertHandle },
    { count: (model) => model.points.length, spec: pathPointHandle },
];

//tekenvolgorde: de grepen onderaan de lijst komen bovenop
const HANDLES = {
    path: [PATH_LENGTH_HANDLE, PATH_MOVE_HANDLE],
    rotate: [turnHandle('first'), turnHandle('last'), TURN_LENGTH_HANDLE, PIVOT_HANDLE],
    azimuth: azimuthHandles(null),
    lineAzimuth: [ROTATE_HANDLE, FIGURE_HANDLE, ...azimuthHandles('a'), ...azimuthHandles('b')],
    curveAzimuth: [
        ROTATE_HANDLE, FIGURE_HANDLE, controlHandle('c1'), controlHandle('c2'),
        ...azimuthHandles('a', 'c1'), ...azimuthHandles('b', 'c2'),
    ],
    simple: [ROTATE_HANDLE, profileHandle(null, 'center'), profileHandle(null, 'start'), profileHandle(null, 'end')],
    line: [
        ROTATE_HANDLE, FIGURE_HANDLE,
        profileHandle('a', 'center'), profileHandle('b', 'center'),
        profileHandle('a', 'start'), profileHandle('b', 'start'), profileHandle('a', 'end'), profileHandle('b', 'end'),
    ],
    curve: [
        ROTATE_HANDLE, FIGURE_HANDLE, controlHandle('c1'), controlHandle('c2'),
        curveCentreHandle('a'), curveCentreHandle('b'),
        profileHandle('a', 'start'), profileHandle('b', 'start'), profileHandle('a', 'end'), profileHandle('b', 'end'),
    ],
};


// ---------------------------------------------------------------------------
// De vormen per modus, en hoe ze uit het model gevuld worden
// ---------------------------------------------------------------------------

const latlngs = (pieces) => pieces.map((piece) => piece.map((p) => [p.lat, p.lng]));

const shape = (className, options) => L.polyline([], { className, interactive: false, ...options });

//de twee doorsnedes die je zelf tekent, elk als twee lijnen over elkaar: een bredere eronder die
//als dunne rand doorkomt, en de lijn zelf erbovenop. Een stroke kent in SVG geen rand.
function endShapes() {
    return {
        firstRim: shape('slice_rim_first', { weight: 6 }),
        first: shape('slice_line', { weight: 4 }),
        secondRim: shape('slice_rim_second', { weight: 6 }),
        second: shape('slice_line_second', { weight: 4 }),
    };
}

function fillEnds(shapes, series, tool) {
    const first = latlngs(tool.pieces(lines.profilePieces([series[0]])));
    const second = latlngs(tool.pieces(lines.profilePieces([series[series.length - 1]])));
    shapes.firstRim.setLatLngs(first);
    shapes.first.setLatLngs(first);
    shapes.secondRim.setLatLngs(second);
    shapes.second.setLatLngs(second);
}

//het stippellijntje van een draaigreep naar het punt waar hij aan hangt
const tetherShape = () => shape('map_rotateline', { weight: 1, dashArray: '3 3' });

//volgorde is tekenvolgorde: de tussenliggende profielen onderop, daaroverheen de omhullenden met hun
//carets (zo blijven de pijltjes leesbaar tussen veel profielen), dan de twee getekende.
//azimuthForm: de profielen liggen vast als beginpunt + azimut + lengte en hebben elk een eigen draaigreep
function seriesShapes(curve, azimuthForm = false) {
    return {
        middles: shape('slice_middle', { weight: 2 }),
        edgeStart: shape('slice_edge', { weight: 1 }),
        edgeEnd: shape('slice_edge', { weight: 1 }),
        edgeCarets: shape('slice_edge_caret', { weight: 1.5, lineJoin: 'round' }),
        ...(curve ? {
            handleLines: shape('slice_handleline', { weight: 1 }),
            center: shape('slice_center', { weight: 3, dashArray: '5 5' }),
        } : {}),
        ...endShapes(),
        rotateLine: tetherShape(),
        ...(azimuthForm ? { turnLineA: tetherShape(), turnLineB: tetherShape() } : {}),
    };
}

function fillSeries(shapes, model, tool) {
    const series = lines.interpolate(model);
    const edges = lines.edgePieces(model);

    shapes.edgeStart.setLatLngs(latlngs(tool.pieces(edges.start)));
    shapes.edgeEnd.setLatLngs(latlngs(tool.pieces(edges.end)));
    //de carets lopen van A naar B, net als de omhullenden zelf
    shapes.edgeCarets.setLatLngs(latlngs(tool.pieces(tool.chevrons([...edges.start, ...edges.end]))));
    shapes.middles.setLatLngs(latlngs(tool.pieces(lines.profilePieces(series.slice(1, -1)))));
    fillEnds(shapes, series, tool);

    //het pad van de middelpunten alleen bij de curve: bij een rechte lijn loopt het recht tussen de
    //twee middelpuntgrepen door en voegt het niets toe
    if (shapes.center) {
        shapes.handleLines.setLatLngs(latlngs(tool.pieces(lines.handleLinePieces(model))));
        shapes.center.setLatLngs(latlngs(tool.pieces(lines.pathPieces(model))));
    }
}

const VIEWS = {
    //de reeks langs een pad: het pad gestippeld met carets in de looprichting, de doorsnedes er dwars op,
    //de eerste en de laatste zoals A en B van een reeks
    path: {
        shapes: () => ({
            middles: shape('slice_middle', { weight: 2 }),
            track: shape('slice_center', { weight: 3, dashArray: '5 5' }),
            trackCarets: shape('slice_edge_caret', { weight: 1.5, lineJoin: 'round' }),
            ...endShapes(),
        }),
        fill: (shapes, model, tool) => {
            const series = tracks.interpolate(model);
            const track = tracks.pathPieces(model);
            shapes.track.setLatLngs(latlngs(tool.pieces(track)));
            shapes.trackCarets.setLatLngs(latlngs(tool.pieces(tool.chevrons(track))));
            shapes.middles.setLatLngs(latlngs(tool.pieces(lines.profilePieces(series.slice(1, -1)))));
            fillEnds(shapes, series, tool);
        },
        dynamic: PATH_DYNAMIC,
    },
    simple: {
        shapes: () => ({
            rim: shape('slice_rim_first', { weight: 6 }),
            line: shape('slice_line', { weight: 4 }),
            rotateLine: tetherShape(),
        }),
        fill: (shapes, model, tool) => {
            const pieces = latlngs(tool.pieces(arcs.linePieces(arcs.makeArc(model))));
            shapes.rim.setLatLngs(pieces);
            shapes.line.setLatLngs(pieces);
        },
    },
    //punt + azimut + lengte: dezelfde lijn, bemonsterd vanaf het punt langs de azimut; tot een hele cirkel
    azimuth: {
        shapes: () => ({
            rim: shape('slice_rim_first', { weight: 6 }),
            line: shape('slice_line', { weight: 4 }),
            turnLine: tetherShape(),
        }),
        fill: (shapes, model, tool) => {
            const pieces = latlngs(tool.pieces(arcs.linePieces(azimuths.makeArc(model))));
            shapes.rim.setLatLngs(pieces);
            shapes.line.setLatLngs(pieces);
        },
    },
    line: { shapes: () => seriesShapes(false), fill: fillSeries },
    curve: { shapes: () => seriesShapes(true), fill: fillSeries },
    //de reeksen met profielen als beginpunt + azimut + lengte: dezelfde vormen, het pad door de beginpunten
    lineAzimuth: { shapes: () => seriesShapes(false, true), fill: fillSeries },
    curveAzimuth: { shapes: () => seriesShapes(true, true), fill: fillSeries },
    //de draaireeks: de waaier van doorsnedes, de eerste en de laatste zoals A en B van een reeks, en
    //een boogje met carets om het draaipunt in de draairichting
    rotate: {
        //het boogje over de tussenliggende doorsnedes heen, zoals de omhullenden van een reeks
        shapes: () => ({
            middles: shape('slice_middle', { weight: 2 }),
            arc: shape('slice_edge', { weight: 1 }),
            arcCarets: shape('slice_edge_caret', { weight: 1.5, lineJoin: 'round' }),
            ...endShapes(),
            turnLineA: tetherShape(),
            turnLineB: tetherShape(),
        }),
        fill: (shapes, model, tool) => {
            const series = rotates.interpolate(model);
            const arc = rotates.arcPieces(model);
            shapes.arc.setLatLngs(latlngs(tool.pieces(arc)));
            shapes.arcCarets.setLatLngs(latlngs(tool.pieces(tool.chevrons(arc))));
            fillEnds(shapes, series, tool);
            //Bij een hele omloop eindigt de draaiing in de eerste richting, en is de laatste doorsnede
            //die ene stap ervoor: als "laatste" getekend versprong die lijn op het moment dat je de 360°
            //haalt. Dan dus geen uitgelichte laatste lijn, alleen een gewone (de draaigreep blijft staan).
            const full = rotates.isFullTurn(model);
            shapes.middles.setLatLngs(latlngs(tool.pieces(lines.profilePieces(full ? series.slice(1) : series.slice(1, -1)))));
            if (full) {
                shapes.secondRim.setLatLngs([]);
                shapes.second.setLatLngs([]);
            }
        },
    },
};


// ---------------------------------------------------------------------------
// Het gereedschap
// ---------------------------------------------------------------------------

//opties: {
//    getGeometry: () => geometrie, zie geo/slicepath.js (een padtype zonder plaatsing tekent niets)
//    getMode: () => 'simple' | 'line' | 'curve' | 'rotate' | 'path' | 'azimuth' | 'lineAzimuth' | 'curveAzimuth'   (slicepath.modeOf)
//    getCount: () => aantal profielen van een reeks
//    getPivot: () => 'start' | 'middle'   bij een draaireeks: waar het draaipunt op de doorsnedes ligt
//    getAnchor: () => 'start' | 'middle'  bij een reeks langs een pad: waar het pad op de doorsnedes ligt
//    onAdding: (bool) => void      (optional) "add points" is aan- of uitgegaan (setAdding, Esc, andere modus)
//    isLinked: () => bool          gelijke profiellengtes
//    onChange: (geometry) => void
//}
export function createSliceTool({ getGeometry, getMode, getCount, getPivot, getAnchor, isLinked, onChange, onAdding }) {
    let views = null;       //per modus {shapes, shapeGroup, handles: [{spec, marker}], handleGroup, pools}
    let adding = false;     //"add points": een klik op de kaart zet een punt aan het eind van het pad

    const tool = createMapTool({
        build() {
            views = buildViews();
        },
        teardown(map) {
            setAdding(false);
            for (const view of Object.values(views)) {
                map.removeLayer(view.shapeGroup);
                map.removeLayer(view.handleGroup);
            }
        },
        refresh,
    });

    //wat de grepen van hun omgeving weten; grab en snap vult het slepen in
    const ctx = {
        get mode() { return getMode(); },
        linked: () => isLinked(),
        grab: { angle: 0, model: null },
        snap: false,
        pushOut: (inner, p, px) => tool.pushOut(inner, p, px),
        offsetFrom: (centre, towards, px) => tool.offsetFrom(centre, towards, px),
        offsetScreen: (point, dx, dy) => tool.offsetScreen(point, dx, dy),
        screenAngle: (centre, p) => tool.screenAngle(centre, p),
    };

    function model() {
        return paths.activeModel(getGeometry(), { ...paths.paramsOf(getMode()), profileCount: getCount(), rotatePivot: getPivot?.(), pathAnchor: getAnchor?.() });
    }

    const change = (next) => onChange(paths.withActiveModel(getGeometry(), getMode(), next));

    //"add points" aan of uit. Aan: elke klik op de kaart zet een punt aan het eind van het pad, tot Esc,
    //de knop, of een andere modus het uitzet. Alleen in de modus 'path'.
    function onEscape(e) {
        if (e.key === 'Escape') setAdding(false);
    }

    function setAdding(on) {
        const next = Boolean(on) && getMode() === 'path';
        if (next === adding) return;
        adding = next;
        tool.setMapClick(adding ? (ll) => {
            const current = model();
            if (current && Array.isArray(current.points)) change(tracks.appendPoint(current, { lat: ll.lat, lng: ll.lng }));
        } : null);
        if (adding) document.addEventListener('keydown', onEscape);
        else document.removeEventListener('keydown', onEscape);
        onAdding?.(adding);
    }

    //een greep die zijn punt kan weghalen (spec.remove): dubbelklik, rechtsklik (op een aanraakscherm lang
    //indrukken) of Delete/Backspace met de greep in focus
    function removable(spec, marker) {
        const remove = () => {
            const current = model();
            if (current) change(spec.remove(current));
        };
        marker.on('dblclick', remove);
        marker.on('contextmenu', (e) => { e.originalEvent?.preventDefault(); remove(); });
        marker.on('add', () => {
            const el = marker.getElement();
            if (!el || el.dataset.removable) return;
            el.dataset.removable = '1';
            el.addEventListener('keydown', (e) => {
                if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                e.preventDefault();
                remove();
            });
        });
    }

    function buildHandle(spec) {
        const marker = tool.handle({
            key: spec.key,
            className: `slice_handle ${spec.className}`,
            size: spec.size,
            title: spec.title,
            html: spec.html,
            //zonder model (niet geplaatst) is er niets te slepen; de opschoning houdt het model normaal heel
            onStart(ll) {
                const current = model();
                if (current) spec.start?.(current, ll, ctx);
            },
            onDrag(ll, snap) {
                const current = model();
                if (!current) return;
                ctx.snap = snap;
                //afronden: een punt op het raster (snap = de stap); een greep met ownSnap rondt zelf af (richting, lengte)
                const at = snap && !spec.ownSnap ? snapPoint(ll, snap) : ll;
                change(spec.drag(current, at, ctx));
                //een greep die niet vrij mag bewegen (de lengtegreep) zetten we zelf neer, na elke beweging opnieuw
                if (spec.dragPosition && tool.dragging()?.marker === marker) {
                    const p = spec.dragPosition(current, ctx);
                    marker.setLatLng([p.lat, normalizeAngle(p.lng)]);
                    turn(spec, marker, current, true);
                }
            },
            label() {
                const current = model();
                if (!current) return '';
                return spec.label ? spec.label(current, ctx) : formatPoint(spec.position(current, ctx));
            },
        });

        if (spec.remove) removable(spec, marker);
        return { spec, marker };
    }

    //De grepen die met het model meegroeien (view.dynamic, nu alleen de padpunten): per soort een rij
    //grepen die zo lang wordt als nodig is. Een greep die er eenmaal is blijft bestaan; wat er te veel
    //is gaat van de kaart af. Terug: de grepen die nu meedoen.
    function dynamicHandles(view, current) {
        return view.pools.flatMap((pool) => {
            const wanted = Math.max(0, pool.count(current));
            while (pool.handles.length < wanted) pool.handles.push(buildHandle(pool.spec(pool.handles.length)));
            pool.handles.forEach((handle, index) => {
                const on = index < wanted;
                if (on && !view.handleGroup.hasLayer(handle.marker)) view.handleGroup.addLayer(handle.marker);
                if (!on && view.handleGroup.hasLayer(handle.marker)) view.handleGroup.removeLayer(handle.marker);
            });
            return pool.handles.slice(0, wanted);
        });
    }

    //de inhoud van een greep die met de lijn meedraait (de pil van de lengtegreep), om zijn midden
    function turn(spec, marker, current, dragging) {
        const inner = spec.rotation && marker.getElement()?.firstElementChild;
        if (inner) inner.style.transform = `translate(-50%, -50%) rotate(${spec.rotation(current, ctx, dragging).toFixed(1)}deg)`;
    }

    function buildViews() {
        return Object.fromEntries(Object.entries(VIEWS).map(([mode, view]) => {
            const shapes = view.shapes();
            const shapeGroup = L.layerGroup(Object.values(shapes));
            const handles = HANDLES[mode].map(buildHandle);
            const handleGroup = L.layerGroup(handles.map((h) => h.marker));
            const pools = (view.dynamic || []).map((pool) => ({ ...pool, handles: [] }));
            return [mode, { fill: view.fill, shapes, shapeGroup, handles, handleGroup, pools }];
        }));
    }

    function refresh() {
        const mode = getMode();
        const current = model();
        const dragging = tool.dragging();
        //"add points" hoort bij het pad: in een andere modus gaat het uit
        if (adding && mode !== 'path') setAdding(false);

        for (const [key, view] of Object.entries(views)) {
            const active = key === mode && Boolean(current);
            tool.setOnMap(view.shapeGroup, active);
            tool.setOnMap(view.handleGroup, active);
            if (!active) continue;

            view.fill(view.shapes, current, tool);

            for (const { spec, marker } of [...dynamicHandles(view, current), ...view.handles]) {
                const held = marker === dragging?.marker;
                turn(spec, marker, current, held);
                //tijdens het slepen hangt de greep aan de aanwijzer en blijft hij staan waar hij is
                const p = held ? marker.getLatLng() : spec.position(current, ctx);
                //de kaart herhaalt de wereld niet, dus de greep moet binnen -180..180 staan
                if (!held) marker.setLatLng([p.lat, normalizeAngle(p.lng)]);
                //het stippellijntje van een draaigreep volgt de greep zelf
                if (spec.tether) {
                    const anchor = spec.tether.anchor(current, ctx);
                    view.shapes[spec.tether.shape].setLatLngs(latlngs(tool.pieces([[anchor, { lat: p.lat, lng: p.lng }]])));
                }
            }
        }
    }

    return { ...tool, setAdding, isAdding: () => adding };
}
