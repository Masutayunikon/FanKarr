import fs   from 'fs'
import path from 'path'
import { isFileEntry, isSourceFile } from './symlinks.js'
import { comparableName } from './media-paths.js'

// Où trouver le fichier d'un épisode téléchargé : chaque client range les torrents à sa façon.

// Extensions retirées du nom du torrent pour en déduire un dossier (comme Decypharr : médias uniquement).
// « D.Gray-man Kaï (Fan-Kaï) » n'a pas d'extension : le point fait partie du titre.
const MEDIA_EXTS = new Set(['mkv', 'mp4', 'avi', 'm4v', 'mov', 'wmv', 'ts', 'm2ts', 'webm', 'flv', 'mpg', 'mpeg'])

export function stripMediaExt(name: string): string {
    const ext = path.extname(name)
    if (!ext || !MEDIA_EXTS.has(ext.slice(1).toLowerCase())) return name
    const base = name.slice(0, -ext.length)
    return base && base !== '.' ? base : name
}

export interface SourceQuery {
    savePath    : string
    completePath: string
    torrentName : string
    filename    : string          // Nom du fichier de l'épisode
    relPath?    : string | null   // Chemin dans le torrent, d'après le catalogue
}

/** Chemins possibles, du plus probable au moins probable */
export function sourceCandidates(q: SourceQuery): string[] {
    const roots   = [q.savePath, q.completePath].filter(Boolean)
    const folders = [...new Set([q.torrentName, stripMediaExt(q.torrentName), stripMediaExt(q.filename), q.filename])].filter(Boolean)
    const out: string[] = []
    for (const root of roots) {
        if (q.relPath) out.push(path.join(root, q.relPath))     // qBittorrent : arborescence du torrent
        out.push(path.join(root, q.filename))                    // fichier seul, sans dossier
        for (const f of folders) out.push(path.join(root, f, q.filename))   // dossier du torrent à plat (Decypharr)
    }
    return [...new Set(out)]
}

/**
 * Cherche le fichier par son nom dans les dossiers du torrent, quand l'arborescence ne correspond pas au
 * catalogue (client qui aplatit ou renomme les sous-dossiers). Profondeur limitée, casse ignorée.
 */
export function findByName(dirs: string[], filename: string, maxDepth = 4): string | null {
    const wanted = comparableName(filename).toLowerCase()
    const visit = (dir: string, depth: number): string | null => {
        let entries: fs.Dirent[]
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return null }
        for (const e of entries) {
            const full = path.join(dir, e.name)
            if (comparableName(e.name).toLowerCase() === wanted && isFileEntry(e, full)) return full
        }
        if (depth >= maxDepth) return null
        for (const e of entries) {
            if (e.isDirectory() && !e.name.startsWith('.')) {
                const found = visit(path.join(dir, e.name), depth + 1)
                if (found) return found
            }
        }
        return null
    }
    for (const dir of [...new Set(dirs)]) {
        const found = visit(dir, 1)
        if (found) return found
    }
    return null
}

/** Fichier source de l'épisode, ou null avec la liste des chemins essayés */
export function findSourceFile(q: SourceQuery): { src: string | null; tried: string[] } {
    const tried = sourceCandidates(q)
    for (const c of tried) if (isSourceFile(c)) return { src: c, tried }

    // Dossier propre au torrent uniquement : jamais tout le dossier des téléchargements
    const torrentDirs: string[] = []
    for (const root of [q.savePath, q.completePath].filter(Boolean)) {
        for (const f of new Set([q.torrentName, stripMediaExt(q.torrentName)])) {
            if (f) torrentDirs.push(path.join(root, f))
        }
    }
    const found = findByName(torrentDirs, q.filename)
    if (found) return { src: found, tried }
    return { src: null, tried: [...tried, ...torrentDirs.map(d => `${d}${path.sep}… (recherche par nom)`)] }
}
