import { useCallback, useEffect, useRef } from 'react'
import { useBlocker } from 'react-router-dom'

// SCRUM-244 (RG8, RG47) : tant que `modifie` est vrai, quitter la page (« ← Retour », fil d'Ariane, menu) est
// suspendu (`bloqueur.state === 'blocked'` : afficher ConfirmerQuitter, puis bloqueur.reset() ou bloqueur.proceed())
// et la fermeture de l'onglet demande confirmation au navigateur. `autoriser()` laisse passer la navigation suivante
// (ex. retour automatique après une création enregistrée).
export function useProtectionQuitter(modifie) {
  const autorise = useRef(false)
  const bloqueur = useBlocker(({ currentLocation, nextLocation }) => modifie && !autorise.current
    && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (!modifie) return undefined
    const avant = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', avant)
    return () => window.removeEventListener('beforeunload', avant)
  }, [modifie])
  const autoriser = useCallback(() => { autorise.current = true }, [])
  return { bloqueur, autoriser }
}
