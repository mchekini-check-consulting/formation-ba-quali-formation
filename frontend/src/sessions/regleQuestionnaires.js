// SCRUM-172 : règles de l'onglet Questionnaires de la fiche session (réponses reçues, en lecture seule)
import { normaliser } from './regles'

export const REPONDU = 'REPONDU'
export const EN_ATTENTE = 'EN_ATTENTE'
export const STATUTS = [[REPONDU, 'Répondu'], [EN_ATTENTE, 'En attente']]

// Recherche par nom et filtres combinables (vides = tous) ; date de réception « du … au … » (AAAA-MM-JJ)
export const CRITERES_VIDES = {
  recherche: '', questionnaire: '', apprenant: '', formateur: '', entreprise: '', statut: '', du: '', au: '',
}
const FILTRES = ['questionnaire', 'apprenant', 'formateur', 'entreprise', 'statut']

export const filtreActif = (c) => Boolean(c.recherche.trim() || FILTRES.some((k) => c[k]) || c.du || c.au)
// Nombre de filtres appliqués (sur « Filtrer ») : la date de réception compte pour un
export const nombreFiltres = (c) => [...FILTRES.map((k) => c[k]), c.du || c.au].filter(Boolean).length

const dansPeriode = (recu, { du, au }) => {
  if (!du && !au) return true
  if (!recu) return false // « En attente » : pas de date de réception
  return (!du || recu.date >= du) && (!au || recu.date <= au)
}

// Lignes qui répondent à tous les critères
export function filtrerLignes(lignes, c) {
  const texte = normaliser(c.recherche.trim())
  return lignes.filter((l) => (!texte || normaliser(l.nom).includes(texte))
    && (!c.questionnaire || l.questionnaire === c.questionnaire)
    && (!c.apprenant || String(l.apprenant) === c.apprenant)
    && (!c.formateur || String(l.formateur) === c.formateur)
    && (!c.entreprise || String(l.entreprise?.id) === c.entreprise)
    && (!c.statut || l.statut === c.statut)
    && dansPeriode(l.recu, c))
}

const parNom = (a, b) => a.nom.localeCompare(b.nom, 'fr')
function distincts(lignes, cle, nom) {
  const vus = new Map()
  lignes.forEach((l) => { if (l[cle] != null && !vus.has(l[cle])) vus.set(l[cle], nom(l)) })
  return [...vus].map(([id, n]) => ({ id: String(id), nom: n })).sort(parNom)
}

// Choix de chaque liste : ceux des lignes de la session, par ordre alphabétique
export function choixDesFiltres(lignes) {
  const entreprises = new Map()
  lignes.forEach((l) => { if (l.entreprise) entreprises.set(String(l.entreprise.id), l.entreprise.nom) })
  return {
    questionnaires: [...new Set(lignes.map((l) => l.questionnaire))].sort((a, b) => a.localeCompare(b, 'fr')),
    apprenants: distincts(lignes, 'apprenant', (l) => l.nom),
    formateurs: distincts(lignes, 'formateur', (l) => l.nom),
    entreprises: [...entreprises].map(([id, nom]) => ({ id, nom })).sort(parNom),
  }
}

// « 2 réponses sur 3 » (toute la session)
export const compteur = ({ reponses, total }) => `${reponses} réponse${reponses > 1 ? 's' : ''} sur ${total}`

const jour = (iso) => iso.split('-').reverse().join('/')
// « reçu le 05/12/2026 à 17 h 42 »
export const texteRecu = (recu) => `reçu le ${jour(recu.date)} à ${recu.heure.replace(':', ' h ')}`
