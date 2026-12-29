// SCRUM-311 « Générer un quiz avec l'IA dans la Bibliothèque » : formations proposées dans la fenêtre IA, génération
// (POST /formulaires/ia/quiz/, rien n'est enregistré) et relecture des questions proposées (marquées `ia`).
import { apiBase } from '../../api'
import { ErreurMetier } from '../../formations/service'
import { MESSAGE_IA_INDISPONIBLE } from '../../formations/serviceIA'

export const NOMBRES_QUESTIONS = [5, 10, 15]
export const TYPES_QUESTIONS_IA = [['SIMPLES', 'Choix unique et vrai/faux'], ['TOUS_NOTES', 'Tous les types notés']]
export const MESSAGE_A_RELIRE = 'Relisez d’abord les questions marquées (ou « Tout garder »)'
export const MESSAGE_QUIZ_ENREGISTRE = 'Quiz enregistré dans Bibliothèque › Quiz'
export const MESSAGE_QUIZ_FORMATION = 'Quiz enregistré dans les documents de la formation' // SCRUM-312

async function appeler(chemin, options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('IA_INDISPONIBLE', MESSAGE_IA_INDISPONIBLE)
  }
  const json = await reponse.json().catch(() => null)
  if (reponse.status === 503) throw new ErreurMetier('IA_INDISPONIBLE', MESSAGE_IA_INDISPONIBLE)
  if (!reponse.ok) throw new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'Les formations n’ont pas pu être chargées. Réessayez.')
  return json
}

// Formations actives (hors archivées), avec leurs objectifs (dans l'ordre) et leurs séquences (lettres des objectifs)
export async function listerFormationsQuiz() {
  const formations = await appeler('/formations/')
  return formations.filter((f) => f.statut !== 'ARCHIVEE').map((f) => ({
    id: f.id, intitule: f.intitule, objectifs: (f.objectifs || []).map((o) => o.libelle),
    sequences: (f.sequences || []).map((s) => ({ id: s.id, titre: s.titre, objectifs: s.objectifs || [] })),
  }))
}

// -> { nom, introduction, sections } : le quiz proposé (questions marquées `ia`)
export const genererQuiz = ({ formation, type, sequences, nombre, types }) => appeler('/formulaires/ia/quiz/', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ formation, type, sequences: type === 'FIN_MODULE' ? sequences : [], nombre, types }),
})

// « Remplacer les questions actuelles ? » seulement si une question a déjà un texte
export const aDesQuestions = (contenu) => contenu.sections.some((s) => s.questions.some((q) => String(q.texte || '').trim()))
export const questionsARelire = (contenu) => contenu.sections.reduce((n, s) => n + s.questions.filter((q) => q.ia).length, 0)

// « ✓ Garder » une question (ou toutes : « Tout garder ») : elle devient une question normale du quiz
export function garderQuestion(contenu, { s, q }) {
  const sections = contenu.sections.map((section, i) => (i !== s ? section : {
    ...section, questions: section.questions.map((question, j) => (j === q ? sansMarque(question) : question)),
  }))
  return { ...contenu, sections }
}
export const garderTout = (contenu) => ({ ...contenu, sections: contenu.sections.map((s) => ({ ...s, questions: s.questions.map(sansMarque) })) })
// Une question proposée modifiée par le gestionnaire est gardée (chemin d'un texte du contenu)
export function garderSiModifiee(contenu, chemin) {
  const [racine, s, cle, q] = chemin
  return racine === 'sections' && cle === 'questions' && contenu.sections[s]?.questions[q]?.ia ? garderQuestion(contenu, { s, q }) : contenu
}
function sansMarque(question) {
  const reste = { ...question }
  delete reste.ia
  return reste
}
