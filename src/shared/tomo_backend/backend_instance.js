// Eén rekenworker voor de hele app, zoals converter_instance.js voor de conversie: Layers en Slices
// delen hem, zodat er nooit twee stellen wasm-instanties (d3int en P, samen ruim 1,5 GiB gedeclareerd)
// naast elkaar staan; op iOS geeft dat een RangeError: Out of memory. De worker kent
// één verzoek tegelijk, dus het werkblad met een lopende creatie claimt hem; het andere werkblad ziet
// dat (blockedBy in creation_flow.js) en zet zijn create-knop uit.

let backend = null;
let claimedBy = null;   //'layer' | 'slice' | EXPORT_CLAIM | null

//de data-export (workbench/data_export_flow.js) claimt hem ook; de werkbladen tonen dat bij hun create-knop
export const EXPORT_CLAIM = 'data export';


//create: maakt de backend als hij er nog niet is (creation_flow.js geeft de echte of een nep voor tests)
export function sharedBackend(create) {
    backend ??= create();
    return backend;
}

//→ functie die de claim weer vrijgeeft
export function claimBackend(kind) {
    if (claimedBy && claimedBy !== kind) throw new Error(`the compute engine is in use by the ${claimedBy} workbench`);
    claimedBy = kind;
    return () => { if (claimedBy === kind) claimedBy = null; };
}

export function backendClaimedBy() {
    return claimedBy;
}

//tests: elke test begint zonder worker en zonder claim
export function resetSharedBackend() {
    backend = null;
    claimedBy = null;
}
