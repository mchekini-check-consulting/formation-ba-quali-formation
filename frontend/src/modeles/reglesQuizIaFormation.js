import { useEffect, useState } from 'react'
import { useIaActive } from '../parametres/useIaActive'
import { lienNouveauFormulaireFormation } from './bibliotheque'
import { genererQuiz, listerFormationsQuiz } from './formulaires/serviceQuizIa'

// SCRUM-312 : règles de l'option « ✦ Avec l'IA » de « Créer un document » (Quiz seulement) : données de la formation,
// point de départ effectif et génération du quiz, ouvert dans l'éditeur du nouveau quiz de la formation.

export const DEPART_IA = 'IA'
export const MESSAGE_SEQUENCES = 'Cochez au moins une séquence du module.'

// Objectifs et séquences de la formation choisie (quiz seulement) ; `possible` : IA activée et au moins un objectif (RG5)
export function useQuizIaFormation(formation, type) {
  const iaActive = useIaActive()
  const [formations, setFormations] = useState(null)
  const quiz = type === 'QUIZ'
  useEffect(() => {
    if (!quiz || !iaActive || formations) return
    listerFormationsQuiz().then(setFormations).catch(() => setFormations([]))
  }, [quiz, iaActive, formations])
  const donnees = formations?.find((f) => String(f.id) === String(formation)) || null
  return { visible: quiz && iaActive, possible: quiz && iaActive && Boolean(donnees?.objectifs.length), formation: donnees }
}

// Point de départ effectif : l'IA seulement si elle est possible (sinon « À partir de zéro ») ; plus aucun modèle libre
// de la Bibliothèque : « À partir de zéro » (RG-M30)
export function departEffectif(choisi, ia, libres) {
  if (choisi === DEPART_IA && !ia.possible) return 'ZERO'
  if (choisi === 'BIBLIOTHEQUE' && libres?.length === 0) return 'ZERO'
  return choisi
}

export const REGLAGES_IA = { nombre: 5, moment: 'FIN_FORMATION', sequences: [] }

// RG4, RG6 : « ✨ Générer le quiz » -> { lien, etat } de l'éditeur du nouveau quiz de la formation, rempli avec le quiz
// proposé ; erreur (message) si les réglages sont incomplets ou si l'IA échoue
export async function genererQuizFormation(formation, { nombre, moment, sequences }) {
  if (moment === 'FIN_MODULE' && !sequences.length) throw new Error(MESSAGE_SEQUENCES)
  const quiz = await genererQuiz({ formation: formation.id, type: moment, sequences, nombre, types: 'SIMPLES' })
  const nombreQuestions = quiz.sections.reduce((n, s) => n + s.questions.length, 0)
  return {
    lien: lienNouveauFormulaireFormation(formation.id, 'QUIZ'),
    etat: { nom: quiz.nom, signe: false, formation: { id: formation.id, intitule: formation.intitule },
      quiz: { introduction: quiz.introduction, sections: quiz.sections }, quizPropose: { intitule: formation.intitule, nombre: nombreQuestions } },
  }
}
