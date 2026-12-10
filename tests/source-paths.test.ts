import fs   from 'fs'
import os   from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findByName, findSourceFile, sourceCandidates, stripMediaExt } from '../server/lib/source-paths.js'

// Disposition réelle signalée avec Decypharr : le catalogue range l'épisode dans « Arc 6 - Le Quatorzième/ »,
// Decypharr met tous les fichiers à plat dans un dossier au nom du torrent.
const TORRENT = '[Johker] D.Gray-man Kaï (Fan-Kaï)'
const EP20    = '[Johker] D.Gray-man Kaï 20 - Allen Walker, le Marcheur (Épilogue) - 1080p.VOSTFR.x264.mkv'
const EP02    = "[Johker] D.Gray-man Kaï 02 - Le Garçon qui criait à l'Akuma - 1080p.MULTI.x264.mkv"

let root: string
let canSymlink = true
const p = (...parts: string[]) => path.join(root, ...parts)

beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fankarr-sources-'))
    fs.mkdirSync(p('realdebrid', '__all__', TORRENT), { recursive: true })
    fs.mkdirSync(p('downloads', 'fankai', TORRENT), { recursive: true })
    for (const ep of [EP20, EP02]) {
        const real = p('realdebrid', '__all__', TORRENT, ep)
        fs.writeFileSync(real, 'video')
        try { fs.symlinkSync(real, p('downloads', 'fankai', TORRENT, ep)) }
        catch { canSymlink = false; fs.writeFileSync(p('downloads', 'fankai', TORRENT, ep), 'video') }
    }
    // qBittorrent : arborescence du torrent conservée
    fs.mkdirSync(p('qbit', TORRENT, 'Arc 6 - Le Quatorzième'), { recursive: true })
    fs.writeFileSync(p('qbit', TORRENT, 'Arc 6 - Le Quatorzième', EP20), 'video')
    // Decypharr, torrent mono-fichier : dossier au nom du fichier sans extension
    fs.mkdirSync(p('single', stripMediaExt(EP02)), { recursive: true })
    fs.writeFileSync(p('single', stripMediaExt(EP02), EP02), 'video')
})

afterAll(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('stripMediaExt', () => {
    it('ne retire que les extensions de média', () => {
        expect(stripMediaExt(TORRENT)).toBe(TORRENT)
        expect(stripMediaExt('One.Punch.Man.S01')).toBe('One.Punch.Man.S01')
        expect(stripMediaExt(EP20)).toBe(EP20.slice(0, -4))
        expect(stripMediaExt('Episode.MP4')).toBe('Episode')
        expect(stripMediaExt('.mkv')).toBe('.mkv')
    })
})

describe('findSourceFile', () => {
    it('Decypharr : fichiers à plat dans le dossier du torrent, malgré le sous-dossier du catalogue', () => {
        const { src } = findSourceFile({
            savePath: p('downloads', 'fankai'), completePath: p('downloads', 'fankai'),
            torrentName: TORRENT, filename: EP20, relPath: `${TORRENT}/Arc 6 - Le Quatorzième/${EP20}`,
        })
        expect(src).toBe(p('downloads', 'fankai', TORRENT, EP20))
        if (canSymlink) expect(fs.lstatSync(src!).isSymbolicLink()).toBe(true)
    })

    it('Decypharr : le dossier du torrent figure parmi les chemins essayés en premier', () => {
        const tried = sourceCandidates({ savePath: p('downloads', 'fankai'), completePath: '', torrentName: TORRENT, filename: EP20 })
        expect(tried).toContain(p('downloads', 'fankai', TORRENT, EP20))
        expect(tried.some(t => t.includes(`${path.sep}[Johker] D${path.sep}`))).toBe(false)
    })

    it('Decypharr, torrent mono-fichier : dossier au nom du fichier sans extension', () => {
        const { src } = findSourceFile({ savePath: p('single'), completePath: '', torrentName: EP02, filename: EP02, relPath: EP02 })
        expect(src).toBe(p('single', stripMediaExt(EP02), EP02))
    })

    it('qBittorrent : arborescence du torrent', () => {
        const { src } = findSourceFile({
            savePath: p('qbit'), completePath: '', torrentName: TORRENT, filename: EP20,
            relPath: `${TORRENT}/Arc 6 - Le Quatorzième/${EP20}`,
        })
        expect(src).toBe(p('qbit', TORRENT, 'Arc 6 - Le Quatorzième', EP20))
    })

    it('arborescence inattendue : retrouvé par son nom dans le dossier du torrent', () => {
        const { src } = findSourceFile({
            savePath: p('qbit'), completePath: '', torrentName: TORRENT, filename: EP20,
            relPath: `${TORRENT}/Autre arc/${EP20}`,
        })
        expect(src).toBe(p('qbit', TORRENT, 'Arc 6 - Le Quatorzième', EP20))
    })

    it('fichier absent : null, avec les chemins essayés', () => {
        const { src, tried } = findSourceFile({ savePath: p('downloads', 'fankai'), completePath: '', torrentName: TORRENT, filename: 'absent.mkv' })
        expect(src).toBeNull()
        expect(tried.length).toBeGreaterThan(0)
    })

    it('la recherche par nom ignore la casse et ne sort pas des dossiers donnés', () => {
        expect(findByName([p('qbit', TORRENT)], EP20.toUpperCase())).toBe(p('qbit', TORRENT, 'Arc 6 - Le Quatorzième', EP20))
        expect(findByName([p('single')], EP20)).toBeNull()
    })
})
