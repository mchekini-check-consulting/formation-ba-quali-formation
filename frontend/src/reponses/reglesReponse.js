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
// SCRUM-277 : « Remettre dans l'ordre » : la réponse est la liste des éléments affichés, dans l'ordre choisi ; sans
// déplacement, c'est l'ordre affiché (la question a donc toujours une réponse)
export const REMETTRE_EN_ORDRE = 'ordre_note'
export const ordreInitial = (question) => (question.options || []).map((_, i) => i)

// Réponse vide : rien choisi ni saisi ; auto-évaluation : un objectif sans niveau
export function estVide(question, valeur) {
  if (question.type === REMETTRE_EN_ORDRE) return false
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
    } else if (question.type === REMETTRE_EN_ORDRE) {
      resultat[k] = valeur || ordreInitial(question)
    } else if (!estVide(question, valeur)) {
      resultat[k] = valeur
    }
  }))
  return resultat
}

// SCRUM-277 : déplace l'élément à la place `de` d'un cran (`sens` -1 : monter, +1 : descendre)
export function deplacer(ordre, de, sens) {
  const vers = de + sens
  if (vers < 0 || vers >= ordre.length) return ordre
  const nouveau = [...ordre]
  ;[nouveau[de], nouveau[vers]] = [nouveau[vers], nouveau[de]]
  return nouveau
}

// SCRUM-277 : nombre à la française (« 13,5 »)
export const nombreFr = (n) => String(n).replace('.', ',')

// SCRUM-277 : « 14 / 20 · 70 % » ; sans question notée automatiquement : rien
// SCRUM-277 / 278 : pastille du palier (charte : verte, orange, rouge)
const COULEURS_PALIER = { ACQUIS: 'rq-palier-acquis', EN_COURS: 'rq-palier-en-cours', NON_ACQUIS: 'rq-palier-non-acquis' }
export const classePalier = (palier) => `rq-palier ${COULEURS_PALIER[palier] || ''}`.trim()

export function libelleScore({ score, total, pourcentage }) {
  if (pourcentage === null || pourcentage === undefined) return ''
  return `${nombreFr(score)} / ${nombreFr(total)} · ${pourcentage} %`
}

// « 03/12/2026 » depuis « 2026-12-03 »
export function dateFr(iso) {
  const [a, m, j] = String(iso || '').split('-')
  return a && m && j ? `${j}/${m}/${a}` : ''
}
