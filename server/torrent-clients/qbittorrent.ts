/** qBittorrent 4.x et 5.x (clé API à partir de 5.2.0). */

import type { TorrentClientDriver, TorrentInfo, DownloadOptions, ClientConfig } from './index.js'
import { clientFetch } from './index.js'
import { logger } from '../logger.js'

// Réponse « Ok. », ou JSON derrière certains reverse proxies
function isQbAddSuccess(res: Response, text: string): boolean {
    if (text.trim() === 'Ok.') return true
    // Decypharr répond 200 sans contenu (qBittorrent répond toujours « Ok. » ou « Fails. »)
    if (res.ok && text.trim() === '') return true
    try {
        const json = JSON.parse(text)
        if (typeof json?.success_count === 'number') return json.success_count > 0
    } catch {}
    return false
}

function mapState(state: string): TorrentInfo['state'] {
    if (['downloading', 'metaDL', 'queuedDL', 'stalledDL', 'forcedDL'].includes(state)) return 'downloading'
    // pausedUP / stoppedUP : téléchargement terminé puis arrêté (ex. ratio atteint) → à importer comme un torrent terminé
    if (['uploading', 'queuedUP', 'stalledUP', 'forcedUP', 'pausedUP', 'stoppedUP'].includes(state)) return 'seeding'
    if (['pausedDL', 'stoppedDL'].includes(state))                                       return 'paused'
    if (['checkingDL', 'checkingUP', 'checkingResumeData'].includes(state))               return 'checking'
    if (state === 'error' || state === 'missingFiles')                                    return 'error'
    return 'unknown'
}

async function qbAuth(config: ClientConfig): Promise<Record<string, string>> {
    if (config.apiKey) {
        return { Authorization: `Bearer ${config.apiKey}` }
    }
    const cookie = await qbLogin(config)
    return { Cookie: cookie }
}

async function qbLogin(config: ClientConfig): Promise<string> {
    const form = new URLSearchParams()
    form.append('username', String(config.username ?? ''))
    form.append('password', String(config.password ?? ''))

    const res = await clientFetch(config, `${config.url}/api/v2/auth/login`, {
        method : 'POST',
        body   : form,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })

    const text = await res.text()
    if (!res.ok) throw new Error(`Échec de la connexion : ${text.trim() || `HTTP ${res.status}`}`)
    if (text.trim() === 'Fails.') throw new Error('Identifiants incorrects (vérifiez le nom d\'utilisateur et le mot de passe)')

    const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0].trim()
    if (!cookie) throw new Error('Cookie de session introuvable')
    return cookie
}

async function qbTorrentExists(config: ClientConfig, authHeaders: Record<string, string>, hash: string): Promise<boolean> {
    try {
        const res = await clientFetch(config, `${config.url}/api/v2/torrents/info?hashes=${hash}`, {
            headers: authHeaders,
        })
        if (!res.ok) return false
        const list = await res.json()
        return Array.isArray(list) && list.length > 0
    } catch {
        return false
    }
}

