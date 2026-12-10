import fs   from 'fs'
import os   from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
    isExcludedDir, isExcludedPath, isManagedSerieFolder, walkLibrary, type LibraryLayout,
} from '../server/lib/media-paths.js'
import { isAdminPath } from '../server/lib/admin-paths.js'

// Disposition du signalement : téléchargements Fankai et Sonarr rangés dans la médiathèque
let root: string
let layout: LibraryLayout
const p = (...parts: string[]) => path.join(root, ...parts)

beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fankarr-media-'))
    const files = [
        'tv/One Punch Man Henshū/Saison 1/OPM.S01E01.mkv',
        'tv/One Punch Man Henshū/tvshow.nfo',
        'tv/.torrents/fankai/One.Punch.Man.Henshu.S01E01.MULTI.1080p.mkv',
        'tv/.torrents/sonarr/Some.Show.S01E01.mkv',
        'tv/.hack Sign/Saison 1/hack.S01E01.mkv',
        'tv/@eaDir/thumb.jpg',
        'tv/Breaking Bad/Season 01/bb.mkv',
        'tv/Breaking Bad/._bb.mkv',
    ]
    for (const f of files) {
        fs.mkdirSync(path.dirname(p(f)), { recursive: true })
        fs.writeFileSync(p(f), '')
    }
    layout = { mediaPath: p('tv'), completePath: p('tv', '.torrents', 'fankai'), serieNames: new Set(['One Punch Man Henshū', '.hack Sign']) }
})

afterAll(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('walkLibrary', () => {
    it('ignore le dossier des téléchargements, les dossiers cachés/système et les fichiers cachés', () => {
        const seen: string[] = []
        walkLibrary(layout.mediaPath, layout, full => seen.push(path.relative(layout.mediaPath, full).split(path.sep).join('/')))
        expect(seen.sort()).toEqual([
            '.hack Sign/Saison 1/hack.S01E01.mkv',
            'Breaking Bad/Season 01/bb.mkv',
            'One Punch Man Henshū/Saison 1/OPM.S01E01.mkv',
            'One Punch Man Henshū/tvshow.nfo',
        ])
    })

    it('ignore le dossier des téléchargements même s\'il n\'est pas caché', () => {
        const l = { ...layout, completePath: p('tv', 'Breaking Bad') }
        expect(isExcludedDir(p('tv', 'Breaking Bad'), l)).toBe(true)
        expect(isExcludedDir(p('tv', 'Breaking Bad', 'Season 01'), l)).toBe(true)
    })
})

describe('isExcludedPath', () => {
    it('reconnaît les fichiers des téléchargements et des dossiers cachés', () => {
        expect(isExcludedPath(p('tv/.torrents/fankai/One.Punch.Man.Henshu.S01E01.MULTI.1080p.mkv'), layout)).toBe(true)
        expect(isExcludedPath(p('tv/.fankai/x.mkv'), layout)).toBe(true)
        expect(isExcludedPath(p('tv/Serie/.cache/x.mkv'), layout)).toBe(true)
    })

    it('accepte les vrais épisodes, y compris une série dont le titre commence par un point', () => {
        expect(isExcludedPath(p('tv/One Punch Man Henshū/Saison 1/OPM.S01E01.mkv'), layout)).toBe(false)
        expect(isExcludedPath(p('tv/.hack Sign/Saison 1/hack.S01E01.mkv'), layout)).toBe(false)
    })
})

describe('isManagedSerieFolder', () => {
    it('refuse les dossiers cachés, le dossier des téléchargements et ses parents', () => {
        expect(isManagedSerieFolder(p('tv', '.torrents'), layout)).toBe(false)
        expect(isManagedSerieFolder(p('tv', '.fankai'), layout)).toBe(false)
        const nested = { ...layout, completePath: p('tv', 'downloads', 'fankai') }
        expect(isManagedSerieFolder(p('tv', 'downloads'), nested)).toBe(false)
    })

    it('refuse tout ce qui n\'est pas un enfant direct de la médiathèque', () => {
        expect(isManagedSerieFolder(p('tv'), layout)).toBe(false)
        expect(isManagedSerieFolder(root, layout)).toBe(false)
        expect(isManagedSerieFolder(p('tv', 'One Punch Man Henshū', 'Saison 1'), layout)).toBe(false)
    })

    it('accepte un dossier série, même commençant par un point s\'il vient du catalogue', () => {
        expect(isManagedSerieFolder(p('tv', 'One Punch Man Henshū'), layout)).toBe(true)
        expect(isManagedSerieFolder(p('tv', '.hack Sign'), layout)).toBe(true)
    })
})

describe('téléchargements égaux à la médiathèque ou la contenant', () => {
    // Régression 3.28.0 : toute la médiathèque était exclue, l'analyse retirait tous les imports
    const seen = (l: LibraryLayout) => {
        const out: string[] = []
        walkLibrary(l.mediaPath, l, (_full, name) => out.push(name))
        return out
    }
    const episode = () => p('tv', 'One Punch Man Henshū', 'Saison 1', 'OPM.S01E01.mkv')

    it('téléchargements = médiathèque : la médiathèque reste parcourue', () => {
        const same = { ...layout, completePath: p('tv') }
        expect(seen(same)).toContain('OPM.S01E01.mkv')
        expect(isExcludedPath(episode(), same)).toBe(false)
        expect(isManagedSerieFolder(p('tv', 'One Punch Man Henshū'), same)).toBe(true)
    })

    it('téléchargements parents de la médiathèque : la médiathèque reste parcourue', () => {
        const parent = { ...layout, completePath: root }
        expect(seen(parent)).toContain('OPM.S01E01.mkv')
        expect(isExcludedPath(episode(), parent)).toBe(false)
        expect(isExcludedDir(p('tv', 'One Punch Man Henshū'), parent)).toBe(false)
    })

    it('téléchargements dans la médiathèque : toujours exclus', () => {
        expect(isExcludedPath(p('tv', '.torrents', 'fankai', 'One.Punch.Man.Henshu.S01E01.MULTI.1080p.mkv'), layout)).toBe(true)
        expect(seen(layout)).not.toContain('One.Punch.Man.Henshu.S01E01.MULTI.1080p.mkv')
    })
})

describe('isAdminPath', () => {
    it('protège les routes admin quelle que soit la casse', () => {
        for (const route of ['/users', '/Users', '/USERS', '/users/', '/Users/abc', '/Purge-NFO', '/jellyfin/settings', '/JELLYFIN/Settings'])
            expect(isAdminPath(route), route).toBe(true)
    })

    it('laisse passer les routes utilisateur', () => {
        for (const route of ['/requests', '/series', '/torrents/status', '/version', '/usersx'])
            expect(isAdminPath(route), route).toBe(false)
    })
})
