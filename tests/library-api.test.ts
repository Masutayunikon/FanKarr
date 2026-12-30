import fs   from 'fs'
import path from 'path'
import express from 'express'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Issue 201 : suppression d'épisodes importés par un outil externe, avec les données des torrents
const h = vi.hoisted(() => ({
    root    : `${process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'}/fankarr-library-${process.pid}-${Date.now()}`,
    catalog : [] as any[],
    complete: true,
}))
vi.mock('../server/config.js', () => ({ DATA_DIR: `${h.root}/config`, BASE_DIR: h.root }))
vi.mock('../server/logger.js', () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }))
vi.mock('../server/lib/github-cache.js', async original => ({ ...await original<object>(), readInfohashMap: async () => ({}) }))
vi.mock('../server/lib/serie-helpers.js', async original => ({
    ...await original<object>(),
    loadCatalog      : async () => h.catalog,
    loadCatalogStatus: async () => ({ series: h.catalog, complete: h.complete }),
    resolveSerieData : async (id: number) => h.catalog.find(s => s.id === id) ?? null,
}))
vi.mock('../server/users.js', async original => ({
    ...await original<object>(),
    findByApiToken: (t: string) => ({ admin: { id: '1', username: 'admin', role: 'admin' }, user: { id: '2', username: 'user', role: 'user' } })[t],
}))

const clients   = await import('../server/torrent-clients/index.js')
const { readOrganized, writeOrganized } = await import('../server/lib/organized-store.js')
const { loadExcluded } = await import('../server/lib/excluded-episodes.js')
const router    = (await import('../server/routes/public-api.js')).default

const media = path.join(h.root, 'tv'), downloads = path.join(h.root, 'dl')
let torrents: any[] = []
let keepsData = false
clients.registerDriver({
    definition : { id: 'fake', label: 'Faux client', fields: [] },
    test       : async () => ({ ok: true, message: '' }),
    healthcheck: async () => ({ online: true }),
    add        : async () => {},
    list       : async () => torrents,
    remove     : async (_c, hash, deleteFiles) => {
        const t = torrents.find(x => x.hash === hash)
        if (!t) throw new Error('introuvable')
        torrents = torrents.filter(x => x !== t)
        if (keepsData) return { dataDeleted: false }
        if (deleteFiles) fs.rmSync(path.join(downloads, t.name), { recursive: true, force: true })
    },
})

const ep = (id: number, s: number, e: number, hashes: string[]) =>
    ({ id, episode_number: e, title: `Épisode ${e}`, paths: hashes.map(infohash => ({ infohash, path: `x/S${s}E${e}.mkv` })) })
const libraryFile = (id: number) => path.join(media, 'Kai', `${id}.mkv`)
const torrent = (hash: string, episodes: string[], extra = {}) => {
    fs.mkdirSync(path.join(downloads, hash), { recursive: true })
    for (const e of episodes) fs.writeFileSync(path.join(downloads, hash, `${e}.mkv`), 'x'.repeat(100))
    return { hash, name: hash, state: 'seeding', progress: 100, save_path: downloads, files: episodes.map((e, index) => ({ index, name: `x/${e}.mkv`, progress: 1, priority: 1 })), ...extra }
}
const dataExists = (hash: string) => fs.existsSync(path.join(downloads, hash))
function importEpisodes(entries: Record<string, [id: number, s: number, e: number][]>) {
    const organized: any = {}
    for (const [hash, eps] of Object.entries(entries)) for (const [id, season, episode] of eps) {
        fs.mkdirSync(path.dirname(libraryFile(id)), { recursive: true })
        fs.writeFileSync(libraryFile(id), 'x'.repeat(100))
        ;(organized[hash] ??= {})[id] = { at: '2026-01-01', season, episode, episode_id: id, dest_filename: `${id}.mkv`, dest_path: libraryFile(id) }
    }
    writeOrganized(organized)
}

