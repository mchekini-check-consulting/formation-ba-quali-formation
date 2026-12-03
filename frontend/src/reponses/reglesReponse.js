// SCRUM-204 : règles de la page de réponse (sans affichage) : clé d'une question, réponse vide, questions
// obligatoires sans réponse (critère 3 : contrôlées avant l'envoi, le serveur contrôle aussi).

export const cle = (s, q) => `${s}-${q}`

export const ECHELLES = {
  echelle_1_5: { de: 1, a: 5, min: 'Pas du tout satisfait', max: 'Très satisfait' },
  note_0_10: { de: 0, a: 10, min: 'Pas du tout', max: 'Certainement' },
}
export const NIVEAUX_OBJECTIFS = ['Je ne sais pas faire', 'J’ai des notions', 'Avec de l’aide', 'Je maîtrise']
export const CHOIX_UNIQUE = new Set(['choix_unique', 'choix_unique_note', 'vrai_faux_note', 'niveau_4'])
export const CHOIX_MULTIPLE = new Set(['choix_multiple', 'choix_multiple_note'])

// Réponse vide : rien choisi ni saisi ; auto-évaluation : un objectif sans niveau
export function estVide(question, valeur) {
  if (valeur === undefined || valeur === null || valeur === '') return true
  if (Array.isArray(valeur)) {
    if (question.type === 'auto_evaluation_objectifs') {
      return valeur.length < (question.objectifs || []).length || valeur.some((v) => v === undefined || v === null)
    }
    return valeur.length === 0
  }
  if (typeof valeur === 'string') return valeur.trim() === ''
  if (typeof valeur === 'object') return !valeur.reponse
  return false
}

// Clés des questions obligatoires sans réponse, dans l'ordre du questionnaire
export function questionsManquantes(sections, reponses) {
  return sections.flatMap((partie, s) => (partie.questions || [])
    .map((question, q) => [question, cle(s, q)])
    .filter(([question, k]) => question.obligatoire && estVide(question, reponses[k]))
    .map(([, k]) => k))
}

// Réponses à envoyer : les vides sont retirées (auto-évaluation : les niveaux non choisis valent null)
export function reponsesAEnvoyer(sections, reponses) {
  const resultat = {}
  sections.forEach((partie, s) => (partie.questions || []).forEach((question, q) => {
    const k = cle(s, q)
    const valeur = reponses[k]
    if (question.type === 'auto_evaluation_objectifs' && Array.isArray(valeur)) {
      if (valeur.some((v) => v !== undefined && v !== null)) {
        resultat[k] = (question.objectifs || []).map((_, i) => valeur[i] ?? null)
      }
    } else if (!estVide(question, valeur)) {
      resultat[k] = valeur
    }
  }))
  return resultat
}

// « 03/12/2026 » depuis « 2026-12-03 »
export function dateFr(iso) {
  const [a, m, j] = String(iso || '').split('-')
  return a && m && j ? `${j}/${m}/${a}` : ''
}
