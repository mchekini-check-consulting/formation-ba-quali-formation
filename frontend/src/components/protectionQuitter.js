import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useBlocker } from 'react-router-dom'

// SCRUM-244 (RG8, RG47) : tant que `modifie` est vrai, quitter la page (« ← Retour », fil d'Ariane, menu) est
// suspendu (`bloqueur.state === 'blocked'` : afficher ConfirmerQuitter, puis bloqueur.reset() ou bloqueur.proceed())
// et la fermeture de l'onglet demande confirmation au navigateur. `autoriser()` laisse passer la navigation suivante
// (ex. retour automatique après une création enregistrée).
export function useProtectionQuitter(modifie) {
  const autorise = useRef(false)
  // État lu au moment de quitter, mis à jour dès l'affichage (useLayoutEffect) : juste après « Enregistrer », un clic
  // sur « ← Retour » n'est plus retenu par l'ancien état « modifié » (React Router ne met sa fonction à jour qu'après)
  const modifieActuel = useRef(modifie)
  useLayoutEffect(() => { modifieActuel.current = modifie }, [modifie])
  const bloquer = useCallback(({ currentLocation, nextLocation }) => modifieActuel.current && !autorise.current
    && currentLocation.pathname !== nextLocation.pathname, [])
  const bloqueur = useBlocker(bloquer)
  useEffect(() => {
    if (!modifie) return undefined
    const avant = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', avant)
    return () => window.removeEventListener('beforeunload', avant)
  }, [modifie])
  const autoriser = useCallback(() => { autorise.current = true }, [])
  return { bloqueur, autoriser }
}
