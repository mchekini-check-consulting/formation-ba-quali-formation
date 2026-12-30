// SCRUM-313 « Page Agent IA » : GET /agent-ia/ (questionnaires prêts et en cours, dernière analyse, actions proposées,
// compteur du menu) et POST /agent-ia/analyser/ (même format). Réservé au gestionnaire (RG9).
import { apiBase } from '../api'
import { ErreurMetier } from '../formations/service'
import { MESSAGE_IA_INDISPONIBLE } from '../formations/serviceIA'

async function appeler(chemin, options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (reponse.status === 503) throw new ErreurMetier('IA_INDISPONIBLE', MESSAGE_IA_INDISPONIBLE)
  if (!reponse.ok) {
    const erreur = new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'L’Agent IA n’a pas pu être chargé. Réessayez.')
    erreur.statut = reponse.status
    throw erreur
  }
  return json
}

export const lireAgentIa = () => appeler('/agent-ia/')
export const analyserReponses = () => appeler('/agent-ia/analyser/', { method: 'POST' })

// SCRUM-314 : décisions sur une action proposée (une à la fois, pas de « Tout accepter »)
const envoyer = (chemin, donnees) => appeler(chemin, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(donnees),
})
export const lireResponsables = () => appeler('/agent-ia/responsables/')
export const accepterAction = (id, { responsable, echeance }) => envoyer(`/agent-ia/actions/${id}/accepter/`, { responsable, echeance })
export const ecarterAction = (id, motif) => envoyer(`/agent-ia/actions/${id}/ecarter/`, { motif })
export const MOTIFS_ECART = ['Déjà fait ou en cours', 'Pas prioritaire pour le moment', 'Pas pertinent']
export const MESSAGE_DECISION_ECHEC = 'La décision n’a pas pu être enregistrée, réessayez.'
export const MESSAGE_DEJA_DECIDEE = 'Cette action a déjà été décidée'

// Compteur violet du menu mis à jour sans recharger la page (Layout écoute cet événement)
export const EVENEMENT_COMPTEUR = 'agent-ia:compteur'
export function annoncerCompteur(compteur) {
  window.dispatchEvent(new CustomEvent(EVENEMENT_COMPTEUR, { detail: compteur }))
}
export const texteEnCoursPlan = (n) => (n ? `${n} action${n > 1 ? 's' : ''} en cours` : '')

export const ETAPES_ANALYSE = ['Lecture des réponses', 'Recherche des points forts et des points faibles', 'Propositions d’actions']
// RG4 : point de couleur de chaque constat (texte lu par le lecteur d'écran)
export const COULEURS_CONSTAT = {
  POINT_FORT: ['vert', 'Point fort'], A_AMELIORER: ['orange', 'À améliorer'], DEMANDE_CLIENT: ['bleu', 'Demande d’un client'],
  RECLAMATION: ['rouge', 'Réclamation'],
}
// Icône de chaque type de questionnaire
export const ICONES_TYPE = {
  'Satisfaction à chaud': 'apprenants', 'Satisfaction à froid': 'clock', "Avis de l'entreprise cliente": 'batiment',
  'Avis du formateur': 'personne', 'Avis du financeur': 'tarif', 'Formulaire de réclamation': 'questionnaire',
}

const jourMois = (iso) => { const [, m, j] = String(iso).split('-'); return `${j}/${m}` }
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
function jourEnLettres(iso) {
  const [, m, j] = String(iso).split('-').map(Number)
  return `${j} ${MOIS[m - 1]}`
}
export const virgule = (n, decimales = 1) => Number(n).toFixed(decimales).replace('.', ',')

// « Satisfaction à chaud · 10 au 12 déc. » ; réclamation : « Formulaire de réclamation · reçu le 21/12 »
export function detailQuestionnaire(q) {
  if (q.reclamation) return `${q.type} · reçu le ${jourMois(q.date_reception)}`
  const { debut, fin } = q.session
  const dates = debut === fin ? jourEnLettres(debut) : `${Number(debut.slice(8))} au ${jourEnLettres(fin)}`
  return `${q.type} · ${dates}`
}
export const nombreReponses = (q) => (q.reclamation ? '1 réclamation' : `${q.nb_reponses} réponse${q.nb_reponses > 1 ? 's' : ''}`)
export const texteEnCours = (q) => `Réponses en cours (${q.recues} / ${q.envoyees})${q.prochaine_relance ? ` · relance automatique le ${jourMois(q.prochaine_relance)}` : ''}`

// « aujourd'hui » ou « le jj/mm » (statut de l'en-tête et ligne de la carte)
export const quand = (iso, aujourdhui) => (iso === aujourdhui ? 'aujourd’hui' : `le ${jourMois(iso)}`)

// « ↗ +0,3 en 3 mois » / « ↘ −0,2 en 3 mois » ; rien sans évolution
export function evolution(valeur) {
  if (valeur === null || valeur === undefined) return null
  const n = Number(valeur)
  return n >= 0 ? { texte: `↗ +${virgule(n)} en 3 mois`, hausse: true } : { texte: `↘ −${virgule(-n)} en 3 mois`, hausse: false }
}

export function resumeAnalyse(a, aujourdhui) {
  const reclamations = a.nb_reclamations ? ` et ${a.nb_reclamations} réclamation${a.nb_reclamations > 1 ? 's' : ''}` : ''
  return `${a.nb_reponses} réponse${a.nb_reponses > 1 ? 's' : ''}${reclamations} analysée${a.nb_reponses + a.nb_reclamations > 1 ? 's' : ''} · ${quand(a.date, aujourdhui)}`
}
