// Bibliothèque « Créer un document » pour une formation (RG-M30) : choix de la fenêtre et modèles proposés
import { lienModeleFormation, lienNouveauDocumentFormation, lienNouveauFormulaireFormation, lienNouvelleCopie } from './bibliotheque'
import { dossierFormation, formulairesDeLaFormation, listerFormulaires, listerModeles } from './serviceApi'

export const TYPES_ELEMENT = [
  { valeur: 'DOCUMENT', libelle: 'Document', aide: 'Contrat, règlement, convocation…', icone: 'doc', mot: 'document' },
  { valeur: 'QUESTIONNAIRE', libelle: 'Questionnaire', aide: 'Besoin, satisfaction, avis…', icone: 'questionnaire', mot: 'questionnaire' },
  { valeur: 'QUIZ', libelle: 'Quiz', aide: 'Évaluer les acquis', icone: 'quiz', mot: 'quiz' },
]
export const EXEMPLES = { DOCUMENT: 'Ex. Règlement intérieur', QUESTIONNAIRE: 'Ex. Questionnaire de satisfaction', QUIZ: 'Ex. Quiz de fin de module' }
export const MESSAGE_MODELE = 'Choisissez un modèle.'
export const motDuType = (type) => TYPES_ELEMENT.find((t) => t.valeur === type).mot
export const messageNom = (type) => `Donnez un nom au ${motDuType(type)}.`

// Modèles de la Bibliothèque du type choisi qui n'ont pas encore de version pour cette formation (RG16) :
// [{ valeur, nom }] ; valeur = type du document type, ou identifiant du questionnaire / quiz
export async function modelesLibres(formation, type) {
  if (type === 'DOCUMENT') {
    const [{ modeles }, { modeles: siens }] = await Promise.all([listerModeles(), dossierFormation(formation)])
    const pris = new Set(siens.filter((m) => m.origine !== 'CREE').map((m) => m.type))
    return modeles.filter((m) => !pris.has(m.type)).map((m) => ({ valeur: m.type, nom: m.nom }))
  }
  const [{ formulaires }, { formulaires: copies }] = await Promise.all([listerFormulaires(type), formulairesDeLaFormation(formation)])
  const pris = new Set(copies.map((c) => String(c.bibliotheque_id)))
  return formulaires.filter((f) => !pris.has(String(f.id))).map((f) => ({ valeur: String(f.id), nom: f.nom }))
}

// « Créer » : erreurs sous les champs ({ nom } ou { modele }), ou null si la saisie est complète
export function refusCreation({ depart, nom, modele, type }) {
  if (depart === 'ZERO' && !nom.trim()) return { nom: messageNom(type) }
  if (depart === 'BIBLIOTHEQUE' && !modele) return { modele: MESSAGE_MODELE }
  return null
}

// Page ouverte après « Créer » (rien n'est créé avant « Enregistrer », RG-M33) : { lien, etat }. À partir de la
// Bibliothèque : éditeur de la nouvelle version (= « Dupliquer ») ; à partir de zéro : brouillon avec le nom et la case
// « Ce document doit être signé » (`etat`)
export function destinationCreation({ formation, type, depart, modele, nom, signe }) {
  const document = type === 'DOCUMENT'
  if (depart === 'BIBLIOTHEQUE') {
    return { lien: document ? `${lienModeleFormation(formation.id, modele)}/nouveau` : lienNouvelleCopie(formation.id, modele), etat: null }
  }
  return {
    lien: document ? lienNouveauDocumentFormation(formation.id) : lienNouveauFormulaireFormation(formation.id, type),
    etat: { nom: nom.trim(), signe: document && signe, formation },
  }
}
