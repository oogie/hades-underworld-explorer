// Eén conversieworker voor de hele app: previews bij het maken en downloads uit viewer en history
// delen dezelfde wachtrij, zodat er nooit twee canvassen tegelijk in het geheugen staan.

import { createConverter } from '../postscript/converter.js';

let converter = null;

export function sharedConverter() {
    converter ??= createConverter();
    return converter;
}