let server: Server, base: string
async function call(method: string, url: string, token: string | null = 'admin') {
    const res = await fetch(`${base}${url}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} })
    return { status: res.status, body: await res.json() as any }
}

beforeAll(async () => {
    const app = express().use(express.json()).use('/api', router)
    await new Promise<void>(r => { server = app.listen(0, '127.0.0.1', () => r()) })
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/library`
})
beforeEach(() => {
    fs.rmSync(h.root, { recursive: true, force: true })
    for (const d of ['config', 'tv', 'dl']) fs.mkdirSync(path.join(h.root, d), { recursive: true })
    fs.writeFileSync(path.join(h.root, 'config', 'settings.json'), JSON.stringify({ mediaPath: media, completePath: downloads }))
    clients.addClient('Faux', 'fake', {})
    h.complete = true
    keepsData  = false
    h.catalog  = [
        { id: 7, title: 'Kai', seasons: [
            { id: 70, season_number: 1, episodes: [ep(1, 1, 1, ['pack', 's1']), ep(2, 1, 2, ['pack', 's1'])] },
            { id: 71, season_number: 2, episodes: [ep(3, 2, 1, ['pack', 's2'])] },
        ] },
        { id: 8, title: 'Autre', seasons: [{ id: 80, season_number: 1, episodes: [ep(9, 1, 1, ['partage'])] }] },
    ]
    torrents = []
})
afterAll(() => { server.close(); fs.rmSync(h.root, { recursive: true, force: true }) })

const FULL = '?deleteFile=true&deleteTorrentData=true'