async function qbApplyFilePriority(
    config   : ClientConfig,
    hash     : string,
    fileIndex: number,
): Promise<void> {
    for (let attempt = 0; attempt < 60; attempt++) {
        await new Promise(r => setTimeout(r, attempt === 0 ? 100 : 500))
        try {
            const authH = await qbAuth(config)
            const res = await clientFetch(config, `${config.url}/api/v2/torrents/files?hash=${hash}`, {
                headers: authH,
            })
            if (!res.ok) continue
            const files: any[] = await res.json()
            if (!Array.isArray(files) || files.length === 0) continue

            // Decypharr ne gère pas les priorités : inutile d'insister, le débrideur fournit tout le torrent
            if (files.every((f: any) => f.priority === undefined)) {
                logger.debug('qbittorrent', `Sélection de fichier non gérée par ce client pour ${hash.slice(0, 8)}…`)
                return
            }

            if (fileIndex >= files.length) {
                throw new Error(`Fichier n° ${fileIndex} hors limites : le torrent contient ${files.length} fichiers`)
            }

            // Premier épisode choisi : tout désactiver sauf la cible ; sinon activer seulement la cible
            const isInitialState = files.every((f: any) => (f.priority ?? 1) > 0)

            const headers = { ...authH, 'Content-Type': 'application/x-www-form-urlencoded' }

            if (isInitialState) {
                const unwanted = files.map((_, i) => i).filter(i => i !== fileIndex)
                if (unwanted.length > 0) {
                    const body = new URLSearchParams({ hash, id: unwanted.join('|'), priority: '0' })
                    const r = await clientFetch(config, `${config.url}/api/v2/torrents/filePrio`, { method: 'POST', body, headers })
                    if (!r.ok) { logger.warn('qbittorrent', `Priorités non appliquées (HTTP ${r.status}), nouvel essai`); continue }
                }
            }

            const r2 = await clientFetch(config, `${config.url}/api/v2/torrents/filePrio`, {
                method: 'POST',
                body   : new URLSearchParams({ hash, id: String(fileIndex), priority: '1' }),
                headers,
            })
            if (!r2.ok) { logger.warn('qbittorrent', `Priorité du fichier cible non appliquée (HTTP ${r2.status}), nouvel essai`); continue }

            const verif = await clientFetch(config, `${config.url}/api/v2/torrents/files?hash=${hash}`, { headers: authH })
            if (verif.ok) {
                const verifiedFiles: any[] = await verif.json()
                const target = verifiedFiles[fileIndex]
                if (!target || (target.priority ?? 0) === 0) {
                    logger.warn('qbittorrent', `Fichier n° ${fileIndex} toujours à priorité 0 après application, nouvel essai`)
                    continue
                }
            }

            filesCache.delete(`${config.url}|${hash}`)
            logger.info('qbittorrent', `Fichier n° ${fileIndex} sélectionné pour ${hash.slice(0, 8)}…`)
            return
        } catch (err) {
            if (err instanceof Error && err.message.includes('hors limites')) throw err
        }
    }

    throw new Error(`Délai dépassé : métadonnées du torrent ${hash.slice(0, 8)}… toujours indisponibles`)
}

// ─── Réponse à l'ajout d'un torrent ───────────────────────────────────────────

type TorrentSource = { url: string } | { torrent: ArrayBuffer }

// Decypharr : « torrent not cached », ou « recently proven not cached » après un premier refus
const isNotCached = (res: Response, text: string) => !res.ok && /torrent_not_cached|not cached/i.test(text)

/** Vérifie la réponse à l'ajout ; un torrent absent du cache du débrideur est renvoyé si l'option est active. */
async function checkAdded(config: ClientConfig, res: Response, source: TorrentSource): Promise<void> {
    const text = await res.text()
    if (isQbAddSuccess(res, text)) return
    if (!isNotCached(res, text)) throw new Error(`qBittorrent a refusé le torrent : ${text}`)

    if (config.downloadUncached !== true && config.downloadUncached !== 'true') {
        throw new Error('Torrent absent du cache du débrideur : activez « Télécharger les torrents non mis en cache » dans les paramètres avancés du client')
    }
    await decypharrAddUncached(config, source)
    logger.info('qbittorrent', 'Torrent absent du cache : téléchargement par le débrideur demandé à Decypharr')
}

