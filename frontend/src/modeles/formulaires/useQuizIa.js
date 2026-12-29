import { useState } from 'react'
import { aDesQuestions, garderQuestion, garderTout, questionsARelire } from './serviceQuizIa'

// SCRUM-311 : état de la génération dans la page Nouveau quiz : fenêtre, « Remplacer les questions actuelles ? », bandeau.
// `initiale` : formation choisie d'avance (« ✨ Préparer le quiz » de « Formation créée ✓ », état de navigation).
export function useQuizIa({ contenu, appliquer, initiale = null }) {
  const [fenetre, setFenetre] = useState(Boolean(initiale))
  const [aRemplacer, setARemplacer] = useState(null)
  const [origine, setOrigine] = useState(null)
  const remplir = ({ quiz, formation }) => {
    appliquer(quiz)
    setOrigine({ intitule: formation.intitule, nombre: questionsARelire(quiz) })
    setARemplacer(null)
  }
  const recevoir = (quiz, formation) => {
    setFenetre(false)
    if (aDesQuestions(contenu)) setARemplacer({ quiz, formation })
    else remplir({ quiz, formation })
  }
  return {
    fenetre, origine, aRemplacer, aRelire: questionsARelire(contenu) > 0,
    ouvrir: () => setFenetre(true), fermer: () => setFenetre(false), recevoir, remplacer: () => remplir(aRemplacer),
    annulerRemplacement: () => setARemplacer(null),
    garder: (position) => garderQuestion(contenu, position), toutGarder: () => garderTout(contenu), initiale,
  }
}

