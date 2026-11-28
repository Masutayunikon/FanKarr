// Préfixes d'API réservés aux administrateurs (garde appliquée sur /api dans index.ts)
export const ADMIN_PREFIXES = [
    '/users', '/jellyfin', '/settings', '/torrent-clients',
    '/downloads', '/download', '/organize', '/import',
    '/system', '/nfo-updates', '/plex', '/rss-sync',
    '/torrent', '/manual-import', '/organized', '/organized-summary', '/organized-folders',
    '/rename-episode', '/rename-all', '/purge-nfo',
    '/logs', '/browse', '/browse-files', '/update', '/scan', '/debug',
]

// Express ignore la casse des routes : « /api/Users » atteint la route « /users ». La garde doit l'ignorer aussi.
export function isAdminPath(reqPath: string): boolean {
    const p = reqPath.toLowerCase()
    return ADMIN_PREFIXES.some(prefix => p === prefix || p.startsWith(prefix + '/'))
}
