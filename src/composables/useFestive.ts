import { computed, ref, watch } from 'vue'
import { isFestiveSeason } from '@/utils/festive'

const STORAGE_KEY = 'fankarr-festive'

// Activées par défaut ; le choix ne s'applique qu'à ce navigateur
const enabled = ref(localStorage.getItem(STORAGE_KEY) !== 'off')
watch(enabled, (val) => localStorage.setItem(STORAGE_KEY, val ? 'on' : 'off'))

const inSeason = isFestiveSeason()

export function useFestive() {
    return {
        enabled,
        inSeason,
        active: computed(() => enabled.value && inSeason),
    }
}
