// Geeft de data in een plot achteraf een andere kleurenschaal, door de PostScript van P aan te passen.
//
// P tekent de data in 17 banden. In de PostScript heten die c49 (hoogste waarde, blauw) t/m c65
// (laagste, rood), elk gedefinieerd als `/c65 {  .812  .000  .000 setrgbcolor } def`. De legenda
// gebruikt dezelfde definities. Deze module geeft die 17 definities de kleuren van een palet van
// Crameri (vik of roma: Scientific colour maps, Copyright (c) 2020 Fabio Crameri, MIT; zie LICENSES.md).
//
// P schrijft het kleurblok per plot meerdere keren, en de kaart en de vote maps zetten andere kleuren
// op dezelfde namen. Een definitie wordt daarom alleen vervangen als hij precies de standaardkleur
// heeft. De vervanging is even lang als het origineel, dus de bytes worden ter plekke overschreven.

export const PALETTES = [
    { value: 'classic', label: 'classic (red-blue)' },
    { value: 'vik', label: 'Crameri:vik' },
    { value: 'roma', label: 'Crameri:roma' },
];

//c49 (hoogste waarde, blauw) t/m c65 (laagste, rood): de pennen 48-64 van P.coldef33d zoals P ze schrijft
const CLASSIC = [
    [0, 0, 173], [22, 34, 175], [44, 68, 176], [66, 102, 178], [87, 135, 179], [109, 169, 181], [131, 203, 182], [153, 237, 184],
    [209, 235, 192],
    [245, 248, 161], [240, 213, 138], [234, 177, 115], [229, 142, 92], [223, 106, 69], [218, 71, 46], [212, 35, 23], [207, 0, 0],
];
const FIRST_NAME = 49;

//256 kleuren als rrggbb, van c49 (hoog) naar c65 (laag): vik loopt van blauw naar rood zoals classic; roma
//loopt van rood naar blauw en wordt omgekeerd, zodat de laagste waarde rood blijft (langzaam = warm)
const CRAMERI = {
    vik: { reversed: false, hex: '001261011462011563011764011865011a66021c67021d68021f6902206a02226b02236c02256d02276e02286f022a70022b71022d72022e7302307402317502337602347702367802377902397a023a7b033c7c033e7d033f7e03417f034280034481034582034783034984034a85044c86044d87044f8805518905528a06548b06568c07578d08598f095b900b5d910c5e920e6093106294116496136697156798176999196b9a1c6d9c1e6f9d20719e2373a02575a12877a22b79a42d7ba5307da6337fa83681a93983ab3c85ac3f87ad4289af458bb0488db24b90b34e92b45194b65496b75798b95a9aba5d9cbb619ebd64a0be67a2c06aa4c16da6c271a8c474aac577acc67aaec87db0c980b2ca84b4cc87b6cd8ab8ce8dbad090bcd194bed297c0d49ac2d59dc4d6a0c5d8a3c7d9a7c9daaacbdcadcdddb0cfdeb3d1dfb6d3e1bad5e2bdd6e3c0d8e4c3dae5c6dbe6c9dde7ccdfe8cfe0e8d2e1e9d5e3e9d8e4e9dbe5e9dee6e9e0e6e9e2e7e8e5e7e8e7e7e7e8e7e5eae6e4ebe6e2ece5e0ede4deeee3dceee1daeee0d8eeded5eeddd3eedbd0eed9cdedd7cbedd5c8ecd3c5ecd1c3ebd0c0eacebde9ccbae9cab8e8c8b5e7c6b2e6c4b0e5c1ade4bfaae4bea8e3bca5e2baa2e1b8a0e0b69ddfb49adfb298deb095ddae93dcac90dbaa8ddba88bdaa688d9a486d8a283d7a081d69f7ed69d7cd59b79d49977d39774d39572d29470d1926dd0906bcf8e68cf8c66ce8b64cd8961cc875fcc855dcb835aca8258c98056c97e53c87c51c77b4fc6794cc6774ac57548c47445c37243c27041c26e3fc16d3cc06b3abf6938be6736be6533bd6431bc622fbb602dba5e2ab85c28b75a26b65824b55521b3531fb2511db04f1baf4c18ad4a16ab4814a94512a74310a5400fa33e0da13c0b9f390a9c37099a3508983307963107942f06912d068f2b068d29068b2706892606872406852206832106811f067f1e067e1d067c1b067a1a067818067617067415067314067113076f11076d10076c0e076a0d07680c07670a076509076307076206076004085e03085d02085b0108590008' },
    roma: { reversed: true, hex: '7e17007f1a01801d02812003822204832504842705852a06862c06872e078830088a32088b34098c360a8d380b8e3a0b8f3c0c903e0d90400e91420f92440f934610944711954912964b12974d13984e149950149952159a53169b55179c57179d58189e5a199e5c199f5d1aa05f1ba1611ca2621ca2641da3651ea4671ea5681fa66a20a66c20a76d21a86f22a97023a97223aa7324ab7525ac7726ad7826ad7a27ae7c28af7d29b07f2ab0802bb1822cb2842db3862eb4872fb58930b58b31b68c32b78e33b89034b99235ba9437ba9538bb9739bc993bbd9b3cbe9d3ebf9f40c0a141c1a343c1a545c2a647c3a848c4aa4ac5ac4cc6ae4fc7b051c7b253c8b455c9b658cab85acbba5dcbbc5fccbe62cdc064cec267cec46acfc66dcfc86fd0ca72d0cc75d1cd78d1cf7bd2d17ed2d381d2d484d2d687d2d78ad2d98dd2da90d2dc93d2dd96d2de98d1df9bd1e19ed1e2a1d0e3a3d0e4a6cfe5a8cee5abcde6adcce7b0cce7b2cbe8b4c9e9b6c8e9b8c7e9bac6eabcc4eabec3eac0c1eac2c0eac3beeac5bdeac6bbeac8b9eac9b7eacab5eaccb3e9cdb1e9ceafe8cfade8d0abe7d1a9e7d2a6e6d2a4e5d3a2e5d49fe4d49de3d59be2d598e1d695e0d693dfd690ded78eddd78bdcd789dad786d9d783d8d781d7d77ed5d77bd4d779d2d776d1d774cfd671ced66eccd66ccbd669c9d567c7d564c6d562c4d460c2d45dc1d35bbfd359bdd257bcd255bad153b8d151b7d04fb5d04db3cf4bb2ce49b0ce47aecd46accc44abcc43a9cb41a7cb40a6ca3ea4c93da2c93ca1c83a9fc7399dc7389cc6379ac53698c53597c43495c33394c33292c23190c1308fc1308dc02f8cbf2e8abf2d88be2d87bd2c85bd2b84bc2b82bb2a81bb297fba297eb9287cb9287ab82779b72677b72676b62574b52573b52471b4246fb3236eb3236cb2226ab12269b02167b02166af2064ae2062ae1f60ad1e5fac1e5dab1d5bab1d5aaa1c58a91b56a81b54a81a53a71951a6194fa5184da4174ca4164aa31548a21446a11344a01242a011409f0f3f9e0e3d9d0c3b9c0b399c09379b07359a053399033198' },
};

