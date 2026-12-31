// SCRUM-172 : règles de l'onglet Questionnaires de la fiche session. Demande de la BA : plus de liste, la frise des
// envois (même principe que l'onglet Documents, limitée aux questionnaires) porte les réponses de chaque questionnaire.
import { corpsEnvoi, libelleElements, saisieDepuisEnvoi } from './regleEnvoi'
import { attenteDe, enAttente } from './reglePlanType'
import { estQuiz } from './regleQuiz'

// Envois qui contiennent au moins un questionnaire (aussi ceux programmés depuis l'onglet Documents), chacun réduit à
// ses questionnaires. SCRUM-278 : sans les quiz ni les envois de quiz (onglet Quiz seulement, décision BA)
export const estQuestionnaire = (element) => element.type === 'QUESTIONNAIRE' && !element.quiz
// SCRUM-202 : aussi les envois du plan type qui attendent leur questionnaire (« Questionnaire à choisir »)
// SCRUM-284 : envoi mixte existant (rien ne change en base) : chaque onglet n'en affiche que sa partie ; les lignes quiz
// du plan type (Test de positionnement, Évaluation des acquis) sont dans l'onglet Quiz
const attend = (e, attente) => enAttente(e) && attenteDe(e) === attente
// Envois d'un onglet (au moins un élément de son type, ou envoi du plan type qui attend ce type), réduits à ce type
const envoisDuType = (envois, retenu, attente, aussi = () => false) => (envois ?? [])
  .filter((e) => e.elements.some(retenu) || attend(e, attente) || aussi(e))
  .map((e) => ({ ...e, elements: e.elements.filter(retenu) }))
export const envoisAvecQuestionnaires = (envois) => envoisDuType(envois, estQuestionnaire, 'QUESTIONNAIRE')
// SCRUM-284 : onglet Documents : documents types, documents de la formation et fichiers importés (SCRUM-290 : pas les
// factures envoyées, visibles seulement dans « Suivi des envois »)
export const estDocument = (element) => element.type !== 'QUESTIONNAIRE' && element.type !== 'FACTURE'
// (aussi les envois sans élément qui n'attendent rien)
// L'e-mail « Annulation de la session » n'est pas un envoi de documents : seulement dans « Suivi des envois » (SCRUM-285)
export const envoisDeDocuments = (envois) => envoisDuType((envois ?? []).filter((e) => !e.annulation_session), estDocument, 'DOCUMENT',
  (e) => e.elements.length === 0 && !e.attente)
// Numéro (à partir de 1) dans l'envoi complet du n-ième questionnaire (SCRUM-278 : ou quiz, `retenu`) affiché
export function numeroDansEnvoi(envoi, numero, retenu = estQuestionnaire) {
  const cible = envoi.elements.filter(retenu)[numero - 1]
  return envoi.elements.indexOf(cible) + 1
}
// Éléments d'un envoi qui ne sont pas du type de l'onglet (`retenu`) : documents par défaut (onglet Questionnaires)
const autresQue = (envoi, retenu = estQuestionnaire) => envoi.elements.filter((e) => !retenu(e))
export const avecDocuments = (envoi) => autresQue(envoi).length > 0
// SCRUM-284 : mot qui désigne des éléments (« documents », « questionnaires », « quiz »)
export const motElements = (elements) => {
  if (elements.every(estDocument)) return 'documents'
  return elements.every(estQuiz) ? 'quiz' : 'questionnaires'
}
// Envoi mixte : « Cet envoi contient aussi : Convocation. » (confirmation « Envoyer », panneau « Modifier l'envoi »)
export const messageContientAussi = (envoi, retenu = estQuestionnaire) => `Cet envoi contient aussi : ${libelleElements(autresQue(envoi, retenu))}.`
export const messageElementsLies = (autres) => `La date, le mode et les destinataires s’appliquent aussi à ces ${motElements(autres)}.`
export const MESSAGE_DOCUMENTS_LIES = messageElementsLies([{ type: 'DOCUMENT' }])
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
// SCRUM-284 : corbeille d'un envoi mixte depuis un onglet : seuls les éléments de l'onglet (`retenus`) sont retirés
export const titreRetirer = (retenus) => `Retirer les ${motElements(retenus)} de cet envoi ?`
export function messageRetires(retenus, autres) {
  const mot = motElements(retenus)
  return `${mot.charAt(0).toUpperCase()}${mot.slice(1)} retirés de l’envoi. Les ${motElements(autres)} seront envoyés comme prévu.`
}
export const MESSAGE_RETIRES = messageRetires([{ type: 'QUESTIONNAIRE' }], [{ type: 'DOCUMENT' }])

// Questionnaire d'un envoi parti (`reponses` sur `attendus`, donnés par le serveur) : « 2 réponses sur 3 »
export const compteur = ({ reponses, attendus }) => `${reponses} réponse${reponses > 1 ? 's' : ''} sur ${attendus}`
// Pastille : orange « 1 en attente », verte « Toutes les réponses reçues »
export function pastilleReponses({ reponses, attendus }) {
  const attente = attendus - reponses
  return attente > 0 ? { texte: `${attente} en attente`, classe: 'oq-attente' }
    : { texte: 'Toutes les réponses reçues', classe: 'app-pastille-verte' }
}
