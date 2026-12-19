import fs from 'fs'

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

/**
 * Avertissement si FanKarr n'accède pas au « Dossier vu par FanKarr » : l'import échouerait ensuite
 * (« fichier absent du disque ») sans que le test de connexion n'ait rien signalé.
 */
export function localPathWarning(localPath: unknown, platform: NodeJS.Platform = process.platform): string | null {
    const local = String(localPath ?? '').trim()
    if (!local) return null
    // « U: » seul désigne le dossier courant du lecteur
    const target = /^[a-zA-Z]:$/.test(local) ? local + '\\' : local
    if (platform !== 'win32' && isWindowsPath(local)) {
        return `FanKarr ne tourne pas sous Windows et ne peut pas lire « ${local} » : indiquez le chemin tel que FanKarr le voit (sous Docker, un volume monté dans le conteneur)`
    }
    try {
        fs.readdirSync(target)
        return null
    } catch {
        const hint = platform === 'win32' && /^[a-zA-Z]:/.test(local)
            ? ' Un lecteur réseau n\'est visible que de la session Windows qui l\'a connecté : essayez le chemin réseau (\\\\serveur\\partage)'
            : ''
        return `FanKarr n'accède pas au dossier « ${local} ».${hint}`
    }
}
