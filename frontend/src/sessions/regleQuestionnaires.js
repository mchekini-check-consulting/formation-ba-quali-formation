// SCRUM-172 : règles de l'onglet Questionnaires de la fiche session. Demande de la BA : plus de liste, la frise des
// envois (même principe que l'onglet Documents, limitée aux questionnaires) porte les réponses de chaque questionnaire.
import { corpsEnvoi, libelleElements, saisieDepuisEnvoi } from './regleEnvoi'
import { sansQuiz } from './regleQuiz'

// Envois qui contiennent au moins un questionnaire (aussi ceux programmés depuis l'onglet Documents), chacun réduit à
// ses questionnaires. SCRUM-278 : sans les quiz ni les envois de quiz (onglet Quiz seulement, décision BA)
export const estQuestionnaire = (element) => element.type === 'QUESTIONNAIRE' && !element.quiz
// SCRUM-202 : aussi les envois du plan type qui attendent leur questionnaire (« Questionnaire à choisir »)
const attendUnQuestionnaire = (e) => e.attente === 'QUESTIONNAIRE' && e.elements.length === 0
export const envoisAvecQuestionnaires = (envois) => sansQuiz(envois).filter((e) => e.elements.some(estQuestionnaire) || attendUnQuestionnaire(e))
  .map((e) => ({ ...e, elements: e.elements.filter(estQuestionnaire) }))
// Numéro (à partir de 1) dans l'envoi complet du n-ième questionnaire (SCRUM-278 : ou quiz, `retenu`) affiché
export function numeroDansEnvoi(envoi, numero, retenu = estQuestionnaire) {
  const cible = envoi.elements.filter(retenu)[numero - 1]
  return envoi.elements.indexOf(cible) + 1
}
const documentsDe = (envoi) => envoi.elements.filter((e) => !estQuestionnaire(e))
export const avecDocuments = (envoi) => documentsDe(envoi).length > 0
// Envoi mixte : « Cet envoi contient aussi : Convocation. » (confirmation « Envoyer », panneau « Modifier l'envoi »)
export const messageContientAussi = (envoi) => `Cet envoi contient aussi : ${libelleElements(documentsDe(envoi))}.`
export const MESSAGE_DOCUMENTS_LIES = 'La date, le mode et les destinataires s’appliquent aussi à ces documents.'
// Corbeille sur un envoi qui contient aussi des documents : seuls les questionnaires sont retirés (PUT de l'envoi)
// SCRUM-278 : `retenu` = estQuiz depuis l'onglet Quiz (seuls les quiz sont retirés)
export const corpsSansQuestionnaires = (envoi, retenu = estQuestionnaire) => {
  const saisie = saisieDepuisEnvoi(envoi)
  return corpsEnvoi({ ...saisie, elements: saisie.elements.filter((e) => !retenu(e)) })
}
export const questionAnnuler = (envoi, quizMixte = false) => {
  if (quizMixte) return 'Retirer les quiz de cet envoi ?' // SCRUM-278
  return avecDocuments(envoi) ? 'Retirer les questionnaires de cet envoi ?' : 'Supprimer cet envoi ?'
}
export const MESSAGE_RETIRES = 'Questionnaires retirés de l’envoi. Les documents seront envoyés comme prévu.'

// Questionnaire d'un envoi parti (`reponses` sur `attendus`, donnés par le serveur) : « 2 réponses sur 3 »
export const compteur = ({ reponses, attendus }) => `${reponses} réponse${reponses > 1 ? 's' : ''} sur ${attendus}`
// Pastille : orange « 1 en attente », verte « Toutes les réponses reçues »
export function pastilleReponses({ reponses, attendus }) {
  const attente = attendus - reponses
  return attente > 0 ? { texte: `${attente} en attente`, classe: 'oq-attente' }
    : { texte: 'Toutes les réponses reçues', classe: 'app-pastille-verte' }
}
