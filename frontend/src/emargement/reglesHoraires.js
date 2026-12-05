// SCRUM-267 (RG-E50) : choix du lieu et contrôles de « Modifier horaires et lieu » (les mêmes que le serveur)
export const LIEUX = [
  { valeur: 'PRESENTIEL', libelle: 'En salle' },
  { valeur: 'DISTANCIEL', libelle: 'À distance' },
  { valeur: 'MIXTE', libelle: 'En salle ou à distance' },
]

export function erreursHoraires({ heure_debut: debut, heure_fin: fin, modalite, salle, lien_classe_virtuelle: lien }) {
  const erreurs = {}
  if (!debut) erreurs.heure_debut = 'Indiquez l’heure de début.'
  if (!fin) erreurs.heure_fin = 'Indiquez l’heure de fin.'
  else if (debut && fin <= debut) erreurs.heure_fin = 'L’heure de fin doit être après l’heure de début.'
  if (modalite !== 'DISTANCIEL' && !salle.trim()) erreurs.salle = 'Indiquez la salle et l’adresse.'
  if (modalite !== 'PRESENTIEL' && !lien.trim()) erreurs.lien = 'Indiquez le lien de la classe virtuelle.'
  return erreurs
}
