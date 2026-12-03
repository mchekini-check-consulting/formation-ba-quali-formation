// Bibliothèque « Créer un document » pour une formation (RG-M30) : choix de la fenêtre et modèles proposés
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
