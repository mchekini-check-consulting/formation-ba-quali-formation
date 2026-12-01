// SCRUM-170 : règles du panneau « Ajouter un envoi » (onglet Documents de la fiche session)
import { normaliser } from './regles'
import { dateFr } from './serviceApi'

export const HEURE_PAR_DEFAUT = '09:00'
export const MODES_ENVOI = [{ valeur: 'AUTOMATIQUE', libelle: 'Automatique' }, { valeur: 'RAPPEL', libelle: 'Me le rappeler' }]
export const CATEGORIES = [
  { valeur: 'ENTREPRISE', libelle: 'Entreprises' },
  { valeur: 'APPRENANT', libelle: 'Apprenants' },
  { valeur: 'FORMATEUR', libelle: 'Formateurs' },
]
export const TYPES_ELEMENT = { DOCUMENT: 'Document', QUESTIONNAIRE: 'Questionnaire' }

// Clé unique d'un élément ou d'un destinataire (ex. « DOCUMENT-CONVOCATION », « APPRENANT-12 »)
export const cleElement = (e) => `${e.type}-${e.reference}`
export const cleDestinataire = (d) => `${d.categorie}-${d.id}`

// Éléments de la Bibliothèque proposés à l'étape « Quoi ? » : documents types puis questionnaires (pas de quiz,
// décision BA) ; `modeles` : réponse de GET /modeles/, `formulaires` : réponse de GET /formulaires/?type=QUESTIONNAIRE
export function elementsBibliotheque(modeles, formulaires) {
  return [
    ...modeles.map((m) => ({ type: 'DOCUMENT', reference: m.type, nom: m.nom })),
    ...formulaires.map((f) => ({ type: 'QUESTIONNAIRE', reference: String(f.id), nom: f.nom })),
  ]
}

// Recherche sans accents ni majuscules, sans les éléments déjà choisis
export function filtrerElements(elements, recherche, choisis) {
  const dejaChoisis = new Set(choisis.map(cleElement))
  const r = normaliser(recherche.trim())
  return elements.filter((e) => !dejaChoisis.has(cleElement(e)) && (!r || normaliser(e.nom).includes(r)))
}

// Inscrits de la session, par catégorie : { categorie, id, nom, detail, email }. Entreprise : adresse donnée par le backend
// (interlocuteur d'abord, décision BA)
export function inscritsParCategorie({ entreprises, apprenants, formateurs }) {
  return {
    ENTREPRISE: entreprises.map((e) => ({ categorie: 'ENTREPRISE', id: e.id, nom: e.raison_sociale, email: e.email || '' })),
    APPRENANT: apprenants.map((a) => ({ categorie: 'APPRENANT', id: a.id, nom: `${a.prenom} ${a.nom}`, email: a.email || '' })),
    FORMATEUR: formateurs.map((f) => ({ categorie: 'FORMATEUR', id: f.id, nom: `${f.prenom} ${f.nom}`, email: f.email || '' })),
  }
}

export function filtrerInscrits(personnes, recherche) {
  const r = normaliser(recherche.trim())
  return r ? personnes.filter((p) => normaliser(p.nom).includes(r)) : personnes
}

// Message des destinataires sélectionnés sans adresse e-mail (même texte que le backend)
export function messageSansEmail(noms) {
  if (noms.length === 0) return null
  if (noms.length === 1) {
    return `1 destinataire n’a pas d’adresse e-mail : ${noms[0]}. Ajoutez son adresse ou décochez-le pour programmer l’envoi.`
  }
  return `${noms.length} destinataires n’ont pas d’adresse e-mail : ${noms.join(', ')}. `
    + 'Ajoutez leur adresse ou décochez-les pour programmer l’envoi.'
}

// ---- Étape « Quand ? » : suggestions calculées à partir des dates de la session (« AAAA-MM-JJ ») ----
const enDate = (iso) => new Date(`${iso}T00:00:00Z`)
const enIso = (d) => d.toISOString().slice(0, 10)
function plusJours(iso, n) {
  const d = enDate(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return enIso(d)
}
// Même jour du mois, ramené au dernier jour du mois s'il n'existe pas (31 mars - 1 mois -> 28 ou 29 février)
function plusMois(iso, n) {
  const d = enDate(iso)
  const jour = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + n)
  const dernier = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(jour, dernier))
  return enIso(d)
}

export function suggestionsDates({ date_debut: debut, date_fin: fin }) {
  return [
    { libelle: '1 mois avant', date: plusMois(debut, -1) },
    { libelle: '1 semaine avant', date: plusJours(debut, -7) },
    { libelle: 'Veille', date: plusJours(debut, -1) },
    { libelle: '1er jour', date: debut },
    { libelle: 'Dernier jour', date: fin },
    { libelle: '2 mois après', date: plusMois(fin, 2) },
  ]
}

// Étapes visibles : chacune s'affiche quand la précédente est remplie
export function etapesVisibles({ elements, destinataires, date, heure }) {
  const deux = elements.length > 0
  const trois = deux && destinataires.length > 0
  return { deux, trois, quatre: trois && Boolean(date) && Boolean(heure) }
}

// L'envoi peut être programmé : les 4 étapes remplies et aucun destinataire sans adresse e-mail
export const envoiComplet = ({ elements, destinataires, date, heure, mode }) =>
  elements.length > 0 && destinataires.length > 0 && Boolean(date) && Boolean(heure) && Boolean(mode)
  && destinataires.every((d) => d.email)

// Corps de POST /sessions/<id>/envois/
export const corpsEnvoi = ({ elements, destinataires, date, heure, mode }) => ({
  elements: elements.map(({ type, reference }) => ({ type, reference })),
  destinataires: destinataires.map(({ categorie, id }) => ({ categorie, id })),
  date, heure, mode,
})

// Message de confirmation (demande de la BA) : « "Convocation" programmé le 03/12/2026 à 09:00 (envoi automatique). »,
// « 2 éléments programmés le 08/12/2026 à 09:00 (rappel). »
const MODES_CONFIRMATION = { AUTOMATIQUE: 'envoi automatique', RAPPEL: 'rappel' }
export function messageProgramme({ elements, date, heure, mode }) {
  const quoi = elements.length === 1 ? `"${elements[0].nom}" programmé` : `${elements.length} éléments programmés`
  return `${quoi} le ${dateFr(date)} à ${heure} (${MODES_CONFIRMATION[mode]}).`
}

// En-tête du panneau : « BA - Quali_formation · du 26/11/2026 au 05/12/2026 »
export const sousTitreEnvoi = (session) =>
  `${session.formation_intitule} · du ${dateFr(session.date_debut)} au ${dateFr(session.date_fin)}`
