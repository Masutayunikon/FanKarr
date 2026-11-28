import fs   from 'fs'
import os   from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const settings = { mediaPath: '', completePath: '', autoUnimportMissing: false }
vi.mock('../server/settings.js', () => ({ readSettings: () => settings }))
vi.mock('../server/logger.js', () => ({ logger: { info() {}, warn() {}, error() {}, debug() {} } }))

const { scanMediaPath } = await import('../server/organize.js')

// Signalement : completePath dans la médiathèque, l'analyse enregistrait les fichiers du torrent comme
// épisodes importés, et le dossier de la série devenait « .torrents »
const TORRENT_FILE = 'One.Punch.Man.Henshu.S01E01.MULTI.1080p.mkv'
const seriesData = [{
    id: 1, title: 'One Punch Man Henshū',
    seasons: [{ season_number: 1, episodes: [{
        id: 11, episode_number: 1, formatted_name: 'OPM.S01E01',
        paths: [{ infohash: 'ABC', path: `One.Punch.Man.Henshu/${TORRENT_FILE}` }],
    }] }],
}]

let root: string, media: string, organizedPath: string
const read = () => JSON.parse(fs.readFileSync(organizedPath, 'utf-8'))

beforeAll(() => {
    root          = fs.mkdtempSync(path.join(os.tmpdir(), 'fankarr-scan-'))
    media         = path.join(root, 'tv')
    organizedPath = path.join(root, 'organized.json')
    for (const f of [`.torrents/fankai/${TORRENT_FILE}`, '.fankai/' + TORRENT_FILE, 'One Punch Man Henshū/Saison 1/OPM.S01E01.mkv']) {
        fs.mkdirSync(path.dirname(path.join(media, f)), { recursive: true })
        fs.writeFileSync(path.join(media, f), '')
    }
    Object.assign(settings, { mediaPath: media, completePath: path.join(media, '.torrents', 'fankai') })
})

afterAll(() => { fs.rmSync(root, { recursive: true, force: true }) })

describe('scanMediaPath', () => {
    it('n\'enregistre jamais un fichier du dossier des téléchargements ou d\'un dossier caché', async () => {
        fs.writeFileSync(organizedPath, '{}')
        await scanMediaPath(media, organizedPath, seriesData)
        expect(read().abc['11'].dest_path).toBe(path.join(media, 'One Punch Man Henshū', 'Saison 1', 'OPM.S01E01.mkv'))
    })

    it('remplace une ancienne entrée qui pointait vers les téléchargements par le vrai fichier', async () => {
        const bogus = path.join(media, '.torrents', 'fankai', TORRENT_FILE)
        fs.writeFileSync(organizedPath, JSON.stringify({ abc: { '11': { season: 1, episode: 1, episode_id: 11, dest_path: bogus, dest_filename: TORRENT_FILE } } }))
        const result = await scanMediaPath(media, organizedPath, seriesData)
        expect(result.found).toBe(1)
        expect(read().abc['11'].dest_path).toBe(path.join(media, 'One Punch Man Henshū', 'Saison 1', 'OPM.S01E01.mkv'))
    })
})
