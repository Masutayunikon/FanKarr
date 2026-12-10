import fs   from 'fs'
import fsp  from 'fs/promises'
import path from 'path'

// Liens symboliques des clients debrid (Decypharr…) : le fichier réel est sur un montage rclone,
// le dossier des téléchargements ne contient qu'un lien vers lui.

/** Cible absolue du lien symbolique `p`, ou null si `p` n'en est pas un (ou n'existe pas). */
export function symlinkTarget(p: string): string | null {
    try {
        if (!fs.lstatSync(p).isSymbolicLink()) return null
        return path.resolve(path.dirname(p), fs.readlinkSync(p))
    } catch { return null }
}

/**
 * Entrée de dossier à traiter comme un fichier : fichier ordinaire, ou lien symbolique qui ne pointe pas
 * vers un dossier. Un lien cassé (montage rclone momentanément indisponible) compte comme un fichier.
 */
export function isFileEntry(entry: fs.Dirent, full: string): boolean {
    if (entry.isFile()) return true
    if (!entry.isSymbolicLink()) return false
    try { return !fs.statSync(full).isDirectory() } catch { return true }
}

/**
 * Source d'import utilisable : fichier ordinaire, ou lien symbolique vers un fichier. Un lien dont la cible
 * est inaccessible (montage rclone non monté dans le conteneur de FanKarr) compte aussi : les modes hardlink
 * et déplacement le recréent sans lire les données.
 */
export function isSourceFile(p: string): boolean {
    try { return fs.statSync(p).isFile() }
    catch { return symlinkTarget(p) !== null }
}

/** Le fichier existe, ou c'est un lien symbolique dont la cible est momentanément inaccessible. */
export function existsOrLink(p: string): boolean {
    if (fs.existsSync(p)) return true
    try { return fs.lstatSync(p).isSymbolicLink() } catch { return false }
}

/**
 * Modes hardlink et déplacement, source en lien symbolique : crée en `dest` un lien vers la même cible
 * au lieu de copier les données, puis en mode déplacement supprime l'ancien lien. Le mode copie copie
 * toujours les données : c'est ce qu'il demande.
 * Renvoie false si rien n'a été fait (pas un lien, mode copie, ou lien impossible à créer) : l'appelant
 * reprend alors son traitement habituel.
 */
export async function linkIfSymlink(
    src   : string,
    dest  : string,
    mode  : string,
    onFail?: (message: string) => void,
): Promise<boolean> {
    if (mode !== 'hardlink' && mode !== 'move') return false
    const target = symlinkTarget(src)
    if (!target) return false
    try {
        await fsp.symlink(target, dest)
    } catch (err: any) {
        // Lien déjà en place vers la même cible (import précédent pendant une coupure du montage)
        if (err?.code !== 'EEXIST' || symlinkTarget(dest) !== target) {
            onFail?.(`Lien symbolique impossible (${err?.message ?? err}), copie du fichier`)
            return false
        }
    }
    if (mode === 'move') await fsp.unlink(src).catch(() => {})
    return true
}
