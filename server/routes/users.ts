import { Router } from 'express'
import { requireAdmin } from '../auth.js'
import {
    readUsers, createUser, updateUser, deleteUser,
    regenerateApiToken, safeUser,
} from '../users.js'

const router = Router()

const UNEXPECTED_ERROR = 'Erreur inattendue, consultez les journaux'

// Le dernier administrateur ne peut être ni rétrogradé ni supprimé : l'instance deviendrait ingérable
function isLastAdmin(id: string): boolean {
    const admins = readUsers().filter(u => u.role === 'admin')
    return admins.length === 1 && admins[0].id === id
}

router.get('/users', requireAdmin, (_req, res) => {
    res.json(readUsers().map(safeUser))
})

router.post('/users', requireAdmin, (req, res) => {
    const { username, password, role } = req.body ?? {}
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
        res.status(400).json({ error: 'Nom d\'utilisateur et mot de passe requis' }); return
    }
    if (password.length < 6) {
        res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères' }); return
    }
    try {
        const user = createUser(username.trim(), password, role === 'admin' ? 'admin' : 'user')
        res.json(safeUser(user))
    } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : UNEXPECTED_ERROR })
    }
})

router.patch('/users/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id)
    const { username, password, role } = req.body ?? {}
    if (username !== undefined && (typeof username !== 'string' || !username.trim())) {
        res.status(400).json({ error: 'Nom d\'utilisateur invalide' }); return
    }
    if (password !== undefined && (typeof password !== 'string' || password.length < 6)) {
        res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères' }); return
    }
    if (role !== undefined && role !== 'admin' && role !== 'user') {
        res.status(400).json({ error: 'Rôle invalide' }); return
    }
    if (role === 'user' && isLastAdmin(id)) {
        res.status(400).json({ error: 'Impossible de retirer le rôle administrateur au dernier administrateur' }); return
    }
    try {
        const user = updateUser(id, { username: username?.trim(), password, role })
        res.json(safeUser(user))
    } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : UNEXPECTED_ERROR })
    }
})

router.delete('/users/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id)
    if (req.user?.id === id) {
        res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte' }); return
    }
    if (isLastAdmin(id)) {
        res.status(400).json({ error: 'Impossible de supprimer le dernier administrateur' }); return
    }
    try {
        deleteUser(id)
        res.json({ success: true })
    } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : UNEXPECTED_ERROR })
    }
})

router.post('/users/:id/regenerate-token', requireAdmin, (req, res) => {
    try {
        const token = regenerateApiToken(String(req.params.id))
        res.json({ apiToken: token })
    } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : UNEXPECTED_ERROR })
    }
})

export default router
