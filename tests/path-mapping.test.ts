import { describe, expect, it } from 'vitest'
import { remapSavePath } from '../server/lib/path-mapping.js'

describe('remapSavePath', () => {
    // Signalement : Deluge sur une seedbox Linux, FanKarr sous Windows avec le dossier monté en U:\
    const REMOTE = '/home/xxx/downloads/deluge/downloaded'

    it('client Linux, FanKarr Windows (U:\\) : séparateurs Windows et racine du lecteur conservée', () => {
        expect(remapSavePath(`${REMOTE}/fankai`, REMOTE, 'U:\\')).toBe('U:\\fankai')
        expect(remapSavePath(`${REMOTE}/fankai/Show S01`, `${REMOTE}/`, 'U:\\')).toBe('U:\\fankai\\Show S01')
        expect(remapSavePath(REMOTE, REMOTE, 'U:\\')).toBe('U:\\')
        expect(remapSavePath(`${REMOTE}/`, REMOTE, 'U:')).toBe('U:\\')
    })

    it('partage réseau Windows', () => {
        expect(remapSavePath('/downloads/fankai', '/downloads', '\\\\nas\\downloads')).toBe('\\\\nas\\downloads\\fankai')
    })

    it('Linux vers Linux, comme avant', () => {
        expect(remapSavePath('/downloads/fankai', '/downloads', '/mnt/nas/downloads')).toBe('/mnt/nas/downloads/fankai')
        expect(remapSavePath('/downloads', '/downloads/', '/mnt/nas/downloads/')).toBe('/mnt/nas/downloads')
        expect(remapSavePath('/data/x', '/', '/mnt/data')).toBe('/mnt/data/data/x')
    })

    it('préfixe limité à un dossier entier', () => {
        expect(remapSavePath('/downloads2/fankai', '/downloads', '/mnt/nas')).toBe('/downloads2/fankai')
        expect(remapSavePath('/home/xxx/downloads/deluge/downloading/x', REMOTE, 'U:\\')).toBe('/home/xxx/downloads/deluge/downloading/x')
    })

    it('correspondance incomplète : chemin inchangé', () => {
        expect(remapSavePath('/downloads/x', '', '/mnt')).toBe('/downloads/x')
        expect(remapSavePath('/downloads/x', '/downloads', '  ')).toBe('/downloads/x')
    })
})