describe('/api/v1/library', () => {
    it('réservé au jeton d\'un administrateur', async () => {
        importEpisodes({ s1: [[1, 1, 1]] })
        for (const [method, url] of [['GET', ''], ['GET', '/7'], ['DELETE', `/7${FULL}`], ['DELETE', `/7/seasons/1${FULL}`]]) {
            expect((await call(method, url, null)).status).toBe(401)
            expect((await call(method, url, 'faux')).status).toBe(401)
            expect((await call(method, url, 'user')).status).toBe(403)
        }
        expect(fs.existsSync(libraryFile(1))).toBe(true)
    })

    it('liste les séries importées et la taille des fichiers', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]], s2: [[3, 2, 1]] })
        expect((await call('GET', '')).body).toEqual([{ id: 7, title: 'Kai', episodes: 3, size: 300 }])
        const { body } = await call('GET', '/7')
        expect(body).toMatchObject({ id: 7, size: 300, seasons: [{ season_number: 1, size: 200 }, { season_number: 2, size: 100 }] })
        expect(body.seasons[0].episodes[0]).toMatchObject({ id: 1, episode_number: 1, path: libraryFile(1), size: 100, torrent_hash: 's1' })
    })

    it('sans option : fichiers et données conservés ; deleteTorrentData seul est refusé', async () => {
        importEpisodes({ s1: [[1, 1, 1]] }); torrents = [torrent('s1', ['S1E1'])]
        expect((await call('DELETE', '/7?deleteTorrentData=true')).status).toBe(400)
        expect((await call('DELETE', '/7')).body).toMatchObject({ ok: true, removed: 1, torrents: [] })
        expect(fs.existsSync(libraryFile(1)) && dataExists('s1')).toBe(true)
        expect(loadExcluded()).toEqual({})
    })

    it('deleteFile seul : torrent retiré du client, données conservées', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]] }); torrents = [torrent('s1', ['S1E1', 'S1E2'])]
        expect((await call('DELETE', '/7/seasons/1?deleteFile=true')).body).toMatchObject({ removed: 2, torrents: [{ hash: 's1', removed: true, data_deleted: false }] })
        expect(dataExists('s1')).toBe(true)
        expect(fs.existsSync(libraryFile(1))).toBe(false)
    })

    it('saison : efface son torrent, pas ceux des autres saisons ni des autres séries', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]], s2: [[3, 2, 1]], partage: [[9, 1, 1]] })
        torrents = [torrent('s1', ['S1E1', 'S1E2']), torrent('s2', ['S2E1']), torrent('partage', ['S1E1'])]
        const { body } = await call('DELETE', `/7/seasons/1${FULL}`)
        expect(body).toEqual({ ok: true, removed: 2, errors: [], torrents: [{ hash: 's1', name: 's1', removed: true, data_deleted: true, reason: null }] })
        expect([dataExists('s1'), dataExists('s2'), dataExists('partage')]).toEqual([false, true, true])
        expect(loadExcluded()).toEqual({ 7: ['1:1', '1:2'] })
    })

    it('intégrale : conservée tant qu\'il reste un épisode importé, effacée avec le dernier', async () => {
        importEpisodes({ pack: [[1, 1, 1], [2, 1, 2], [3, 2, 1]] }); torrents = [torrent('pack', ['S1E1', 'S1E2', 'S2E1'])]
        const first = await call('DELETE', `/7/seasons/1${FULL}`)
        expect(first.body.torrents).toMatchObject([{ hash: 'pack', removed: false, data_deleted: false }])
        expect(first.body.torrents[0].reason).toContain('1 épisode(s) importé(s)')
        expect(dataExists('pack')).toBe(true)
        expect((await call('DELETE', `/7/seasons/2${FULL}`)).body.torrents).toMatchObject([{ hash: 'pack', data_deleted: true }])
        expect(dataExists('pack')).toBe(false)
    })

    it('épisodes rattachés à un autre hash : le torrent est trouvé par son contenu, et protégé de même', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]], s2: [[3, 2, 1]] }); torrents = [torrent('pack', ['S1E1', 'S1E2', 'S2E1'])]
        await call('DELETE', `/7/seasons/1${FULL}`)
        expect(dataExists('pack')).toBe(true)
        await call('DELETE', `/7/seasons/2${FULL}`)
        expect(dataExists('pack')).toBe(false)
    })

    it('torrent partagé avec une autre série encore importée : conservé', async () => {
        h.catalog[1].seasons[0].episodes[0].paths.push({ infohash: 's1', path: 'x/autre.mkv' })
        importEpisodes({ s1: [[1, 1, 1]], partage: [[9, 1, 1]] }); torrents = [torrent('s1', ['S1E1', 'autre'])]
        await call('DELETE', `/7${FULL}`)
        expect(dataExists('s1')).toBe(true)
    })

    it('torrent en cours, ou épisode téléchargé pas encore importé : conservé', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]] }); torrents = [torrent('s1', ['S1E1'], { state: 'downloading', progress: 100 })]
        expect((await call('DELETE', `/7/seasons/1${FULL}`)).body.torrents[0].reason).toContain('pas terminé')

        importEpisodes({ pack: [[1, 1, 1], [2, 1, 2]] }); torrents = [torrent('pack', ['S1E1', 'S1E2', 'S2E1'])]
        expect((await call('DELETE', `/7/seasons/1${FULL}`)).body.torrents[0].reason).toContain('pas encore importés')
        expect(dataExists('pack')).toBe(true)
    })

    it('client injoignable la première fois : un nouvel appel efface les données', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]] })
        const t = torrent('s1', ['S1E1', 'S1E2'])
        expect((await call('DELETE', `/7/seasons/1${FULL}`)).body.torrents).toMatchObject([{ hash: 's1', removed: false }])
        torrents = [t]
        expect((await call('DELETE', `/7/seasons/1${FULL}`)).body).toMatchObject({ removed: 0, torrents: [{ data_deleted: true }] })
        expect(dataExists('s1')).toBe(false)
    })

    it('fichier impossible à supprimer : signalé, et les données du torrent sont conservées', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]] }); torrents = [torrent('s1', ['S1E1', 'S1E2'])]
        fs.rmSync(libraryFile(1)); fs.mkdirSync(libraryFile(1))   // unlink refuse un dossier
        expect((await call('DELETE', `/7/seasons/1${FULL}`)).body).toMatchObject({ ok: false, removed: 1, errors: [libraryFile(1)] })
        expect(readOrganized().s1['1']).toBeDefined()
        expect(dataExists('s1')).toBe(true)
    })

    it('client qui ne sait pas effacer les données : la réponse le dit', async () => {
        importEpisodes({ s1: [[1, 1, 1], [2, 1, 2]] }); torrents = [torrent('s1', ['S1E1', 'S1E2'])]; keepsData = true
        expect((await call('DELETE', `/7/seasons/1${FULL}`)).body.torrents[0]).toMatchObject({ removed: true, data_deleted: false, reason: 'ce client torrent ne supprime pas les données' })
    })

    it('catalogue incomplet, série ou saison inconnue : rien n\'est supprimé', async () => {
        importEpisodes({ s1: [[1, 1, 1]] })
        h.complete = false
        expect((await call('DELETE', `/7${FULL}`)).status).toBe(503)
        h.complete = true
        expect((await call('DELETE', `/99${FULL}`)).status).toBe(404)
        expect((await call('DELETE', `/7/seasons/5${FULL}`)).status).toBe(404)
        expect(fs.existsSync(libraryFile(1))).toBe(true)
    })
})
