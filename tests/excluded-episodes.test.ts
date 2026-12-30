import fs   from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Issue 201 : une saison supprimée d'une intégrale revenait à l'import automatique suivant, et la
// surveillance renvoyait au client les épisodes supprimés
const h = vi.hoisted(() => ({
    root  : `${process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'}/fankarr-excluded-${process.pid}-${Date.now()}`,
    port  : null as any,
    sent  : [] as string[],
    catalog: [] as any[],
}))
vi.mock('worker_threads', async original => {
    const real = await original<typeof import('worker_threads')>()
    const { EventEmitter: Emitter } = await import('events')
    h.port = Object.assign(new Emitter(), { postMessage: (m: any) => h.port.emit('out', m) })
    return { ...real, parentPort: h.port }
})
vi.mock('../server/config.js', () => ({ DATA_DIR: `${h.root}/config`, BASE_DIR: h.root }))
vi.mock('../server/logger.js', () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }))
vi.mock('../server/lib/serie-helpers.js', async original => ({
    ...await original<object>(),
    loadCatalogStatus: async () => ({ series: h.catalog, complete: true }),
}))
vi.mock('../server/lib/github-cache.js', async original => ({ ...await original<object>(), readInfohashMap: async () => ({}) }))
vi.mock('../server/torrent-clients/index.js', () => ({
    dispatchList    : async () => [],
    dispatchDownload: async (_url: string, o: any) => { h.sent.push(o.infohash); return [{ ok: true }] },
    dispatchRemove  : async () => ({ ok: true }),
}))

const store    = await import('../server/lib/excluded-episodes.js')
const { removeEntries }   = await import('../server/lib/library.js')
const { readOrganized, updateOrganized } = await import('../server/lib/organized-store.js')
const { runRssSync }      = await import('../server/lib/rss-sync.js')
await import('../server/organize-worker.js')

const PACK = 'aaaa', S2 = 'bbbb'
const media = path.join(h.root, 'tv'), downloads = path.join(h.root, 'dl')
const episode = (id: number, s: number, e: number, hashes = [PACK]) => ({
    id, episode_number: e, formatted_name: `Kai.S0${s}E0${e}`,
    paths: hashes.map(infohash => ({ infohash, path: `Pack/Kai.S0${s}E0${e}.src.mkv` })),
})
const serie = {
    id: 7, title: 'Kai',
    torrents: [{ infohash: PACK, fankai: true, magnet: 'magnet:?a', pub_date: '2026-06-01 00:00' }],
    seasons : [
        { id: 70, season_number: 1, episodes: [episode(1, 1, 1), episode(2, 1, 2)] },
        { id: 71, season_number: 2, torrents: [{ infohash: S2, fankai: true, magnet: 'magnet:?b', pub_date: '2026-07-01 00:00' }], episodes: [episode(3, 2, 1, [PACK, S2])] },
    ],
}
const libraryFile = (s: number, e: number) => path.join(media, 'Kai', `Saison ${s}`, `Kai.S0${s}E0${e}.mkv`)

/** Un passage du vrai worker sur l'intégrale terminée, avec l'enregistrement fait par le processus principal */
async function autoImport(): Promise<number> {
    let done = 0
    await new Promise<void>(resolve => {
        const onMsg = (m: any) => {
            if (m.type === 'mark') updateOrganized(d => { (d[m.hash] ??= {})[String(m.episodeId)] = m.entry })
            if (m.type === 'result') done += m.done
            if (m.type === 'done') { h.port.off('out', onMsg); resolve() }
        }
        h.port.on('out', onMsg)
        ;(h.port as EventEmitter).emit('message', { type: 'run', torrents: [{ hash: PACK, name: 'Pack', save_path: downloads, state: 'seeding' }], seriesData: [serie] })
    })
    return done
}

