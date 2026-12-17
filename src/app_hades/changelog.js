// Wat er per versie veranderd is, nieuwste bovenaan. De eerste regel hoort bij de versie in
// package.json. Home toont alleen de nieuwste, About de hele lijst.

export const CHANGELOG = [
    {
        version: '1.0.0', date: null,
        items: [
            'First release.',
            'Layers: horizontal cross-sections in a window you draw or of the whole globe (equirectangular, Hammer or Winkel Tripel), at one depth or a series of depths.',
            'Slices: vertical cross-sections along a profile, a straight line or a curve, as one image or a series. In a series the profiles keep their angle to the path, so a series can run across a pole.',
            'Downloads as PNG, JPG, SVG, PDF, or MP4 for a series, the data as CSV, and the settings as JSON; a creation history that stays in this browser.',
            'Models: import your own D3INT model on the Models page and use it for layers and slices like the catalogue models.',
        ],
    },
];

//datum van een versie; zonder datum is de versie nog niet uitgebracht
export const releaseDate = (entry) => entry.date || 'to be announced';
