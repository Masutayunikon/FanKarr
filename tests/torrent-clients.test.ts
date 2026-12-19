import fs   from 'fs'
import http from 'http'
import type { AddressInfo } from 'net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { dataDir, logs } = vi.hoisted(() => ({
    dataDir: `${process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'}/fankarr-clients-${process.pid}-${Date.now()}`,
    logs   : [] as string[],
}))
vi.mock('../server/config.js', () => ({ DATA_DIR: dataDir, BASE_DIR: dataDir }))
vi.mock('../server/logger.js', () => {
    const push = (_source: string, msg: string) => { logs.push(msg) }
    return { logger: { info: push, warn: push, error: push, debug: push } }
})

const clients = await import('../server/torrent-clients/index.js')
const deluge  = (await import('../server/torrent-clients/deluge.js')).default
const qbit    = (await import('../server/torrent-clients/qbittorrent.js')).default
clients.registerDriver(deluge)

type Handler = (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
const servers: http.Server[] = []
async function serve(handler: Handler): Promise<string> {
    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = []
        req.on('data', c => chunks.push(c))
        req.on('end', () => handler(req, Buffer.concat(chunks).toString('utf-8'), res))
    })
    servers.push(server)
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

beforeAll(() => { fs.mkdirSync(dataDir, { recursive: true }) })
beforeEach(() => { logs.length = 0 })
afterAll(() => {
    for (const s of servers) { s.closeAllConnections(); s.close() }
    fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('Deluge : label de la configuration', () => {
    const HASH   = 'eca4b22f00000000000000000000000000000000'
    const REMOTE = '/home/xxx/downloads/deluge/downloaded'
    const NAME   = '[Trafalgarwater] Hikaru no Go Henshū - 01 - À la Découverte du Go - 1080p.MULTI.x264.mkv'

    // Règles du plugin Label : minuscules, label inconnu refusé, label existant refusé à la création
    async function fakeDeluge(labels: string[], plugin = true) {
        const torrents: Record<string, any> = {
            ffff000000000000000000000000000000000000: { name: 'Dexter', state: 'Seeding', progress: 100, save_path: REMOTE, label: 'sonarr' },
        }
        const calls: string[] = []
        const url = await serve((req, body, res) => {
            if (req.url?.endsWith('.torrent')) { res.end('torrent'); return }
            const { method, params } = JSON.parse(body)
            calls.push(method)
            let result: any = null, error: any = null
            if (method === 'auth.login') { res.setHeader('set-cookie', '_session_id=abc; Path=/'); result = true }
            else if (method.startsWith('label.') && !plugin) error = { message: 'Unknown method', code: 2 }
            else if (method === 'label.get_labels') result = labels
            else if (method === 'label.add') {
                if (labels.includes(params[0])) error = { message: 'Label already exists', code: 4 }
                else labels.push(params[0].toLowerCase())
            }
            else if (method === 'label.set_torrent') {
                if (!labels.includes(params[1])) error = { message: 'Unknown Label', code: 4 }
                else torrents[params[0]].label = params[1]
            }
            else if (method === 'core.add_torrent_file') {
                torrents[HASH] = { name: NAME, state: 'Seeding', progress: 100, save_path: REMOTE, label: '' }
                result = HASH
            }
            else if (method === 'core.get_torrents_status') result = torrents
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ id: 1, result, error }))
        })
        return { url, labels, torrents, calls }
    }

    it('crée le label de la configuration puis l\'applique', async () => {
        const d = await fakeDeluge(['sonarr'])
        await deluge.add({ url: d.url, password: 'x', category: 'fankarr' }, `${d.url}/a.torrent`)
        expect(d.labels).toEqual(['sonarr', 'fankarr'])
        expect(d.torrents[HASH].label).toBe('fankarr')
    })

    it('label existant, saisi avec des majuscules : réutilisé, et le torrent est listé', async () => {
        const d = await fakeDeluge(['fankarr'])
        const config = { url: d.url, password: 'x', category: 'FanKarr' }
        await deluge.add(config, `${d.url}/a.torrent`)
        expect(d.calls).not.toContain('label.add')
        expect((await deluge.list(config, 'FanKarr')).map(t => t.name)).toEqual([NAME])
    })

    it('parcours complet : envoyé, étiqueté, listé, dossier traduit vers U:\\', async () => {
        const d = await fakeDeluge(['sonarr'])
        const { uuid } = clients.addClient('Deluge', 'deluge', { url: d.url, password: 'x', category: 'fankarr', remotePath: REMOTE, localPath: 'U:\\' })
        const sent = await clients.dispatchDownload(`${d.url}/a.torrent`, { infohash: HASH })
        expect(sent[0]?.ok).toBe(true)
        const list = await clients.dispatchList('fankai')
        expect(list).toHaveLength(1)
        expect(list[0]).toMatchObject({ hash: HASH, state: 'seeding', category: 'fankarr', save_path: 'U:\\' })
        clients.removeClient(uuid)
    })

    it('plugin Label absent : erreur journalisée, torrent envoyé par FanKarr listé quand même', async () => {
        const d = await fakeDeluge([], false)
        const config = { url: d.url, password: 'x', category: 'fankarr' }
        await deluge.add(config, `${d.url}/a.torrent`)
        expect(logs.some(l => l.includes('Label « fankarr » non appliqué') && l.includes('Unknown method'))).toBe(true)
        expect(await deluge.list(config, 'fankarr')).toHaveLength(0)
        expect((await deluge.list(config, 'fankarr', new Set([HASH]))).map(t => t.hash)).toEqual([HASH])
    })
})

