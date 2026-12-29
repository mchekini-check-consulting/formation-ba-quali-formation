import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { aDesQuestions, garderQuestion, garderTout, MESSAGE_QUIZ_ENREGISTRE, MESSAGE_QUIZ_FORMATION, questionsARelire } from './serviceQuizIa'

// SCRUM-311 : état de la génération dans la page Nouveau quiz : fenêtre, « Remplacer les questions actuelles ? », bandeau.
// `actif` : nouveau quiz de la Bibliothèque ; formation choisie d'avance : « ✨ Préparer le quiz » de « Formation
// créée ✓ » (état de navigation `quizIa.formation`).
// SCRUM-312 : `enFormation` : nouveau quiz d'une formation, déjà proposé depuis « Créer un document »
// (état de navigation `quizPropose`) : bandeau et relecture, sans carte ni fenêtre IA.
export function useQuizIa({ contenu, appliquer, actif, enFormation = false }) {
  const location = useLocation()
  const initiale = actif ? location.state?.quizIa?.formation ?? null : null
  const [fenetre, setFenetre] = useState(Boolean(initiale))
  const [aRemplacer, setARemplacer] = useState(null)
  const [origine, setOrigine] = useState(() => (enFormation ? location.state?.quizPropose ?? null : null))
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
    actif, fenetre, origine, messageCree: (defaut) => messageQuizCree(origine, enFormation, defaut), aRemplacer, aRelire: questionsARelire(contenu) > 0,
    ouvrir: () => setFenetre(true), fermer: () => setFenetre(false), recevoir, remplacer: () => remplir(aRemplacer),
    annulerRemplacement: () => setARemplacer(null),
    garder: (position) => garderQuestion(contenu, position), toutGarder: () => garderTout(contenu), initiale,
  }
}

// Message après « Enregistrer » d'un quiz proposé par l'IA (Bibliothèque ou documents de la formation)
function messageQuizCree(origine, enFormation, defaut) {
  if (!origine) return defaut
  return enFormation ? MESSAGE_QUIZ_FORMATION : MESSAGE_QUIZ_ENREGISTRE
}
