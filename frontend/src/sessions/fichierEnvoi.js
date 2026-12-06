// SCRUM-202 : chargement de la Bibliothèque et import d'un fichier pour le fichier d'un envoi du plan type
import { dossierFormation, listerFormulaires, listerModeles } from '../modeles/serviceApi'
import { elementsBibliotheque, messageRefus, refusFichier } from './regleEnvoi'
import { importerFichierEnvoi } from './serviceApi'

// Éléments de la Bibliothèque du centre (documents types, documents créés pour la formation, questionnaires)
export function chargerBibliotheque(session) {
  const documentsFormation = session.formation_id ? dossierFormation(session.formation_id) : Promise.resolve({ modeles: [] })
  return Promise.all([listerModeles(), listerFormulaires('QUESTIONNAIRE'), documentsFormation])
    .then(([m, q, d]) => elementsBibliotheque(m.modeles, q.formulaires, d.modeles))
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