beforeEach(() => {
    fs.rmSync(h.root, { recursive: true, force: true })
    for (const d of [path.join(h.root, 'config'), media, path.join(downloads, 'Pack')]) fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(h.root, 'config', 'settings.json'), JSON.stringify({ mediaPath: media, completePath: downloads, organizeMode: 'hardlink' }))
    for (const n of ['S01E01', 'S01E02', 'S02E01']) fs.writeFileSync(path.join(downloads, 'Pack', `Kai.${n}.src.mkv`), n)
    h.catalog = [serie]
    h.sent.length = 0
})
afterAll(() => fs.rmSync(h.root, { recursive: true, force: true }))

describe('épisodes supprimés de la médiathèque', () => {
    it('une saison supprimée d\'une intégrale ne revient pas à l\'import automatique', async () => {
        expect(await autoImport()).toBe(3)
        const result = removeEntries(7, new Set(['1', '2']), true)
        expect(result).toEqual({ removed: 2, errors: [], emptyHashes: [] })
        expect(fs.existsSync(libraryFile(1, 1))).toBe(false)

        expect(await autoImport()).toBe(0)
        expect(fs.existsSync(libraryFile(1, 1))).toBe(false)
        expect(fs.existsSync(libraryFile(2, 1))).toBe(true)
    })

    it('un téléchargement demandé lève l\'exclusion, pour ce seul épisode', async () => {
        await autoImport()
        removeEntries(7, new Set(['1', '2']), true)
        const before = store.liftedExclusions()
        expect(await store.includeTorrent({ magnet: `magnet:?xt=urn:btih:${PACK.toUpperCase()}`, file_path: 'Pack/Kai.S01E02.src.mkv' }, async () => serie)).toBe(1)
        expect(store.liftedExclusions()).toBe(before + 1)
        expect(await autoImport()).toBe(1)
        expect(fs.existsSync(libraryFile(1, 2))).toBe(true)
        expect(fs.existsSync(libraryFile(1, 1))).toBe(false)
    })

    it('retrait sans suppression du fichier : aucune exclusion', async () => {
        await autoImport()
        removeEntries(7, new Set(['1']), false)
        expect(store.loadExcluded()).toEqual({})
        expect(fs.existsSync(libraryFile(1, 1))).toBe(true)
    })

    it('fichier impossible à supprimer : toujours suivi, pas exclu', async () => {
        await autoImport()
        const file = libraryFile(1, 1)
        fs.rmSync(file); fs.mkdirSync(file)   // unlink refuse un dossier
        expect(removeEntries(7, new Set(['1', '2']), true)).toMatchObject({ removed: 1, errors: [file] })
        expect(readOrganized()[PACK]['1']).toBeDefined()
        expect(store.loadExcluded()).toEqual({ 7: ['1:2'] })
    })

    it('médiathèque inaccessible : rien n\'est retiré', async () => {
        await autoImport()
        fs.renameSync(media, `${media}-absent`)
        expect(() => removeEntries(7, new Set(['1']), true)).toThrow(/inaccessible/)
        expect(readOrganized()[PACK]['1']).toBeDefined()
    })

    it('la surveillance ne renvoie pas une saison supprimée, mais envoie toujours les autres', async () => {
        fs.writeFileSync(path.join(h.root, 'config', 'rss-synced.json'), JSON.stringify({ 7: { serieId: 7, serieName: 'Kai', addedAt: '2026-01-01T00:00:00Z' } }))
        await autoImport()
        removeEntries(7, new Set(['1', '2', '3']), true)
        await runRssSync()
        expect(h.sent).toEqual([])

        store.includeEpisodes(7, ['2:1'])
        await runRssSync()
        expect(h.sent).toHaveLength(1)
    })

    it('les exclusions suivent une série recréée sous un nouvel ID', () => {
        store.excludeEpisodes(7, ['1:1'])
        store.moveExclusions(7, 8)
        expect(store.loadExcluded()).toEqual({ 8: ['1:1'] })
    })
})
