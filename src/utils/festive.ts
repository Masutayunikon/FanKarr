// Période des fêtes : du 1er décembre au 6 janvier inclus (heure locale)
export function isFestiveSeason(date: Date = new Date()): boolean {
    const month = date.getMonth()
    return month === 11 || (month === 0 && date.getDate() <= 6)
}
