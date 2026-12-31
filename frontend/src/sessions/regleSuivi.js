// SCRUM-285 « Suivre tous les envois de la session » : règles de l'onglet « Suivi des envois » (consultation seule)
import { attenteDe, enAttente, estBloque } from './reglePlanType'

// Étiquettes de type, dans l'ordre d'affichage (maquette 285_1 : Document, Questionnaire, Quiz)
const TYPES = {
  DOCUMENT: { cle: 'document', libelle: 'Document', icone: 'doc' },
  QUESTIONNAIRE: { cle: 'questionnaire', libelle: 'Questionnaire', icone: 'questionnaire' },
  QUIZ: { cle: 'quiz', libelle: 'Quiz', icone: 'quiz' },
  EMAIL: { cle: 'email', libelle: 'E-mail', icone: 'enveloppe' }, // e-mail « Annulation de la session »
  FACTURE: { cle: 'facture', libelle: 'Facture', icone: 'tarif' }, // SCRUM-290 : facture envoyée par e-mail
}
const ORDRE = ['DOCUMENT', 'QUESTIONNAIRE', 'QUIZ', 'FACTURE']

function typeElement(el) {
  if (el.type === 'FACTURE') return 'FACTURE'
  if (el.type !== 'QUESTIONNAIRE') return 'DOCUMENT' // document type, document de la formation ou fichier importé
  return el.quiz ? 'QUIZ' : 'QUESTIONNAIRE'
}

// Types d'un envoi (un envoi mixte existant : tous ses types) ; envoi du plan type qui attend son élément : le type attendu
export function typesEnvoi(envoi) {
  if (envoi.annulation_session) return [TYPES.EMAIL]
  const presents = new Set(envoi.elements.length ? envoi.elements.map(typeElement) : [attenteDe(envoi)])
  return ORDRE.filter((t) => presents.has(t)).map((t) => TYPES[t])
}

// Icône de la ligne : celle du premier type
export const iconeEnvoi = (envoi) => typesEnvoi(envoi)[0]?.icone || 'doc'

// Noms affichés : ceux des éléments ; envoi du plan type sans élément : son nom
export const nomsEnvoi = (envoi) => (envoi.elements.length ? envoi.elements.map((el) => el.nom) : [envoi.nom_plan || 'Envoi'])

// État (programmé, envoyé, en échec, annulé, bloqué). Session annulée : un envoi déjà parti reste « Envoyé » (décision BA) ;
// les autres sont annulés par l'application. Envoi qui attend son élément du plan type : il ne partira pas -> « Bloqué »
export function etatSuivi(envoi) {
  const { statut, echecs = 0 } = envoi
  if (statut === 'ANNULE') return { cle: 'annule', texte: 'Annulé' }
  if ((statut === 'ENVOYE' && echecs > 0) || statut === 'NON_ENVOYE') return { cle: 'echec', texte: 'En échec' }
  if (statut === 'ENVOYE') return { cle: 'envoye', texte: 'Envoyé' }
  if (enAttente(envoi) || estBloque(envoi)) return { cle: 'bloque', texte: 'Bloqué' }
  return { cle: 'programme', texte: 'Programmé' }
}

// Colonne « Mode » (maquette 285_1) : « Automatiquement » / « Manuellement »
export const modeSuivi = (mode) => (mode === 'AUTOMATIQUE' ? 'Automatiquement' : 'Manuellement')

// Envois suivis : tous ceux de la session (documents, questionnaires, quiz) ; l'e-mail « Annulation de la session »
// seulement s'il est parti (case « Prévenir par e-mail » cochée) : « Envoyé » ou « En échec » (décision BA)
const EMAIL_PARTI = new Set(['ENVOYE', 'NON_ENVOYE'])
export const envoisSuivis = (envois) => (envois ?? []).filter((e) => !e.annulation_session || EMAIL_PARTI.has(e.statut))