/** L'API qBittorrent de Decypharr n'a pas d'option pour les torrents non mis en cache, seule son API native l'a. */
async function decypharrAddUncached(config: ClientConfig, source: TorrentSource): Promise<void> {
    const form = new FormData()
    form.append('arr', String(config.category ?? ''))
    form.append('action', 'symlink')   // action par défaut de Decypharr
    form.append('downloadUncached', 'true')
    if ('url' in source) form.append('urls', source.url)
    else form.append('files', new Blob([source.torrent], { type: 'application/x-bittorrent' }), 'torrent.torrent')

    // L'API native n'accepte que le jeton API, que l'API qBittorrent accepte aussi comme mot de passe
    const token = String(config.apiKey || config.password || '')
    const res   = await clientFetch(config, `${String(config.url).replace(/\/+$/, '')}/api/add`, {
        method: 'POST', body: form,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (res.status === 401) throw new Error('Decypharr refuse la connexion à son API : renseignez son jeton API (Settings → Auth) dans « Clé API »')
    if (!res.ok) throw new Error(`Decypharr a refusé le torrent non mis en cache (HTTP ${res.status})`)

    // Une entrée par torrent, avec status « error » en cas d'échec
    const results = await res.json().catch(() => null)
    if (!Array.isArray(results) || results.length === 0) throw new Error('Réponse inattendue de Decypharr à l\'ajout du torrent non mis en cache')
    const failed = results.find((r: any) => r?.status === 'error')
    if (failed) throw new Error(`Decypharr a refusé le torrent non mis en cache : ${failed.error || 'erreur inconnue'}`)
}

// ─── Liste des torrents ───────────────────────────────────────────────────────
// qBittorrent traite les requêtes WebUI une par une : un appel /torrents/files par
// torrent à chaque list() bloquait les autres clients de l'API (Sonarr, Radarr…).
// Les fichiers sont mis en cache par torrent et relus seulement s'il a changé.

const FILES_FETCH_CONCURRENCY = 4

interface CachedFiles { sig: string; files: any[] }
const filesCache    = new Map<string, CachedFiles>()
const inflightLists = new Map<string, Promise<TorrentInfo[]>>()

// Inchangée si on modifie une priorité sur un torrent complet (cf. qbApplyFilePriority)
function filesSignature(t: any): string {
    return `${t.state}|${t.progress}|${t.size}|${t.amount_left ?? ''}`
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    let next = 0
    const worker = async () => {
        while (next < items.length) await fn(items[next++])
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

async function qbList(config: ClientConfig, category?: string): Promise<TorrentInfo[]> {
    const authH  = await qbAuth(config)
    const params = new URLSearchParams()
    if (category) params.set('category', category)
    const res = await clientFetch(config, `${config.url}/api/v2/torrents/info?${params}`, {
        headers: authH,
    })
    if (!res.ok) throw new Error(`Liste des torrents inaccessible (HTTP ${res.status})`)
    const data: any[] = await res.json()

    const cachePrefix = `${config.url}|`
    const fileMap     = new Map<string, any[]>()
    const stale: any[] = []
    for (const t of data) {
        const cached = filesCache.get(cachePrefix + t.hash)
        if (cached && cached.sig === filesSignature(t)) fileMap.set(t.hash, cached.files)
        else stale.push(t)
    }

    await mapLimit(stale, FILES_FETCH_CONCURRENCY, async (t: any) => {
        try {
            const r = await clientFetch(config, `${config.url}/api/v2/torrents/files?hash=${t.hash}`, {
                headers: authH,
            })
            if (!r.ok) return
            const files: any[] = await r.json()
            fileMap.set(t.hash, files)
            // Liste vide = métadonnées pas encore reçues : ne pas mettre en cache
            if (Array.isArray(files) && files.length > 0) {
                filesCache.set(cachePrefix + t.hash, { sig: filesSignature(t), files })
            }
        } catch {}
    })

    // Oublier les torrents retirés du client
    const seen = new Set(data.map(t => cachePrefix + t.hash))
    for (const k of filesCache.keys()) {
        if (k.startsWith(cachePrefix) && !seen.has(k)) filesCache.delete(k)
    }

    return data.map(t => {
        const fileInfo = fileMap.get(t.hash) ?? []
        return {
            hash      : t.hash,
            name      : t.name,
            state     : mapState(t.state),
            progress  : Math.round(t.progress * 100),
            size      : t.size,
            downloaded: t.downloaded,
            uploaded  : t.uploaded ?? 0,
            ratio     : Math.round((t.ratio ?? 0) * 100) / 100,
            speed     : t.dlspeed,
            upspeed   : t.upspeed ?? 0,
            eta       : t.eta ?? -1,
            save_path : t.save_path,
            category  : t.category ?? '',
            files     : fileInfo.length > 0
                ? fileInfo.map((f: any, i: number) => ({
                    index   : i,
                    name    : String(f.name ?? ''),
                    // Clients qui imitent qBittorrent sans progression par fichier (Decypharr) : celle du torrent
                    progress: typeof f.progress === 'number' ? f.progress : (t.progress ?? 0),   // 0–1
                    priority: f.priority ?? 1,
                }))
                : undefined,
        } satisfies TorrentInfo
    })
}

const QB: TorrentClientDriver = {
    definition: {
        id    : 'qbittorrent',
        label : 'qBittorrent',
        fields: [
            { key: 'url',      label: 'URL de la WebUI',  type: 'url',      placeholder: 'http://localhost:8080', required: true },
            { key: 'apiKey',   label: 'Clé API (qBittorrent 5.2 ou plus)', type: 'password', placeholder: 'qbt_xxxx…', required: false },
            { key: 'username', label: 'Nom d\'utilisateur', type: 'text',   placeholder: 'admin',                required: false },
            { key: 'password', label: 'Mot de passe',     type: 'password', placeholder: '••••••••',             required: false },
            { key: 'category', label: 'Catégorie',        type: 'text',     placeholder: 'fankai',               required: false, default: 'fankai' },
            { key: 'savePath',   label: 'Dossier de téléchargement', type: 'text', placeholder: '/downloads/fankai',  required: false },
            { key: 'remotePath', label: 'Dossier vu par le client',  type: 'text', placeholder: '/downloads',         required: false },
            { key: 'localPath',  label: 'Dossier vu par FanKarr',    type: 'text', placeholder: '/mnt/nas/downloads', required: false },
            { key: 'downloadUncached', label: 'Télécharger les torrents non mis en cache (Decypharr)', type: 'boolean', required: false },
            { key: 'ignoreCertificateErrors', label: 'Ignorer les erreurs de certificat SSL', type: 'boolean', required: false },
        ],
    },

    async test(config) {
        try {
            const authH = await qbAuth(config)
            const res = await clientFetch(config, `${config.url}/api/v2/app/version`, { headers: authH })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            logger.info('qbittorrent', `Test de connexion réussi sur ${config.url}`)
            return { ok: true, message: 'Connexion réussie' }
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Erreur inattendue, consultez les journaux'
            logger.warn('qbittorrent', `Échec du test de connexion sur ${config.url} : ${msg}`)
            return { ok: false, message: msg }
        }
    },

    async healthcheck(config) {
        try {
            const authH = await qbAuth(config)
            const res = await clientFetch(config, `${config.url}/api/v2/app/version`, {
                headers: authH,
            })
            if (!res.ok) return { online: false }
            const version = (await res.text()).trim()
            if (version.startsWith('<')) throw new Error('Réponse HTML reçue : clé API invalide ou non prise en charge par cette version de qBittorrent')
            logger.debug('qbittorrent', `Client en ligne (version ${version})`)
            return { online: true, version }
        } catch (err) {
            logger.debug('qbittorrent', `Client injoignable : ${err instanceof Error ? err.message : err}`)
            return { online: false }
        }
    },

    list(config, category) {
        // Appels simultanés (pages, import auto, RSS) : une seule requête en vol
        const key = `${config.url}|${category ?? ''}`
        const pending = inflightLists.get(key)
        if (pending) return pending
        const p = qbList(config, category).finally(() => inflightLists.delete(key))
        inflightLists.set(key, p)
        return p
    },

    async getFiles(config, hash) {
        const authH = await qbAuth(config)
        const res = await clientFetch(config, `${config.url}/api/v2/torrents/files?hash=${hash}`, {
            headers: authH,
        })
        if (!res.ok) return []
        const data: any[] = await res.json()
        // Pas de progression par fichier (Decypharr…) : inconnue plutôt que 0 %, sinon l'import ignore tout
        if (!data.some((f: any) => typeof f.progress === 'number')) return []
        return data.map((f: any, i: number) => ({
            index   : i,
            name    : String(f.name ?? ''),
            progress: f.progress,
            priority: f.priority ?? 1,
        }))
    },

    async add(config, url, options?: DownloadOptions) {
        const authH = await qbAuth(config)

        const hash = (options?.infohash?.toLowerCase() ?? null)
                  || url.match(/xt=urn:btih:([a-fA-F0-9]{40,})/i)?.[1]?.toLowerCase()
                  || options?.magnet?.match(/xt=urn:btih:([a-fA-F0-9]{40,})/i)?.[1]?.toLowerCase()
                  || null

        if (options?.file_index != null) {
            if (hash) {
                const exists = await qbTorrentExists(config, authH, hash)
                if (exists) {
                    logger.info('qbittorrent', `Torrent ${hash.slice(0, 8)}… déjà présent, sélection du fichier n° ${options.file_index}`)
                    qbApplyFilePriority(config, hash, options.file_index).catch(err =>
                        logger.warn('qbittorrent', `Priorité de fichier non appliquée : ${err instanceof Error ? err.message : err}`)
                    )
                    return
                }
            }

            // Hashes présents avant l'ajout, pour repérer le nouveau torrent si le hash est inconnu
            let knownHashes: Set<string> = new Set()
            if (!hash) {
                try {
                    const lr = await clientFetch(config, `${config.url}/api/v2/torrents/info`, { headers: authH })
                    if (lr.ok) knownHashes = new Set((await lr.json()).map((t: any) => String(t.hash).toLowerCase()))
                } catch {}
            }

            // .torrent récupéré par FanKarr : le client n'a pas forcément accès à Internet
            const isMagnet = url.startsWith('magnet:')
            let res: Response
            let source: TorrentSource = { url }

            if (isMagnet) {
                const params = new URLSearchParams()
                params.set('urls', url)
                if (config.category) params.set('category', String(config.category))
                if (config.savePath)  params.set('savepath', String(config.savePath))
                res = await clientFetch(config, `${config.url}/api/v2/torrents/add`, {
                    method: 'POST', body: params,
                    headers: { ...authH, 'Content-Type': 'application/x-www-form-urlencoded' },
                })
            } else {
                logger.debug('qbittorrent', `Téléchargement du fichier .torrent par FanKarr : ${url.slice(0, 120)}`)
                const torrentRes = await fetch(url, { headers: { 'User-Agent': 'FanKarr/1.0' } })
                if (!torrentRes.ok) throw new Error(`Impossible de télécharger le fichier .torrent (HTTP ${torrentRes.status}) : ${url}`)
                const torrentBytes = await torrentRes.arrayBuffer()
                source = { torrent: torrentBytes }
                const form = new FormData()
                if (config.category) form.append('category', String(config.category))
                if (config.savePath)  form.append('savepath', String(config.savePath))
                form.append('torrents', new Blob([torrentBytes], { type: 'application/x-bittorrent' }), 'torrent.torrent')
                res = await clientFetch(config, `${config.url}/api/v2/torrents/add`, { method: 'POST', body: form, headers: authH })
            }
            await checkAdded(config, res, source)

            if (hash) {
                logger.info('qbittorrent', `Torrent ajouté, fichier n° ${options.file_index} sélectionné dès réception des métadonnées`)
                qbApplyFilePriority(config, hash, options.file_index).catch(err =>
                    logger.warn('qbittorrent', `Priorité de fichier non appliquée : ${err instanceof Error ? err.message : err}`)
                )
            } else {
                logger.info('qbittorrent', `Torrent ajouté sans hash connu : recherche dans la liste (fichier n° ${options.file_index})`)
                const fileIndex = options.file_index
                ;(async () => {
                    for (let attempt = 0; attempt < 20; attempt++) {
                        await new Promise(r => setTimeout(r, 500))
                        try {
                            const ah = await qbAuth(config)
                            const lr = await clientFetch(config, `${config.url}/api/v2/torrents/info`, { headers: ah })
                            if (!lr.ok) continue
                            const newT = (await lr.json()).find((t: any) => !knownHashes.has(String(t.hash).toLowerCase()))
                            if (!newT) continue
                            const resolvedHash = String(newT.hash).toLowerCase()
                            logger.info('qbittorrent', `Hash résolu : ${resolvedHash.slice(0, 8)}…, sélection du fichier n° ${fileIndex}`)
                            await qbApplyFilePriority(config, resolvedHash, fileIndex)
                            return
                        } catch {}
                    }
                    logger.warn('qbittorrent', `Hash introuvable : impossible de sélectionner le fichier n° ${fileIndex}`)
                })().catch(() => {})
            }
            return
        }

        const params = new URLSearchParams()
        params.set('urls', url)
        if (config.category) params.set('category', String(config.category))
        if (config.savePath)  params.set('savepath', String(config.savePath))

        const res  = await clientFetch(config, `${config.url}/api/v2/torrents/add`, {
            method: 'POST', body: params,
            headers: { ...authH, 'Content-Type': 'application/x-www-form-urlencoded' },
        })
        await checkAdded(config, res, { url })
        logger.info('qbittorrent', `Torrent ajouté (catégorie : ${config.category ?? 'aucune'}${config.savePath ? `, dossier : ${config.savePath}` : ''})`)
    },

    async remove(config, hash, deleteFiles = false) {
        const authH = await qbAuth(config)
        const params = new URLSearchParams({ hashes: hash, deleteFiles: deleteFiles ? 'true' : 'false' })
        const res = await clientFetch(config, `${config.url}/api/v2/torrents/delete`, {
            method : 'POST',
            body   : params,
            headers: { ...authH, 'Content-Type': 'application/x-www-form-urlencoded' },
        })
        if (!res.ok) throw new Error(`Échec de la suppression (HTTP ${res.status})`)
        logger.info('qbittorrent', `Torrent ${hash.slice(0, 8)}… supprimé${deleteFiles ? ' (avec fichiers)' : ''}`)
    },
}

export default QB
