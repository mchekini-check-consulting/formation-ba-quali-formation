import { FormulaireOrganisme } from './FormulaireOrganisme'

const BLOCS = [
  { titre: 'Annulation et abandon', texte: 'Ce qui s’applique si le client annule ou si le stagiaire abandonne.', champs: [
    { nom: 'delai_annulation', libelle: 'Délai d’annulation sans frais', exemple: 'ex. 10 jours ouvrés avant le début', max: 100 },
    { nom: 'montant_dedit', libelle: 'Montant du dédit', exemple: 'ex. 30 % du prix', max: 255 },
    { nom: 'conditions_abandon', libelle: 'Conditions en cas d’abandon', exemple: 'ex. seules les heures suivies sont facturées',
      large: true, max: 500 },
  ] },
  { titre: 'Litiges', texte: 'Obligatoire pour les clients particuliers : un médiateur de la consommation.', champs: [
    { nom: 'mediateur_consommation', libelle: 'Médiateur de la consommation', exemple: 'Nom et site du médiateur', max: 255 },
    { nom: 'ville_tribunal', libelle: 'Ville du tribunal compétent', max: 100 },
  ] },
]

// SCRUM-304 : rubrique « Conditions de vente » : reprises dans les CGV et les contrats de formation
export function CarteConditionsVente() {
  return <FormulaireOrganisme section="conditions_vente" blocs={BLOCS} />
}
