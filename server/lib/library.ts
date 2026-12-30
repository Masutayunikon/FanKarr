import fs from 'fs'
import { logger } from '../logger.js'
import { readSettings } from '../settings.js'
import { readOrganized, writeOrganized } from './organized-store.js'
import { episodeKey, excludeEpisodes } from './excluded-episodes.js'
import { existsOrLink } from './symlinks.js'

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
