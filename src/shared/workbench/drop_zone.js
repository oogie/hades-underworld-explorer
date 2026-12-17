// Sleep een bestand ergens op de pagina: een sluier over alles zegt wat er gebeurt, loslaten geeft het
// bestand aan onFile. Luistert op document, zodat het hele venster telt, met een teller van dragenter en
// dragleave (de browser vuurt ze voor elk element dat je passeert). Alleen bestanden: gesleepte tekst of
// een link doet niets. De sluier laat de muis door (pointer-events), anders telt hij zichzelf mee.

import { m } from '../stdimports.js';

import './drop_zone.css';


export const comp = {

    //vnode.attrs: {
    //    onFile: function(file, count)   het eerste bestand en hoeveel er losgelaten zijn
    //    text: string                    wat er in de sluier staat
    //}
    oncreate(vnode) {
        const s = vnode.state;
        s.depth = 0;
        s.over = false;
        const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
        const show = (over) => { if (s.over !== over) { s.over = over; m.redraw(); } };

        s.onEnter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); s.depth += 1; show(true); };
        s.onOver = (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
        s.onLeave = (e) => { if (!hasFiles(e)) return; s.depth = Math.max(0, s.depth - 1); if (s.depth === 0) show(false); };
        s.onDrop = (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();   //anders opent de browser het bestand
            s.depth = 0;
            show(false);
            const files = e.dataTransfer.files;
            if (files.length) vnode.attrs.onFile(files[0], files.length);
        };
        //de sleep is buiten het venster losgelaten of afgebroken: de sluier weg
        s.onEnd = () => { s.depth = 0; show(false); };

        document.addEventListener('dragenter', s.onEnter);
        document.addEventListener('dragover', s.onOver);
        document.addEventListener('dragleave', s.onLeave);
        document.addEventListener('drop', s.onDrop);
        document.addEventListener('dragend', s.onEnd);
        window.addEventListener('blur', s.onEnd);
    },

    onremove(vnode) {
        const s = vnode.state;
        document.removeEventListener('dragenter', s.onEnter);
        document.removeEventListener('dragover', s.onOver);
        document.removeEventListener('dragleave', s.onLeave);
        document.removeEventListener('drop', s.onDrop);
        document.removeEventListener('dragend', s.onEnd);
        window.removeEventListener('blur', s.onEnd);
    },

    view(vnode) {
        return (
            <div class={`comp drop_zone ${vnode.state.over ? 'over' : ''}`} aria-hidden='true'>
                <div class='target'>
                    <span class='icon'><i class='fa-light fa-file-arrow-down'></i></span>
                    <p>{vnode.attrs.text}</p>
                </div>
            </div>
        )
    },

}
