import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../config.js'

// Épisodes dont le fichier a été supprimé depuis FanKarr : ni l'import automatique (le torrent peut rester
// dans le client, ex. une saison retirée d'une intégrale) ni la surveillance ne doivent les ramener.
// Un téléchargement, une demande ou un import manuel de l'épisode lève l'exclusion.
// excluded_episodes.json : Record<serieId, « saison:épisode »[]>. Les IDs d'épisodes changent dans le
// catalogue et x264/x265 en ont chacun un : la clé saison:épisode couvre les deux cas.

export type ExcludedMap = Record<string, string[]>

const EXCLUDED_PATH = path.join(DATA_DIR, 'excluded_episodes.json')

export const episodeKey = (season: number, episode: number): string => `${season}:${episode}`

export function loadExcluded(): ExcludedMap {
    try {
        if (!fs.existsSync(EXCLUDED_PATH)) return {}
        return JSON.parse(fs.readFileSync(EXCLUDED_PATH, 'utf-8'))
    } catch { return {} }
}

function saveExcluded(map: ExcludedMap): void {
    for (const id of Object.keys(map)) if (map[id].length === 0) delete map[id]
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const tmp = `${EXCLUDED_PATH}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2), 'utf-8')
    fs.renameSync(tmp, EXCLUDED_PATH)
}

export function isExcluded(serieId: number | string, season: number, episode: number, map = loadExcluded()): boolean {
    return map[String(serieId)]?.includes(episodeKey(season, episode)) ?? false
}

export function excludeEpisodes(serieId: number | string, keys: Iterable<string>): void {
    const map = loadExcluded()
    map[String(serieId)] = [...new Set([...(map[String(serieId)] ?? []), ...keys])]
    saveExcluded(map)
}

// Nombre d'exclusions levées depuis le démarrage : l'import automatique revérifie les torrents quand il change
let _lifted = 0
export const liftedExclusions = (): number => _lifted

export function includeEpisodes(serieId: number | string, keys: Iterable<string>): number {
    const map    = loadExcluded()
    const before = map[String(serieId)] ?? []
    const lift   = new Set(keys)
    const after  = before.filter(k => !lift.has(k))
    if (after.length === before.length) return 0
    map[String(serieId)] = after
    saveExcluded(map)
    _lifted += before.length - after.length
    return before.length - after.length
}

/** Série recréée sous un nouvel ID dans le catalogue */
export function moveExclusions(from: number, to: number): void {
    const keys = loadExcluded()[String(from)]
    if (!keys?.length) return
    excludeEpisodes(to, keys)
    const map = loadExcluded()
    delete map[String(from)]
    saveExcluded(map)
}

const baseName = (p: string) => p.replace(/\\/g, '/').split('/').pop()!.toLowerCase()

/** Épisodes d'une série contenus dans un torrent, ou celui de filePath s'il est précisé et reconnu */
export function torrentEpisodeKeys(sd: any, infohash: string, filePath?: string | null): string[] {
    const h    = infohash.toLowerCase()
    const all  = new Set<string>()
    const file = new Set<string>()
    for (const season of sd?.seasons ?? []) {
        for (const ep of season.episodes ?? []) {
            const key = episodeKey(season.season_number, ep.episode_number)
            for (const x of [...(ep.paths ?? []), ...(ep.torrents ?? [])]) {
                if (x?.infohash?.toLowerCase() !== h) continue
                all.add(key)
                if (filePath && x.path && baseName(x.path) === baseName(filePath)) file.add(key)
            }
        }
    }
    return [...(file.size > 0 ? file : all)]
}

/** Téléchargement demandé par l'utilisateur : ses épisodes ne sont plus exclus */
export async function includeTorrent(
    torrent  : { infohash?: string | null; magnet?: string | null; file_path?: string | null },
    readSerie: (serieId: number) => Promise<any | null>,
): Promise<number> {
    const hash = torrent.infohash ?? torrent.magnet?.match(/btih:([a-z0-9]+)/i)?.[1]
    if (!hash) return 0
    let lifted = 0
    for (const serieId of Object.keys(loadExcluded())) {
        const sd = await readSerie(Number(serieId))
        if (sd) lifted += includeEpisodes(serieId, torrentEpisodeKeys(sd, hash, torrent.file_path))
    }
    return lifted
}
