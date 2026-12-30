import { Router } from 'express'
import path from 'path'
import fs from 'fs'
import { requireAdmin } from '../auth.js'
import { logger } from '../logger.js'
import { DATA_DIR } from '../config.js'
import { readSettings } from '../settings.js'
import { dispatchDownload, dispatchList, dispatchRemove } from '../torrent-clients/index.js'
import { readAvailable, readInfohashMap, readSerieData } from '../lib/github-cache.js'
import { extractTorrentsFromSerieData, buildResolvedEpisodes } from '../lib/serie-helpers.js'
import { recentOrganized } from '../lib/notifs.js'
import { loadTorrentSeries } from '../lib/torrent-series.js'
import { includeTorrent, isExcluded, loadExcluded } from '../lib/excluded-episodes.js'

const router = Router()

router.post('/download', requireAdmin, async (req, res) => {
    // Préférer le fichier .torrent au magnet : métadonnées immédiates, pas de dépendance DHT/trackers
    const torrent_url: string | null = req.body.torrent_url ?? null
    const magnet     : string | null = req.body.magnet      ?? null
    const url = torrent_url ?? magnet
    if (!url) { res.status(400).json({ error: 'Lien du torrent ou magnet requis' }); return }
    const file_index: number | null = req.body.file_index != null ? Number(req.body.file_index) : null
    const file_path : string | null = req.body.file_path  ?? null
    const infohash  : string | null = req.body.infohash   ?? null
    const serie_id  : number | null = req.body.serie_id != null ? Number(req.body.serie_id) : null
    logger.info('api', `Téléchargement demandé via ${torrent_url ? '.torrent' : 'magnet'}${file_path ? ` (${file_path})` : ''}`)
    await includeTorrent({ infohash, magnet, file_path }, readSerieData)
    const results = await dispatchDownload(url, { file_index, file_path, infohash, magnet, serie_id })
    res.status(results.every((r: any) => r.ok) ? 200 : 207).json({ results })
})

router.delete('/torrent/:hash', requireAdmin, async (req, res) => {
    const hash        = String(req.params.hash)
    const deleteFiles = req.query.deleteFiles === 'true'
    if (!hash) { res.status(400).json({ error: 'Hash du torrent requis' }); return }
    try {
        const result = await dispatchRemove(hash, deleteFiles)
        res.json(result)
    } catch (err) {
        logger.error('api', `Échec de la suppression du torrent : ${err instanceof Error ? err.message : err}`)
        res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur inattendue, consultez les journaux' })
    }
})

router.get('/downloads', requireAdmin, async (_req, res) => {
    try {
        const { category } = readSettings()
        const infohashMap = await readInfohashMap()
        const torrents = await dispatchList(category ?? 'fankai', infohashMap)
        let organized: Record<string, Record<string, any>> = {}
        try { const p = path.join(DATA_DIR, 'organized.json'); if (fs.existsSync(p)) organized = JSON.parse(fs.readFileSync(p, 'utf-8')) } catch {}
        const torrentSeries = loadTorrentSeries()
        const excludedMap   = loadExcluded()
        const enriched = await Promise.all(torrents.map(async (t: any) => {
            const orgFiles = organized[t.hash] ?? {}
            let totalFiles = 1
            let serieName: string | undefined
            let serieId: number | undefined
            let episodes: any[] = []
            try {
                // Séries d'origine du torrent en premier (torrent partagé entre plusieurs séries)
                const hinted       = torrentSeries[t.hash?.toLowerCase()] ?? []
                const availableIds = [...hinted, ...(await readAvailable()).filter(id => !hinted.includes(id))]
                for (const id of availableIds) {
                    const sd = await readSerieData(id)
                    if (!sd) continue
                    const match = extractTorrentsFromSerieData(sd).find((st: any) => st.infohash?.toLowerCase() === t.hash?.toLowerCase())
                    if (match) {
                        const resolved = buildResolvedEpisodes(sd, match.infohash, match.season_number)
                        totalFiles = resolved.length || 1
                        serieName  = sd.title ?? sd.show_title
                        serieId    = sd.id
                        episodes   = resolved
                        break
                    }
                }
            } catch {}
            const doneFiles = Object.keys(orgFiles).length
            // Épisodes supprimés de la médiathèque : plus rien à importer pour eux
            const excludedFiles = episodes.filter(e => !orgFiles[String(e.episode_id)] && serieId != null && isExcluded(serieId, e.season_number, e.episode_number, excludedMap)).length
            const organizeState: 'none' | 'partial' | 'done' = doneFiles + excludedFiles >= totalFiles ? 'done' : doneFiles > 0 ? 'partial' : 'none'
            const notif    = recentOrganized.find(n => n.hash === t.hash)
            const imported = recentOrganized.find(n => n.hash === t.hash && n.done > 0)
            return { ...t, organizeState, organizeProgress: { done: doneFiles, total: totalFiles }, errorFiles: notif?.errorFiles ?? [], importedAt: imported?.at ?? null, serieId, serieName, episodes }
        }))
        res.json(enriched)
    } catch (err) {
        logger.error('api', `Échec du chargement des téléchargements : ${err instanceof Error ? err.message : err}`)
        res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur inattendue, consultez les journaux' })
    }
})

export default router
