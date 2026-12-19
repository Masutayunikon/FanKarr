import { Router } from 'express'
import { requireAdmin } from '../auth.js'
import { logger } from '../logger.js'
import {
    getDriver, getAvailableClients,
    listClients, addClient, removeClient, getClient,
    sanitizeClient, updateClient,
    type ClientConfig, type TorrentClientDriver,
} from '../torrent-clients/index.js'
import { localPathWarning } from '../lib/path-mapping.js'

const router = Router()

/** Connexion réussie mais dossier local inaccessible : signalé sans faire échouer le test */
async function testClient(driver: TorrentClientDriver, config: ClientConfig) {
    const result = await driver.test(config)
    // Même condition que dispatchList : la correspondance exige les deux dossiers
    const warning = result.ok && config.remotePath ? localPathWarning(config.localPath) : null
    if (warning) logger.warn('torrent-clients', `Correspondance de dossiers : ${warning}`)
    return warning ? { ...result, warning } : result
}

router.get('/torrent-clients/available', requireAdmin, (_req, res) => {
    res.json(getAvailableClients())
})

router.get('/torrent-clients', requireAdmin, (_req, res) => {
    res.json(listClients().map((c: any) => sanitizeClient(c)))
})

router.post('/torrent-clients', requireAdmin, (req, res) => {
    const { name, type, config } = req.body
    if (!name || !type || !config) { res.status(400).json({ error: 'Nom, type et réglages du client requis' }); return }
    if (!getDriver(type))          { res.status(400).json({ error: `Type de client inconnu : ${type}` }); return }
    res.json(sanitizeClient(addClient(name, type, config)))
})

router.delete('/torrent-clients/:uuid', requireAdmin, (req, res) => {
    const ok = removeClient(String(req.params.uuid))
    if (!ok) { res.status(404).json({ error: 'Client introuvable' }); return }
    res.json({ ok: true })
})

router.put('/torrent-clients/:uuid', requireAdmin, (req, res) => {
    const { name, type, config } = req.body
    if (!name || !type || !config) { res.status(400).json({ error: 'Nom, type et réglages du client requis' }); return }
    if (!getDriver(type))          { res.status(400).json({ error: `Type de client inconnu : ${type}` }); return }
    const oldClient = getClient(String(req.params.uuid))
    if (oldClient) {
        const driver = getDriver(type)
        if (driver) {
            for (const field of driver.definition.fields) {
                if (field.type === 'password' && config[field.key] === '••••••••') {
                    config[field.key] = oldClient.config[field.key]
                }
            }
        }
    }
    const updated = updateClient(String(req.params.uuid), name, type, config)
    if (!updated) { res.status(404).json({ error: 'Client introuvable' }); return }
    res.json(sanitizeClient(updated))
})

router.post('/torrent-clients/test-config', requireAdmin, async (req, res) => {
    const { type, config, uuid } = req.body
    if (!type || !config) { res.status(400).json({ error: 'Type et réglages du client requis' }); return }
    const driver = getDriver(type)
    if (!driver) { res.status(400).json({ error: `Type de client inconnu : ${type}` }); return }
    if (uuid) {
        const oldClient = getClient(uuid)
        if (oldClient) {
            for (const field of driver.definition.fields) {
                if (field.type === 'password' && config[field.key] === '••••••••') {
                    config[field.key] = oldClient.config[field.key]
                }
            }
        }
    }
    res.json(await testClient(driver, config))
})

router.post('/torrent-clients/:uuid/test', requireAdmin, async (req, res) => {
    const client = getClient(String(req.params.uuid))
    if (!client) { res.status(404).json({ error: 'Client introuvable' }); return }
    const driver = getDriver(client.type)
    if (!driver) { res.status(400).json({ error: 'Type de client non pris en charge' }); return }
    res.json(await testClient(driver, client.config))
})

router.get('/torrent-clients/:uuid/healthcheck', requireAdmin, async (req, res) => {
    const client = getClient(String(req.params.uuid))
    if (!client) { res.status(404).json({ error: 'Client introuvable' }); return }
    const driver = getDriver(client.type)
    if (!driver) { res.status(400).json({ error: 'Type de client non pris en charge' }); return }
    res.json(await driver.healthcheck(client.config))
})

export default router
