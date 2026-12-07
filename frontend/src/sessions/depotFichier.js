// SCRUM-202 : glisser-déposer un fichier de l'ordinateur sur une ligne du plan type ou sur la carte d'un envoi
// « Document à ajouter » de la frise. La zone accepte le fichier dès son entrée (dragenter), pas seulement au survol :
// sinon, selon la norme HTML (Firefox), le navigateur envoie la suite à la page et ouvre le fichier. Zone inactive
// (ligne questionnaire, envoi complet) : curseur « interdit », sans mise en évidence.
import { useEffect, useRef, useState } from 'react'

// Seulement des fichiers de l'ordinateur (pas un texte ou un lien glissé)
export const avecFichier = (e) => Boolean(e.dataTransfer) && [...(e.dataTransfer.types || [])].includes('Files')

// `actif` : la zone accepte un fichier ; `onFichier(fichier)` au dépôt. Rend la mise en évidence et les gestionnaires
// à poser sur la zone.
export function useDepotFichier(actif, onFichier) {
  const [survol, setSurvol] = useState(false)
  const entrees = useRef(0) // entrées dans la zone et ses éléments : mise en évidence sans clignotement
  const accueillir = (e) => {
    if (!avecFichier(e)) return false
    e.preventDefault()
    e.dataTransfer.dropEffect = actif ? 'copy' : 'none'
    return actif
  }
  return {
    survol,
    gestionnaires: {
      onDragEnter: (e) => { if (accueillir(e)) { entrees.current += 1; setSurvol(true) } },
      onDragOver: accueillir,
      onDragLeave: () => {
        entrees.current = Math.max(0, entrees.current - 1)
        if (entrees.current === 0) setSurvol(false)
      },
      onDrop: (e) => {
        if (!avecFichier(e)) return
        e.preventDefault()
        entrees.current = 0
        setSurvol(false)
        const fichier = e.dataTransfer.files[0]
        if (actif && fichier) onFichier(fichier)
      },
    },
  }
}

// Tant que l'écran est affiché, un fichier glissé ailleurs que sur une zone de dépôt affiche le curseur « interdit »
// et n'est pas ouvert par le navigateur s'il est lâché (la page serait remplacée par le fichier)
export function useBloquerOuvertureFichier() {
  useEffect(() => {
    const garder = (e) => {
      if (!avecFichier(e) || e.defaultPrevented) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'none'
    }
    const lache = (e) => { if (avecFichier(e) && !e.defaultPrevented) e.preventDefault() }
    document.addEventListener('dragover', garder)
    document.addEventListener('drop', lache)
    return () => { document.removeEventListener('dragover', garder); document.removeEventListener('drop', lache) }
  }, [])
}
