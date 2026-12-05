import { useEffect } from 'react'

// SCRUM-270 (RG-E29) : suivi en direct sans recharger la page : toutes les 5 secondes, seulement quand la feuille est
// en cours et que l'onglet du navigateur est visible (arrêt dès qu'il est caché, reprise quand il revient). `charger()`
// renvoie le suivi léger du serveur (statut, « x/y signés », lignes des apprenants), fusionné dans la feuille affichée.
export const INTERVALLE_SUIVI_MS = 5000

export function useSuiviDirect(charger, enCours, setFeuille) {
  useEffect(() => {
    if (!enCours) return undefined
    let minuterie = null
    const rafraichir = () => {
      charger().then((suivi) => setFeuille((f) => (f ? { ...f, ...suivi } : f))).catch(() => {})
    }
    const demarrer = () => {
      if (minuterie === null && document.visibilityState === 'visible') minuterie = setInterval(rafraichir, INTERVALLE_SUIVI_MS)
    }
    const arreter = () => {
      clearInterval(minuterie)
      minuterie = null
    }
    const changement = () => {
      if (document.visibilityState === 'visible') {
        rafraichir()
        demarrer()
      } else {
        arreter()
      }
    }
    demarrer()
    document.addEventListener('visibilitychange', changement)
    return () => {
      arreter()
      document.removeEventListener('visibilitychange', changement)
    }
  }, [charger, enCours, setFeuille])
}
