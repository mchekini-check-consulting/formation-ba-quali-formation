import { useEffect, useState } from 'react'
import { lire } from './serviceOrganisme'

// SCRUM-307 (RG9) : option « IA activée » de l'organisme (identite.ia_active de GET /organisme/parametres/), lue une
// seule fois puis gardée pour toute la page. Utilisé par les boutons IA (SCRUM-308 à 314) : cachés tant que la
// réponse n'est pas arrivée, si l'option est désactivée, et pour un compte qui n'est pas gestionnaire (403, RG-IA6).
let lecture = null

export function lireIaActive() {
  lecture ??= lire().then((d) => d?.identite?.ia_active === true, () => false)
  return lecture
}

// Tests : oublie la valeur lue
export function oublierIaActive() {
  lecture = null
}

export function useIaActive() {
  const [active, setActive] = useState(false)
  useEffect(() => {
    let encore = true
    lireIaActive().then((valeur) => { if (encore) setActive(valeur) })
    return () => { encore = false }
  }, [])
  return active
}
