// Correspondance des chemins entre le client torrent et FanKarr (comme « Remote Path Mappings » de Sonarr/Radarr).
// Le client peut être sous Linux (/home/xxx/downloads) et FanKarr sous Windows (U:\) : séparateurs mixtes.

const stripTrailing = (p: string) => p.replace(/[\\/]+$/, '')

/** Dossier local Windows : lettre de lecteur (U:\) ou partage réseau (\\nas\partage) */
const isWindowsPath = (p: string) => /^[a-zA-Z]:/.test(p) || p.startsWith('\\\\') || p.includes('\\')

/**
 * Remplace le préfixe remotePath par localPath (ex. /downloads/x devient /mnt/nas/downloads/x).
 * Le préfixe doit correspondre à un dossier entier : /downloads ne correspond pas à /downloads2.
 */
export function remapSavePath(savePath: string, remotePath: string, localPath: string): string {
    if (!savePath || !remotePath.trim() || !localPath.trim()) return savePath
    const remote = stripTrailing(remotePath.trim())
    const local  = stripTrailing(localPath.trim())
    const saved  = stripTrailing(savePath)

    const sep = saved.charAt(remote.length)
    if (!saved.startsWith(remote) || (saved.length > remote.length && sep !== '/' && sep !== '\\')) return savePath

    let rest = saved.slice(remote.length)
    if (isWindowsPath(local)) rest = rest.replace(/\//g, '\\')
    if (rest) return local + rest

    // Dossier distant lui-même : garder la racine (« U: » seul désigne le dossier courant du lecteur U)
    if (/^[a-zA-Z]:$/.test(local)) return local + '\\'
    return local || '/'
}
