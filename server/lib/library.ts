import fs from 'fs'
import { logger } from '../logger.js'
import { readSettings } from '../settings.js'
import { readOrganized, writeOrganized, type Organized } from './organized-store.js'
import { episodeKey, excludeEpisodes, isExcluded, loadExcluded } from './excluded-episodes.js'
import { existsOrLink } from './symlinks.js'
import { readInfohashMap } from './github-cache.js'
import { dispatchList, dispatchRemove } from '../torrent-clients/index.js'

export interface RemovedEntries {
    removed    : number      // entrées retirées du suivi
    errors     : string[]    // fichiers impossibles à supprimer : ils restent suivis
    emptyHashes: string[]    // torrents dont il ne reste aucun épisode importé
}

/**
 * Retire des épisodes du suivi, tous hashes confondus. Avec deleteFile, supprime aussi leurs fichiers et
 * les exclut de l'import automatique et de la surveillance, sinon ils reviendraient d'eux-mêmes.
 */
export function removeEntries(serieId: number | string, episodeIds: Set<string>, deleteFile: boolean): RemovedEntries {
    const { mediaPath } = readSettings()
    if (deleteFile && mediaPath && !fs.existsSync(mediaPath))
        throw new Error(`Médiathèque inaccessible (${mediaPath}) : rien n'a été supprimé`)

    const organized = readOrganized()
    const failed    = new Set<string>()
    const keys      = new Set<string>()
    const emptyHashes: string[] = []
    let removed = 0
    for (const [hash, episodes] of Object.entries(organized)) {
        for (const [episodeId, entry] of Object.entries(episodes)) {
            if (!episodeIds.has(episodeId)) continue
            const file = entry?.dest_path
            if (deleteFile && file) {
                if (failed.has(file)) continue
                try { if (existsOrLink(file)) fs.unlinkSync(file) }
                catch (err) {
                    failed.add(file)
                    logger.error('api', `Impossible de supprimer « ${file} » : ${err instanceof Error ? err.message : err}`)
                    continue
                }
            }
            if (entry?.season != null && entry?.episode != null) keys.add(episodeKey(entry.season, entry.episode))
            delete episodes[episodeId]
            removed++
        }
        if (Object.keys(episodes).length === 0) { delete organized[hash]; if (hash !== 'manual') emptyHashes.push(hash) }
    }
    if (deleteFile && keys.size > 0) excludeEpisodes(serieId, keys)
    if (removed > 0) writeOrganized(organized)
    return { removed, errors: [...failed], emptyHashes }
}

// ── Torrents ──────────────────────────────────────────────────

export interface RemovedTorrent {
    hash        : string
    name        : string | null
    removed     : boolean        // retiré du client
    data_deleted: boolean        // données du torrent effacées par le client
    reason      : string | null  // pourquoi il a été conservé
}

/** Retire du client des torrents vidés de leurs épisodes, sans toucher à leurs données */
export function removeTorrents(hashes: string[]): Promise<RemovedTorrent[]> {
    return Promise.all(hashes.map(async hash => {
        const result = await dispatchRemove(hash, false)
        return { hash, name: null, removed: result.ok, data_deleted: false, reason: result.error ?? null }
    }))
}

const baseName = (p: string) => p.replace(/\\/g, '/').split('/').pop()!.toLowerCase()

interface TorrentEpisode { id: string; serieId: number; season: number; episode: number; file: string }

// Épisodes de chaque torrent d'après tout le catalogue : un même torrent peut servir à plusieurs séries
function episodesByTorrent(catalog: any[]): Map<string, TorrentEpisode[]> {
    const map = new Map<string, TorrentEpisode[]>()
    for (const sd of catalog)
        for (const season of sd.seasons ?? [])
            for (const ep of season.episodes ?? [])
                for (const p of ep.paths ?? []) {
                    if (typeof p !== 'object' || !p?.infohash || !p.path) continue
                    const hash = p.infohash.toLowerCase()
                    if (!map.has(hash)) map.set(hash, [])
                    map.get(hash)!.push({ id: String(ep.id), serieId: sd.id, season: season.season_number, episode: ep.episode_number, file: baseName(p.path) })
                }
    return map
}

/**
 * Efface les torrents des épisodes supprimés, données comprises. Le torrent est cherché par son contenu et pas
 * seulement par le hash du suivi : l'analyse de la médiathèque peut avoir rattaché un épisode à un autre torrent.
 * Il est conservé en entier s'il contient encore un épisode importé, s'il n'est pas terminé, ou si un épisode
 * téléchargé attend son import.
 */