describe('Decypharr : ajout et torrents non mis en cache', () => {
    const NOT_CACHED = { error: 'failed to process torrent: torrent not cached', code: 'torrent_not_cached', retryable: true, permanent: false }

    async function fakeDecypharr(cached: boolean, native: { status?: number; body?: unknown } = {}) {
        const nativeCalls: { auth?: string; body: string }[] = []
        const url = await serve((req, body, res) => {
            if (req.url?.endsWith('.torrent')) { res.end('contenu-torrent'); return }
            if (req.url === '/api/v2/torrents/add') {
                if (cached) { res.writeHead(200).end(); return }   // succès : 200 sans contenu
                res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify(NOT_CACHED))
                return
            }
            if (req.url?.startsWith('/api/v2/torrents/files')) { res.end(JSON.stringify([{ index: 0, name: 'ep.mkv', size: 1 }])); return }
            if (req.url === '/api/add') {
                nativeCalls.push({ auth: req.headers.authorization, body })
                res.writeHead(native.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(native.body ?? [{ status: 'started' }]))
                return
            }
            res.end('[]')
        })
        return { url, nativeCalls }
    }

    it('une réponse 200 sans contenu est un succès', async () => {
        const d = await fakeDecypharr(true)
        await expect(qbit.add({ url: d.url, apiKey: 'jeton', category: 'fankai' }, 'magnet:?xt=urn:btih:abc')).resolves.toBeUndefined()
        expect(d.nativeCalls).toHaveLength(0)
    })

    it('non mis en cache, option désactivée : message clair, aucun renvoi', async () => {
        const d = await fakeDecypharr(false)
        await expect(qbit.add({ url: d.url, apiKey: 'jeton' }, 'magnet:?xt=urn:btih:abc')).rejects.toThrow('absent du cache du débrideur')
        expect(d.nativeCalls).toHaveLength(0)
    })

    it('non mis en cache, option active : magnet renvoyé par l\'API native', async () => {
        const d = await fakeDecypharr(false)
        await qbit.add({ url: d.url, apiKey: 'jeton', category: 'fankai', downloadUncached: true }, 'magnet:?xt=urn:btih:abc')
        expect(d.nativeCalls).toHaveLength(1)
        expect(d.nativeCalls[0]!.auth).toBe('Bearer jeton')
        expect(d.nativeCalls[0]!.body).toMatch(/name="downloadUncached"\r\n\r\ntrue/)
        expect(d.nativeCalls[0]!.body).toMatch(/name="arr"\r\n\r\nfankai/)
        expect(d.nativeCalls[0]!.body).toContain('magnet:?xt=urn:btih:abc')
    })

    it('non mis en cache, épisode choisi : fichier .torrent renvoyé', async () => {
        const d = await fakeDecypharr(false)
        await qbit.add({ url: d.url, apiKey: 'jeton', downloadUncached: 'true' }, `${d.url}/pack.torrent`, { file_index: 0, infohash: 'a'.repeat(40) })
        expect(d.nativeCalls[0]!.body).toMatch(/name="files"; filename="torrent.torrent"/)
        expect(d.nativeCalls[0]!.body).toContain('contenu-torrent')
    })

    it('erreurs de l\'API native remontées', async () => {
        const config = { apiKey: 'jeton', downloadUncached: true }
        const unauthorized = await fakeDecypharr(false, { status: 401, body: { error: 'Authentication required' } })
        await expect(qbit.add({ ...config, url: unauthorized.url }, 'magnet:?xt=urn:btih:abc')).rejects.toThrow('jeton API')
        const refused = await fakeDecypharr(false, { body: [{ status: 'error', error: 'no slots' }] })
        await expect(qbit.add({ ...config, url: refused.url }, 'magnet:?xt=urn:btih:abc')).rejects.toThrow('no slots')
    })
})
