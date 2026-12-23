import fs   from 'fs'
import path from 'path'
import { readSettings } from '../settings.js'
import { serieFolderName } from './serie-helpers.js'
import { isFileEntry } from './symlinks.js'

// Règles communes à tous les parcours de la médiathèque : ce que FanKarr peut lire, renommer ou supprimer.
// Le dossier des téléchargements peut se trouver dans la médiathèque (pour les hardlinks) et contenir
// les téléchargements d'autres outils (Sonarr, Radarr…) : il ne doit jamais être traité comme une série.

export interface LibraryLayout {
    mediaPath    : string
    completePath?: string
    serieNames?  : Set<string>   // Noms de dossier des séries du catalogue (serieFolderName)
}

const norm = (p: string) => {
    const r = path.resolve(p).replace(/[\\/]+$/, '')
    return process.platform === 'win32' ? r.toLowerCase() : r
}

/** Nom caché (« .torrents ») ou système (« @eaDir » de Synology, « @Recycle »…) */
export function isHiddenName(name: string): boolean {
    return name.startsWith('.') || name.startsWith('@')
}

/** child est parent ou se trouve dans parent */
export function isWithin(child: string, parent: string): boolean {
    if (!child || !parent) return false
    const c = norm(child), p = norm(parent)
    return c === p || c.startsWith(p + path.sep)
}

const hasComplete = (layout: LibraryLayout) => !!layout.completePath?.trim()

// Téléchargements exclus des parcours, sauf s'ils sont la médiathèque elle-même ou la contiennent
// (téléchargements /data, médiathèque /data/media) : tout serait alors exclu
const excludesComplete = (layout: LibraryLayout) =>
    hasComplete(layout) && !(layout.mediaPath && isWithin(layout.mediaPath, layout.completePath!))

// Une série dont le titre commence par un point reste un dossier série
const isSerieName = (layout: LibraryLayout, name: string) => !!layout.serieNames?.has(name)

/** Dossier à ne pas parcourir : téléchargements, dossiers cachés ou système */
export function isExcludedDir(dir: string, layout: LibraryLayout): boolean {
    if (excludesComplete(layout) && isWithin(dir, layout.completePath!)) return true
    const name = path.basename(dir)
    if (!isHiddenName(name)) return false
    const topLevel = norm(path.dirname(dir)) === norm(layout.mediaPath)
    return !(topLevel && isSerieName(layout, name))
}

/** Fichier rangé dans une zone exclue (téléchargements, dossier caché) : ne peut pas être un épisode importé */
export function isExcludedPath(file: string, layout: LibraryLayout): boolean {
    if (excludesComplete(layout) && isWithin(file, layout.completePath!)) return true
    if (!layout.mediaPath || !isWithin(file, layout.mediaPath)) return false
    const dirs = path.relative(layout.mediaPath, file).split(path.sep).slice(0, -1)
    return dirs.some((d, i) => isHiddenName(d) && !(i === 0 && isSerieName(layout, d)))
}

/** Dossier série (enfant direct de la médiathèque) que FanKarr peut renommer, fusionner ou supprimer */
export function isManagedSerieFolder(folder: string, layout: LibraryLayout): boolean {
    if (!layout.mediaPath || norm(path.dirname(folder)) !== norm(layout.mediaPath)) return false
    const name = path.basename(folder)
    if (isHiddenName(name) && !isSerieName(layout, name)) return false
    if (excludesComplete(layout) && (isWithin(folder, layout.completePath!) || isWithin(layout.completePath!, folder))) return false
    return true
}

/** Parcourt récursivement root en sautant les dossiers exclus et les fichiers cachés */
// HFS+ (macOS) et certains partages renvoient les noms accentués décomposés (NFD), le catalogue est
// composé (NFC). À n'utiliser que pour comparer : le chemin d'origine reste celui à ouvrir.
export const comparableName = (name: string): string => name.normalize('NFC')

export function walkLibrary(root: string, layout: LibraryLayout, onFile: (full: string, name: string) => void): void {
    const visit = (dir: string) => {
        let entries: fs.Dirent[]
        try { entries = fs.readdirSync(dir, { withFileTypes: true }) }
        catch { return }
        for (const entry of entries) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                if (!isExcludedDir(full, layout)) visit(full)
            } else if (isFileEntry(entry, full) && !entry.name.startsWith('.')) {
                onFile(full, entry.name)
            }
        }
    }
    visit(root)
}

/** Disposition actuelle de la médiathèque (réglages + noms de dossier des séries du catalogue) */
export function libraryLayout(seriesData: any[] = [], mediaPath = readSettings().mediaPath): LibraryLayout {
    return {
        mediaPath,
        completePath: readSettings().completePath,
        serieNames  : new Set(seriesData.map(sd => serieFolderName(sd?.title ?? sd?.show_title ?? '')).filter(Boolean)),
    }
}
