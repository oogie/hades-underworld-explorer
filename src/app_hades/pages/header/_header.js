// Balk bovenaan: logo met ondertitel en de navigatie; de actieve tab krijgt het rode blok uit
// het design. Zolang een werkblad een creatie maakt, is zijn icoon een langzaam draaiende spinner.
// Op smalle schermen een hamburger; het menu valt dan als PositionalDialog onder de knop (sluit met
// Escape, met een klik ernaast of met een keuze).

import { m, config } from '../../../shared/stdimports.js';

import { LayerIcon, SliceIcon } from '../../../shared/components/icons.js';
import { comp as PositionalDialog } from '../../../shared/components/positional_dialog.js';
import { getWorkbenchState } from '../../../shared/workbench/workbench_state.js';

import './_header.css';


const NAV = [
    { path: '/', label: 'Home' },
    { path: '/layers', label: 'Layers', icon: LayerIcon, kind: 'layer' },
    { path: '/slices', label: 'Slices', icon: SliceIcon, kind: 'slice' },
    { path: '/about', label: 'About' },
    { path: '/models', label: 'Models' },
];

function isActive(path) {
    //bij een harde herlaad tekent de balk vóór de route is opgelost; dan geldt het pad uit de adresbalk
    const route = m.route.get() ?? window.location.pathname;
    const current = route.replace(config.basePath, '').replace(/\/+$/, '') || '/';
    return current === path;
}

//de links; op breed scherm als tabs in de balk, op smal in het paneel
function links(close) {
    const base = config.basePath;
    return NAV.map((item) => {
        const busy = Boolean(item.kind && getWorkbenchState(item.kind)?.ui.busy);
        return (
            <m.route.Link href={base + item.path} class={isActive(item.path) ? 'active' : ''} onclick={close}>
                {/* de spinner in een span: fontawesome vervangt de <i>, en Mithril mag die niet als buurelement gebruiken */}
                <If condition={item.icon && !busy}><item.icon /></If>
                <If condition={busy}><span class='busy' title='Being made…'><i class='fa-solid fa-spinner'></i></span></If>
                {item.label}
            </m.route.Link>
        );
    });
}


export const page = {

    view: function view(vnode) {
        const base = config.basePath;
        const open = !!vnode.state.menuIsOpen;
        const close = () => { vnode.state.menuIsOpen = false; };
        const toggle = () => {
            vnode.state.menuIsOpen = !open;
            if (!open) requestAnimationFrame(() => vnode.dom.querySelector('.positionaldialog nav a')?.focus());
        };

        return (
            <div class='page header'>
                <div class='menu content_width_standard'>
                    <m.route.Link href={base + '/'} class='unobtrusive logo' onclick={close}>
                        <span class='name'>{config.site.title}</span>
                        <span class='subtitle'>-{config.site.subtitle}</span>
                    </m.route.Link>

                    <nav id='mainmenu'>{links(close)}</nav>

                    <button class='btn_icon hamburger' aria-label='Menu' aria-controls='mobilemenu'
                        aria-expanded={open ? 'true' : 'false'} onclick={toggle}>
                        <i class={`fa-solid ${open ? 'fa-xmark' : 'fa-bars'}`}></i>
                    </button>
                    <PositionalDialog fillcontainer={true} isOpen={open}
                        onClose={() => { close(); vnode.dom.querySelector('.hamburger')?.focus(); }}>
                        <nav id='mobilemenu'>{links(close)}</nav>
                    </PositionalDialog>
                </div>
            </div>
        )
    },

}