export async function removeTorrentsWithData(episodeIds: Set<string>, emptyHashes: string[], catalog: any[]): Promise<RemovedTorrent[]> {
    const contents = episodesByTorrent(catalog)
    const emptied  = new Set(emptyHashes)
    const imported = new Set(Object.values(readOrganized()).flatMap(eps => Object.keys(eps)))
    const excluded = loadExcluded()

    const active = new Map<string, Awaited<ReturnType<typeof dispatchList>>>()
    for (const t of await dispatchList(readSettings().category ?? 'fankai', await readInfohashMap())) {
        const hash = t.hash.toLowerCase()
        if (!emptied.has(hash) && !contents.get(hash)?.some(e => episodeIds.has(e.id))) continue
        active.set(hash, [...(active.get(hash) ?? []), t])
    }

    const result: RemovedTorrent[] = []
    for (const [hash, torrents] of active) {
        const episodes = contents.get(hash) ?? []
        const files    = torrents.flatMap(t => t.files ?? []).filter(f => f.name)
        // Sans liste de fichiers, seul un torrent déjà importé par FanKarr est supposé l'avoir été en entier
        const downloaded = (e: TorrentEpisode) => files.length > 0
            ? files.some(f => f.progress >= 1 && baseName(f.name!) === e.file)
            : !emptied.has(hash)

        const kept = (reason: string) => {
            logger.info('api', `Données du torrent « ${torrents[0].name} » conservées : ${reason}`)
            result.push({ hash, name: torrents[0].name, removed: false, data_deleted: false, reason })
        }
        const left = episodes.filter(e => imported.has(e.id)).length
        if (left > 0) { kept(`il contient encore ${left} épisode(s) importé(s)`); continue }
        if (torrents.some(t => !['seeding', 'paused'].includes(t.state) || t.progress < 100)) { kept('il n\'est pas terminé'); continue }
        const waiting = episodes.filter(e => !isExcluded(e.serieId, e.season, e.episode, excluded) && downloaded(e)).length
        if (waiting > 0) { kept(`${waiting} épisode(s) téléchargé(s) ne sont pas encore importés`); continue }

        const removal = await dispatchRemove(torrents[0].hash, true)
        result.push({
            hash, name: torrents[0].name, removed: removal.ok, data_deleted: !!removal.dataDeleted,
            reason: removal.ok ? (removal.dataDeleted ? null : 'ce client torrent ne supprime pas les données') : (removal.error ?? null),
        })
    }
    for (const hash of emptied)
        if (!active.has(hash)) result.push({ hash, name: null, removed: false, data_deleted: false, reason: 'introuvable dans les clients torrent (déjà retiré, autre catégorie ou client injoignable)' })
    return result
}

// ── Contenu de la médiathèque ─────────────────────────────────

export interface LibraryEpisode {
    id            : number
    episode_number: number
    title         : string | null
    path          : string | null
    size          : number | null   // octets ; null si le fichier est introuvable
    imported_at   : string | null
    torrent_hash  : string | null
}

export interface LibrarySeason { id: number; season_number: number; size: number; episodes: LibraryEpisode[] }

const totalSize = (items: { size: number | null }[]) => items.reduce((n, i) => n + (i.size ?? 0), 0)

/** Saisons d'une série qui ont des épisodes importés, avec la taille de leurs fichiers */
export async function librarySeasons(sd: any, organized: Organized): Promise<{ size: number; seasons: LibrarySeason[] }> {
    const entries = new Map<string, { hash: string; entry: any }>()
    for (const [hash, eps] of Object.entries(organized))
        for (const [id, entry] of Object.entries(eps)) if (!entries.has(id)) entries.set(id, { hash, entry })

    const seasons: LibrarySeason[] = []
    for (const season of sd.seasons ?? []) {
        const imported = (season.episodes ?? []).filter((ep: any) => entries.has(String(ep.id)))
        if (imported.length === 0) continue
        const episodes: LibraryEpisode[] = await Promise.all(imported.map(async (ep: any) => {
            const { hash, entry } = entries.get(String(ep.id))!
            const size = entry.dest_path ? await fs.promises.stat(entry.dest_path).then(s => s.size, () => null) : null
            return {
                id: ep.id, episode_number: ep.episode_number, title: ep.title ?? null, path: entry.dest_path ?? null,
                size, imported_at: entry.at ?? null, torrent_hash: hash === 'manual' ? null : hash,
            }
        }))
        seasons.push({ id: season.id, season_number: season.season_number, size: totalSize(episodes), episodes })
    }
    return { size: totalSize(seasons), seasons }
}
