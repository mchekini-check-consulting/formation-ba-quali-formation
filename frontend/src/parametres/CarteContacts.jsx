import { FormulaireOrganisme } from './FormulaireOrganisme'

const BLOCS = [
  { titre: 'Représentant légal', texte: 'Signe les conventions et les contrats.', champs: [
    { nom: 'representant_legal', libelle: 'Nom et prénom', requis: 'Le nom du représentant légal est obligatoire', max: 200 },
    { nom: 'fonction_representant', libelle: 'Fonction', exemple: 'ex. Gérant, Présidente', max: 100 },
  ] },
  { titre: 'Coordonnées du centre', texte: 'Affichées sur les documents envoyés.', champs: [
    { nom: 'email_contact', libelle: 'E-mail de contact', exemple: 'contact@…', max: 254 },
    { nom: 'telephone', libelle: 'Téléphone', max: 30 },
  ] },
  { titre: 'Référents', texte: 'Qualiopi demande de les indiquer aux stagiaires (indicateurs 26 et 1).', champs: [
    { nom: 'referent_handicap', libelle: 'Référent handicap', max: 200 },
    { nom: 'contact_stagiaires', libelle: 'Contact des stagiaires', exemple: 'Nom, e-mail ou téléphone', max: 254 },
    { nom: 'contact_assistance_technique', libelle: 'Assistance technique (formation à distance)', exemple: 'e-mail ou téléphone',
      large: true, max: 254 },
  ] },
]

// SCRUM-304 : rubrique « Contacts et référents » : représentant légal, coordonnées du centre et référents
export function CarteContacts() {
  return <FormulaireOrganisme section="contacts" blocs={BLOCS} />
}
