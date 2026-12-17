// DisplayList -> Sink. Dit is wat elke backend aandrijft in de multi-pass modus.

import { OP, OP_SLOTS } from './opcodes.js';

/**
 * @param {import('./display_list.js').DisplayList} dl
 * @param {object} sink
 */
export function replay(dl, sink) {
  sink.onBegin(dl.info || { format: 'postscript' });
  const D = dl.data;
  let p = 0;
  for (let i = 0; i < dl.nOps; i++) {
    const op = dl.ops[i];
    switch (op) {
      case OP.SET_RGB: sink.onColour(D[p]); break;
      case OP.SET_LINEWIDTH: sink.onLineWidth(D[p]); break;
      case OP.SET_FONT: sink.onFont(dl.strings[D[p]], D[p + 1], D[p + 2]); break;
      case OP.FILL_TRI: sink.onFillTriangle(D[p], D[p + 1], D[p + 2], D[p + 3], D[p + 4], D[p + 5]); break;
      case OP.FILL_QUAD: sink.onFillQuad(D[p], D[p + 1], D[p + 2], D[p + 3], D[p + 4], D[p + 5], D[p + 6], D[p + 7]); break;
      case OP.FILL_DISC: sink.onFillDisc(D[p], D[p + 1], D[p + 2]); break;
      case OP.FILL_RECT: sink.onFillRect(D[p], D[p + 1], D[p + 2], D[p + 3]); break;
      case OP.FILL_PATH:
      case OP.STROKE_PATH: {
        const xyStart = D[p], nPts = D[p + 1], brkStart = D[p + 2], nSub = D[p + 3];
        const xy = dl.pathXY.subarray(xyStart * 2, (xyStart + nPts) * 2);
        // Subpad-indices zijn opgeslagen ten opzichte van hun eigen pad, dus
        // de view begint per definitie bij 0, geen herberekening nodig.
        const brk = dl.pathBrk.subarray(brkStart, brkStart + nSub);
        const closed = dl.pathClosed.subarray(brkStart, brkStart + nSub);
        if (op === OP.FILL_PATH) sink.onFillPath(xy, brk, nPts, nSub, closed);
        else sink.onStrokePath(xy, brk, nPts, nSub, closed);
        break;
      }
      case OP.TEXT:
        sink.onText(D[p], D[p + 1], D[p + 2], D[p + 3], dl.strings[D[p + 4]], D[p + 5]);
        break;
      default:
        throw new Error(`unknown opcode ${op}`);
    }
    p += OP_SLOTS[op];
  }
  sink.onEnd();
}
