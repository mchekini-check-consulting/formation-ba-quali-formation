// SCRUM-202 : chargement de la Bibliothèque et import d'un fichier pour le fichier d'un envoi du plan type
import { dossierFormation, formulairesDeLaFormation, listerFormulaires, listerModeles } from '../modeles/serviceApi'
import { elementsBibliotheque, messageRefus, refusFichier } from './regleEnvoi'
import { importerFichierEnvoi } from './serviceApi'

// Éléments de la Bibliothèque du centre (documents types, documents créés pour la formation, questionnaires)
// SCRUM-284 : aussi les quiz, et les documents, questionnaires et quiz de la formation de la session
export function chargerBibliotheque(session) {
  const documentsFormation = session.formation_id ? dossierFormation(session.formation_id) : Promise.resolve({ modeles: [] })
  // SCRUM-284 : questionnaires et quiz propres à la formation de la session (liste illisible : aucun)
  const formulairesFormation = session.formation_id
    ? Promise.resolve().then(() => formulairesDeLaFormation(session.formation_id)).then((r) => r?.formulaires || []).catch(() => [])
    : Promise.resolve([])
  const quiz = Promise.resolve().then(() => listerFormulaires('QUIZ')).then((r) => (r?.formulaires || []).filter((f) => f.type === 'QUIZ'))
    .catch(() => [])
  return Promise.all([listerModeles(), listerFormulaires('QUESTIONNAIRE'), documentsFormation, quiz, formulairesFormation])
    .then(([m, q, d, z, ff]) => elementsBibliotheque(m.modeles, [...q.formulaires.filter((x) => x.type !== 'QUIZ'), ...z], d.modeles,
      d.formation, ff))
}

// Importe un fichier de l'ordinateur (format et taille contrôlés) -> élément « FICHIER » ; erreur : message à afficher
export async function importerUnFichier(session, fichier) {
  const motif = refusFichier(fichier)
  if (motif) throw new Error(messageRefus(fichier.name, motif))
  try {
    const cree = await importerFichierEnvoi(session.id, fichier)
    return { type: 'FICHIER', reference: String(cree.id), nom: cree.nom }
  } catch (e) {
    throw new Error(messageRefus(fichier.name, e.message))
  }
}
