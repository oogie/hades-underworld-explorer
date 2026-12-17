// Voettekst onder elke pagina: verwijzingen, contact, wie het steunt, en onderin versie en
// licenties. Apart gemonteerd in index.js, buiten de routering.

import { m, config } from '../../../shared/stdimports.js';

import './_footer.css';

import LOGO_uu from '../../assets/LOGO_uu.svg';

// scheidingsteken in de onderste regel: twee spaties aan weerszijden van de punt (JSX voegt bij
// losse tekstregels zelf nog een spatie toe, de ene keer wel en de andere niet; zo is het vast)
const SEP = ' \u00a0\u00b7\u00a0 ';


export const page = {

    view: function view() {
        const base = config.basePath;

        return (
            <div class='page footer'>
                <div class='content content_width_standard'>
                    <div>
                        <h4>More information</h4>
                        <ul>
                            <li><m.route.Link href={base + '/'}>Home</m.route.Link></li>
                            <li><m.route.Link href={base + '/about'}>About</m.route.Link></li>
                            <li><m.route.Link href={base + '/models'}>Models</m.route.Link></li>
                        </ul>
                    </div>

                    <div>
                        <h4>Contact</h4>
                        <small>
                            {config.site.contact.map((line) => [line, <br />])}
                        </small>
                    </div>

                    <div>
                        <h4>Supported by</h4>
                        <a class='logo' href='https://www.uu.nl/' target='_blank' rel='noopener'>
                            <img src={LOGO_uu} alt='Utrecht University' />
                        </a>
                    </div>
                </div>

                <div class='siteinfo'>
                    <small>
                        &copy; {new Date().getFullYear()} Utrecht University
                        {SEP}
                        version {config.version}
                        {SEP}
                        <a href={config.licensesUrl}>third-party licences</a>
                    </small>
                </div>
            </div>
        )
    },

}
