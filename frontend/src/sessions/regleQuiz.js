// SCRUM-278 : règles de l'onglet Quiz de la fiche session (décisions BA) : les quiz ne s'envoient que depuis cet onglet,
// un envoi de quiz ne contient que des quiz et n'apparaît que dans sa frise (jamais dans celles des onglets Documents
// ou Questionnaires) ; les envois de quiz déjà faits depuis l'onglet Documents y sont aussi.
import { heureFr } from './regleEnvoi'
import { dateFr } from './serviceApi'
import { libelleScore } from '../reponses/reglesReponse'

// Élément d'envoi : `quiz` donné par le serveur (GET /sessions/<id>/envois/) ; élément de la Bibliothèque : `quiz` aussi
export const estQuiz = (element) => element.type === 'QUESTIONNAIRE' && Boolean(element.quiz)
export const contientQuiz = (envoi) => envoi.elements.some(estQuiz)
// (liste pas encore chargée : liste vide)
export const sansQuiz = (envois) => (envois ?? []).filter((e) => !contientQuiz(e))
// Envois qui contiennent un quiz, chacun réduit à ses quiz (envoi mixte d'avant la SCRUM-278)
export const envoisDeQuiz = (envois) => envois.filter(contientQuiz).map((e) => ({ ...e, elements: e.elements.filter(estQuiz) }))

// Quiz d'un envoi parti (`reponses` sur `attendus`) : « 2 passés sur 3 »
export const compteurQuiz = ({ reponses, attendus }) => `${reponses} passé${reponses > 1 ? 's' : ''} sur ${attendus}`
// Pastille : orange « 1 en attente », verte « Tous les quiz passés »
export function pastilleQuiz({ reponses, attendus }) {
  const attente = attendus - reponses
  return attente > 0 ? { texte: `${attente} en attente`, classe: 'oq-attente' }
    : { texte: 'Tous les quiz passés', classe: 'app-pastille-verte' }
}

// Fenêtre « Destinataires » : « Passé le 05/12/2026 à 17h42 · 14 / 20 · 70 % » ; sans réponse : « En attente »
export function etatQuiz({ repondu, resultat }) {
  if (!repondu) return 'En attente'
  const score = resultat ? libelleScore(resultat) : ''
  return `Passé le ${dateFr(repondu.date)} à ${heureFr(repondu.heure)}${score ? ` · ${score}` : ' · à corriger'}`
}
