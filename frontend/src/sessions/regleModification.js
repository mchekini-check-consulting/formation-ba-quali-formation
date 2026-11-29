// Règles du panneau « Modifier la session » (SCRUM-36) : celles de l'étape 1 de la création (SCRUM-166), plus une :
// pas moins de places que d'inscrits (le backend la vérifie aussi : 400 PLACES_INSUFFISANTES).
import { erreurServeur, verifierInformations } from './regles'

export const msgPlacesInscrits = (inscrits) =>
  `Le nombre de places ne peut pas être inférieur au nombre d'inscrits (${inscrits})`

export function verifierModification(s, inscrits) {
  const erreurs = verifierInformations(s)
  if (!erreurs.places && Number(s.places) < inscrits) erreurs.places = msgPlacesInscrits(inscrits)
  return erreurs
}

// Refus du serveur : champs du formulaire à signaler, ou message général
export function refusModification(e) {
  if (e.code === 'PLACES_INSUFFISANTES') return { champs: { places: e.message } }
  const refus = erreurServeur(e)
  return refus.champs ? { champs: refus.champs } : { message: refus.message }
}
