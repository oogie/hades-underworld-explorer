// Een geïmporteerd model als item in de vorm van een manifest-entry, zodat modelsFor, productsFor,
// depthRange, de job-builders en de Models-pagina er niets bijzonders aan hoeven te doen. De worker
// krijgt het model niet via dit item maar via config.sessionModel (session_transport.js).

import { runtimeShape } from '../data/imported_models.js';
import { createSessionRuntimeMetadata, deriveLayerFootprint } from './imported_model_metadata.js';

const WAVES = { P: 'P', S: 'S', votemap: 'votes' };

//→ het item, of null als het record (nog) niet bruikbaar is (votemap zonder bevestigd bereik, kapot record)
export function importedCatalogEntry(record) {
    if (!record || !WAVES[record.classification]) return null;
    if (record.classification === 'votemap' && !record.voteRangeConfirmed) return null;

    const model = runtimeShape(record);
    let runtime;
    try {
        runtime = { slice: createSessionRuntimeMetadata(model, 'slice'), layer: createSessionRuntimeMetadata(model, 'layer') };
    }
    catch {
        return null;
    }

    const slice = model.descriptors.slice;
    const layer = model.descriptors.layer;
    //één bereik voor beide methoden: bij een apart layerbestand de doorsnede, dan klopt hij voor allebei
    const depthRangeKm = {
        min: Math.max(slice.depthRangeKm.min, layer.depthRangeKm.min),
        max: Math.min(slice.depthRangeKm.max, layer.depthRangeKm.max),
    };
    const inputs = (mode) => ({
        model: { virtualPath: runtime[mode].modelVirtualPath },
        metadata: { virtualPath: runtime[mode].metadataVirtualPath },
    });

    return {
        id: record.id,
        label: record.label || 'imported model',
        imported: true,
        classification: record.classification,
        tomoType: WAVES[record.classification],
        scientific: {
            wave: WAVES[record.classification],
            scientificStatus: 'imported',
            citation: 'imported by you',
            year: null,
            referenceUrls: [],
            voteRendering: runtime.slice.voteRendering,
        },
        capabilities: {
            slice: { products: [...runtime.slice.capabilities.products], waves: [...runtime.slice.capabilities.waves] },
            layer: { products: [...runtime.layer.capabilities.products], waves: [...runtime.layer.capabilities.waves] },
        },
        runtimeInputs: { slice: inputs('slice'), layer: inputs('layer') },
        depthRangeKm,
        layerBounds: runtime.layer.layerBounds ? { ...runtime.layer.layerBounds } : null,
        grid: { nx: slice.nx, ny: slice.ny, nz: slice.nz, dx: slice.dx, dy: slice.dy, global: deriveLayerFootprint(slice).kind === 'global' },
        sizeBytes: (record.files?.slice?.bytes || 0) + (record.separateLayer ? record.files?.layer?.bytes || 0 : 0),
        importedAt: record.importedAt,
        persistent: Boolean(record.persistent),
    };
}
