// De eigen iconen als inline SVG, zodat ze de tekstkleur en -grootte volgen: Layers en Slices, de
// slicing modes en de beeldelementen van slices en layers. Gebruik: <LayerIcon /> naast een titel,
// menu-item of knoptekst; ICONS[name] voor code die alleen een naam kent (keuze-opties).

import { m } from '../stdimports.js';

import './icons.css';


const SVG_ATTRS = {
    viewBox: '0 0 512 512', fill: 'none', stroke: 'currentColor',
    'stroke-width': '28', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
};

export const LayerIcon = {
    view: () => (
        <svg class='icon icon_layer' {...SVG_ATTRS}>
            <path d='M14 200H498' />
            <path d='M78 200A192 192 0 1 0 434 200' />
            <ellipse cx='256' cy='200' rx='178' ry='72' fill='currentColor' stroke='none' />
        </svg>
    ),
};

export const SliceIcon = {
    view: () => (
        <svg class='icon icon_slice' {...SVG_ATTRS}>
            <circle cx='256' cy='296' r='176' />
            <path d='M144 160L114 100M368 160L398 100' />
            <path d='M144 160A176 176 0 0 1 368 160L292 310H220Z' fill='currentColor' stroke='none' />
        </svg>
    ),
};

//slicing modes: een streep is een profiel. Dikkere lijn dan de werkbladiconen, want ze staan op kleine knopjes
const PATH_ATTRS = { ...SVG_ATTRS, 'stroke-width': '40' };

//één profiel, met zijn twee eindpunten; dezelfde hoek als de profielranden van line en curve
export const ProfileIcon = {
    view: () => (
        <svg class='icon icon_profile' {...PATH_ATTRS}>
            <path d='M188 456L324 56' />
            <circle cx='188' cy='456' r='48' fill='currentColor' stroke='none' />
            <circle cx='324' cy='56' r='48' fill='currentColor' stroke='none' />
        </svg>
    ),
};

//line en curve als het vlak op de kaart: de twee eindprofielen dik, het vlak ertussen licht gevuld, grips op de hoeken
const faceAttrs = { fill: 'currentColor', 'fill-opacity': '0.25', 'stroke-width': '24' };
//per render nieuwe vnodes: Mithril mag een vnode niet op twee plekken hergebruiken
const grips = () => [[72, 392], [176, 88], [440, 120], [336, 424]].map(([cx, cy]) => <circle cx={cx} cy={cy} r='48' fill='currentColor' stroke='none' />);

export const ProfilesIcon = {
    view: () => (
        <svg class='icon icon_profiles' {...PATH_ATTRS}>
            <path d='M72 392L176 88L440 120L336 424Z' {...faceAttrs} />
            <path d='M72 392L176 88M440 120L336 424' />
            {grips()}
        </svg>
    ),
};

//als line, met S-bochten als verbindingsranden
export const CurveIcon = {
    view: () => (
        <svg class='icon icon_curve' {...PATH_ATTRS}>
            <path d='M72 392L176 88C230 260 390 -40 440 120L336 424C282 252 122 552 72 392Z' {...faceAttrs} />
            <path d='M72 392L176 88M440 120L336 424' />
            {grips()}
        </svg>
    ),
};

//rotate: de waaier die de profielen om het draaipunt beschrijven, eerste en laatste richting dik
export const RotateIcon = {
    view: () => (
        <svg class='icon icon_rotate' {...PATH_ATTRS}>
            <path d='M96 416L438 305A360 360 0 0 0 207 74Z' {...faceAttrs} />
            <path d='M96 416L438 305M96 416L207 74' />
            <circle cx='96' cy='416' r='48' fill='currentColor' stroke='none' />
        </svg>
    ),
};

//path: een pad met knikken, met de doorsnedes er dwars op
export const PathIcon = {
    view: () => (
        <svg class='icon icon_path' {...PATH_ATTRS}>
            <path d='M60 380L230 300L450 130' stroke-width='20' stroke-opacity='0.5' />
            <path d='M21 299L99 461M183 223L277 377M285 144L395 286M395 59L505 201' />
        </svg>
    ),
};

//de elementen in een slice-plaatje: kaart boven, doorsnede (gebogen band) in het midden, legenda eronder
const IMAGE_ATTRS = { ...SVG_ATTRS, 'stroke-width': '28' };
const imageMap = () => <rect x='44' y='24' width='424' height='104' rx='12' />;
const imageSlice = () => <path d='M44 237A370 370 0 0 1 468 237L371 376A200 200 0 0 0 141 376Z' fill='currentColor' fill-opacity='0.25' />;
const imageLegend = () => <rect x='146' y='440' width='220' height='52' rx='8' fill='currentColor' fill-opacity='0.25' />;

export const ImageMapLegendIcon = { view: () => <svg class='icon icon_image' {...IMAGE_ATTRS}>{imageMap()}{imageSlice()}{imageLegend()}</svg> };
export const ImageMapIcon = { view: () => <svg class='icon icon_image' {...IMAGE_ATTRS}>{imageMap()}{imageSlice()}</svg> };
export const ImageLegendIcon = { view: () => <svg class='icon icon_image' {...IMAGE_ATTRS}>{imageSlice()}{imageLegend()}</svg> };
export const ImageNoneIcon = { view: () => <svg class='icon icon_image' {...IMAGE_ATTRS}>{imageSlice()}</svg> };

//de legenda van een layer-plaatje: de kaart als groot vlak, de legenda als band eronder (zelfde band als bij slices)
const layerMap = () => <rect x='44' y='24' width='424' height='360' rx='12' fill='currentColor' fill-opacity='0.25' />;

export const LayerLegendIcon = { view: () => <svg class='icon icon_image' {...IMAGE_ATTRS}>{layerMap()}{imageLegend()}</svg> };
export const LayerNoLegendIcon = { view: () => <svg class='icon icon_image' {...IMAGE_ATTRS}>{layerMap()}</svg> };

//per werkbladsoort, voor code die alleen de kind kent
export const KIND_ICONS = { layer: LayerIcon, slice: SliceIcon };

//op naam, voor keuze-opties (params/) die geen componenten kennen
export const ICONS = {
    layer: LayerIcon, slice: SliceIcon, profile: ProfileIcon, profiles: ProfilesIcon, curve: CurveIcon, rotate: RotateIcon, path: PathIcon,
    imageMapLegend: ImageMapLegendIcon, imageMap: ImageMapIcon, imageLegend: ImageLegendIcon, imageNone: ImageNoneIcon,
    layerLegend: LayerLegendIcon, layerNoLegend: LayerNoLegendIcon,
};
