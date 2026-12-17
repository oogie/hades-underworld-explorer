// Symbolen langs een lijn in pixels: vaste tussenafstand (meer symbolen bij inzoomen), tandjes
// naar de juiste kant, en de parallel verschoven lijn voor ruggen.

import { alongLine, offsetLine, teethPath, linePath } from '../src/shared/geo/line_symbols.js';

let fails = 0;
const check = (msg, cond) => {
    console.log((cond ? '  ok   ' : ' FAIL  ') + msg);
    if (!cond) fails++;
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

const east = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
const pos = alongLine(east, 14);
check('om de 14 px, eerste op 7: 7 symbolen op 100 px', pos.length === 7 && near(pos[0].x, 7) && near(pos[6].x, 91));
check('richting is de eenheidsvector van het stuk', near(pos[0].ux, 1) && near(pos[0].uy, 0));
check('twee keer zo lang (ingezoomd) geeft twee keer zoveel', alongLine([{ x: 0, y: 0 }, { x: 200, y: 0 }], 14).length === 14);

// afstand loopt door over een knik: 60 px + 60 px = 120 px, dus 9 symbolen (7, 21, ... 119); de tweede helft gaat omlaag
const bent = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }];
const bp = alongLine(bent, 14);
check('afstand loopt door over een knik', bp.length === 9 && near(bp[4].x, 60) && near(bp[4].y, 3) && near(bp[4].uy, 1));

// tandjes: y omlaag, dus rechts van oostwaarts is +y
const right = teethPath(east, { spacing: 50, base: 6, height: 5, side: 'right' });
const left = teethPath(east, { spacing: 50, base: 6, height: 5, side: 'left' });
check('tandjes rechts van oost wijzen naar +y', right.startsWith('M22 0L28 0L25 5Z'));
check('tandjes links van oost wijzen naar -y', left.startsWith('M22 0L28 0L25 -5Z'));

// verschoven lijn: rechts van oost is +y; op een haakse knik (oost, dan zuid) buigt de verstek mee
const off = offsetLine(bent, 2);
check('verschuiving naar rechts van oost is +y', near(off[0].x, 0) && near(off[0].y, 2));
check('op de knik een verstek naar buiten: (58, 2)', near(off[1].x, 58) && near(off[1].y, 2));
check('na de knik loopt de lijn rechts van zuid: x = 58', near(off[2].x, 58) && near(off[2].y, 60));
check('dubbele punten storen niet', offsetLine([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }], 1).length === 2);
check('lijnpad', linePath(east) === 'M0 0L100 0' && linePath([east[0]]) === '');

console.log(fails === 0 ? '\nALLE TESTS OK' : `\n${fails} TEST(S) GEFAALD`);
process.exit(fails === 0 ? 0 : 1);
