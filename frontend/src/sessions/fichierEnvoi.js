// SCRUM-202 : chargement de la Bibliothèque et import d'un fichier pour le fichier d'un envoi du plan type
import { dossierFormation, listerFormulaires, listerModeles } from '../modeles/serviceApi'
import { elementsBibliotheque, messageRefus, refusFichier } from './regleEnvoi'
import { copierFichierEnvoi, fichiersImportes, importerFichierEnvoi } from './serviceApi'

// Éléments de la Bibliothèque du centre (documents types, documents créés pour la formation, questionnaires)
// SCRUM-284 : aussi les quiz et les documents déjà importés (liste illisible : pas de documents importés)
export function chargerBibliotheque(session) {
  const documentsFormation = session.formation_id ? dossierFormation(session.formation_id) : Promise.resolve({ modeles: [] })
  const fichiers = Promise.resolve().then(() => fichiersImportes(session.id)).then((r) => r?.fichiers || []).catch(() => [])
  const quiz = Promise.resolve().then(() => listerFormulaires('QUIZ')).then((r) => (r?.formulaires || []).filter((f) => f.type === 'QUIZ'))
    .catch(() => [])
  return Promise.all([listerModeles(), listerFormulaires('QUESTIONNAIRE'), documentsFormation, quiz, fichiers])
    .then(([m, q, d, z, f]) => elementsBibliotheque(m.modeles, [...q.formulaires.filter((x) => x.type !== 'QUIZ'), ...z], d.modeles, f, d.formation))
}

// SCRUM-284 : un document importé choisi dans « Choisir dans mes modèles » est copié pour le nouvel envoi (l'original
// reste avec le sien) ; les autres éléments sont gardés tels quels
export const preparerElements = (session, elements) => Promise.all(elements.map((e) => (e.importe
  ? copierFichierEnvoi(session.id, e.reference).then((c) => ({ type: 'FICHIER', reference: String(c.id), nom: c.nom }))
  : e)))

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
