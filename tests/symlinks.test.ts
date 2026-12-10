import fs   from 'fs'
import os   from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsOrLink, isFileEntry, isSourceFile, linkIfSymlink, symlinkTarget } from '../server/lib/symlinks.js'
import { walkLibrary } from '../server/lib/media-paths.js'

// Disposition Decypharr : le fichier réel est sur le montage rclone, le dossier des téléchargements
// ne contient qu'un lien symbolique vers lui.
let root: string
let canSymlink = true
const p = (...parts: string[]) => path.join(root, ...parts)

beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fankarr-symlinks-'))
    fs.mkdirSync(p('mount', 'Show'), { recursive: true })
    fs.writeFileSync(p('mount', 'Show', 'ep1.mkv'), 'video')
    fs.mkdirSync(p('downloads'), { recursive: true })
    fs.mkdirSync(p('media', 'Show', 'Saison 1'), { recursive: true })
    try {
        fs.symlinkSync(p('mount', 'Show', 'ep1.mkv'), p('downloads', 'ep1.mkv'))
    } catch {
        canSymlink = false   // Windows sans mode développeur
    }
})

afterAll(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('liens symboliques (Decypharr)', () => {
    it('symlinkTarget renvoie la cible absolue, ou null pour un fichier ordinaire', ({ skip }) => {
        if (!canSymlink) skip()
        expect(symlinkTarget(p('downloads', 'ep1.mkv'))).toBe(p('mount', 'Show', 'ep1.mkv'))
        expect(symlinkTarget(p('mount', 'Show', 'ep1.mkv'))).toBeNull()
        expect(symlinkTarget(p('absent.mkv'))).toBeNull()
    })

    it('mode copie : ne fait rien, la copie des données reste à l\'appelant', async ({ skip }) => {
        if (!canSymlink) skip()
        expect(await linkIfSymlink(p('downloads', 'ep1.mkv'), p('media', 'Show', 'Saison 1', 'copy.mkv'), 'copy')).toBe(false)
        expect(fs.existsSync(p('media', 'Show', 'Saison 1', 'copy.mkv'))).toBe(false)
    })

    it('fichier ordinaire : ne fait rien', async () => {
        expect(await linkIfSymlink(p('mount', 'Show', 'ep1.mkv'), p('media', 'plain.mkv'), 'hardlink')).toBe(false)
        expect(fs.existsSync(p('media', 'plain.mkv'))).toBe(false)
    })

    it('mode hardlink : recrée un lien vers la cible et garde la source', async ({ skip }) => {
        if (!canSymlink) skip()
        const dest = p('media', 'Show', 'Saison 1', 'S01E01.mkv')
        expect(await linkIfSymlink(p('downloads', 'ep1.mkv'), dest, 'hardlink')).toBe(true)
        expect(symlinkTarget(dest)).toBe(p('mount', 'Show', 'ep1.mkv'))
        expect(fs.readFileSync(dest, 'utf-8')).toBe('video')
        expect(fs.lstatSync(p('downloads', 'ep1.mkv')).isSymbolicLink()).toBe(true)
        // Relance sur un lien déjà en place vers la même cible : accepté
        expect(await linkIfSymlink(p('downloads', 'ep1.mkv'), dest, 'hardlink')).toBe(true)
    })

    it('mode déplacement : recrée le lien puis supprime l\'ancien, sans toucher au fichier réel', async ({ skip }) => {
        if (!canSymlink) skip()
        fs.symlinkSync(p('mount', 'Show', 'ep1.mkv'), p('downloads', 'ep1-move.mkv'))
        const dest = p('media', 'Show', 'Saison 1', 'S01E01-move.mkv')
        expect(await linkIfSymlink(p('downloads', 'ep1-move.mkv'), dest, 'move')).toBe(true)
        expect(symlinkTarget(dest)).toBe(p('mount', 'Show', 'ep1.mkv'))
        expect(existsOrLink(p('downloads', 'ep1-move.mkv'))).toBe(false)
        expect(fs.existsSync(p('mount', 'Show', 'ep1.mkv'))).toBe(true)
    })

    it('isSourceFile accepte un fichier, un lien, et un lien dont le montage est absent', ({ skip }) => {
        if (!canSymlink) skip()
        fs.symlinkSync(p('mount', 'absent', 'ep9.mkv'), p('downloads', 'ep9.mkv'))
        fs.symlinkSync(p('mount', 'Show'), p('downloads', 'dir-link'))
        expect(isSourceFile(p('mount', 'Show', 'ep1.mkv'))).toBe(true)
        expect(isSourceFile(p('downloads', 'ep1.mkv'))).toBe(true)
        expect(isSourceFile(p('downloads', 'ep9.mkv'))).toBe(true)
        expect(isSourceFile(p('downloads', 'dir-link'))).toBe(false)
        expect(isSourceFile(p('mount', 'Show'))).toBe(false)
        expect(isSourceFile(p('downloads', 'nope.mkv'))).toBe(false)
    })

    it('mode hardlink : un lien dont le montage est absent est recréé sans lire les données', async ({ skip }) => {
        if (!canSymlink) skip()
        const dest = p('media', 'Show', 'Saison 1', 'S01E09.mkv')
        expect(await linkIfSymlink(p('downloads', 'ep9.mkv'), dest, 'hardlink')).toBe(true)
        expect(symlinkTarget(dest)).toBe(p('mount', 'absent', 'ep9.mkv'))
    })

    it('le parcours de la médiathèque voit les liens, même cassés (montage indisponible)', ({ skip }) => {
        if (!canSymlink) skip()
        fs.symlinkSync(p('mount', 'Show', 'absent.mkv'), p('media', 'Show', 'Saison 1', 'S01E02.mkv'))
        expect(existsOrLink(p('media', 'Show', 'Saison 1', 'S01E02.mkv'))).toBe(true)
        expect(fs.existsSync(p('media', 'Show', 'Saison 1', 'S01E02.mkv'))).toBe(false)

        const entries = fs.readdirSync(p('media', 'Show', 'Saison 1'), { withFileTypes: true })
        expect(entries.every(e => isFileEntry(e, p('media', 'Show', 'Saison 1', e.name)))).toBe(true)

        const seen: string[] = []
        walkLibrary(p('media'), { mediaPath: p('media'), serieNames: new Set(['Show']) }, (_full, name) => seen.push(name))
        expect(seen).toEqual(expect.arrayContaining(['S01E01.mkv', 'S01E01-move.mkv', 'S01E02.mkv']))
    })
})