function bandColours(name) {
    const p = CRAMERI[name];
    if (!p) return null;
    const n = CLASSIC.length;
    return CLASSIC.map((_, i) => {
        let k = Math.round(i * 255 / (n - 1));
        if (p.reversed) k = 255 - k;
        return [0, 2, 4].map((j) => parseInt(p.hex.substr(k * 6 + j, 2), 16));
    });
}

//de definitie zoals P hem schrijft (wrtdef in coldef.f: '/c',i2,' {',3f6.3,' setrgbcolor } def'; libf2c
//schrijft f6.3 zonder voorloopnul: '  .678', ' 1.000')
export function penDefinition(name, [r, g, b]) {
    const f = (v) => (v / 255).toFixed(3).replace(/^0\./, '.').padStart(6);
    return `/c${name} {${f(r)}${f(g)}${f(b)} setrgbcolor } def`;
}

const encoder = new TextEncoder();

//bytes: Uint8Array met PostScript; geeft dezelfde array terug, ter plekke aangepast (classic: ongemoeid)
export function applyPalette(bytes, name) {
    const colours = bandColours(name);
    if (!colours) return bytes;
    const patches = CLASSIC.map((rgb, i) => ({
        from: encoder.encode(penDefinition(FIRST_NAME + i, rgb)),
        to: encoder.encode(penDefinition(FIRST_NAME + i, colours[i])),
    }));

    const SLASH = 0x2f, C = 0x63;
    for (let i = 0; i + 1 < bytes.length; i++) {
        if (bytes[i] !== SLASH || bytes[i + 1] !== C) continue;
        for (const { from, to } of patches) {
            if (matches(bytes, i, from)) { bytes.set(to, i); break; }
        }
    }
    return bytes;
}

function matches(bytes, at, pattern) {
    if (at + pattern.length > bytes.length) return false;
    for (let j = 0; j < pattern.length; j++) if (bytes[at + j] !== pattern[j]) return false;
    return true;
}
