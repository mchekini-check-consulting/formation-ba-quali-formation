// SCRUM-168 : règles d'affichage de la fiche d'une session (onglets et textes de l'en-tête)
import { normaliser } from './regles'
import { pluriel } from '../formations/catalogue'
import { dateFr, MODALITES } from './serviceApi'

// Onglets de la fiche, dans l'ordre des maquettes ; `nombre` : nombre affiché dans la pastille
export const ONGLETS_FICHE = [
  { cle: 'apercu', titre: 'Aperçu' },
  { cle: 'apprenants', titre: 'Apprenants', nombre: (s) => s.nombre_apprenants },
  { cle: 'formateurs', titre: 'Formateurs', nombre: (s) => s.nombre_formateurs },
  { cle: 'entreprises', titre: 'Entreprises', nombre: (s) => s.nombre_entreprises },
  { cle: 'planning', titre: 'Planning', nombre: (s) => `${s.nombre_jours} j` },
  { cle: 'documents', titre: 'Documents' },
  { cle: 'questionnaires', titre: 'Questionnaires' },
  { cle: 'quiz', titre: 'Quiz' },
  { cle: 'suivi-envois', titre: 'Suivi des envois' },
]

// « Du 03/12/2026 au 05/12/2026 · Présentiel · Lyon » ; « … · Distanciel » pour une session à distance
export function datesEtLieu(s) {
  const lieu = s.modalite === 'DISTANCIEL' ? null : s.lieu
  return [`Du ${dateFr(s.date_debut)} au ${dateFr(s.date_fin)}`, MODALITES[s.modalite] || s.modalite, lieu]
    .filter(Boolean).join(' · ')
}

// « 3 / 8 inscrits », « Formateur : Nadia Haddad », « Atelier Leroy, Société Durand ». Aucune entreprise : rien n'est
// affiché à la place (choix de la BA, à la place du « — » prévu au CA3)
export function resumeParticipants(s) {
  const inscrits = s.nombre_places
    ? `${s.nombre_apprenants} / ${s.nombre_places} inscrits`
    : `${s.nombre_apprenants} ${pluriel(s.nombre_apprenants, 'inscrit')}`
  const noms = s.formateurs.map((f) => `${f.prenom} ${f.nom}`).join(', ') || '—'
  return [inscrits, `${pluriel(s.formateurs.length, 'Formateur')} : ${noms}`, s.entreprises.join(', ')].filter(Boolean)
}

// ---- Onglet Apprenants (SCRUM-179) ----
const LIBELLES_STATUT = {
  SALARIE: 'Salarié', DEMANDEUR_EMPLOI: 'Demandeur d’emploi', INDEPENDANT: 'Indépendant', PARTICULIER: 'Particulier',
}

// Places restantes ; null pour une session sans nombre de places (pas de limite)
export const placesRestantes = ({ nombre_places: places, apprenants }) =>
  (places ? Math.max(places - apprenants.length, 0) : null)

// « 3 / 8 · 5 places restantes » ; « 3 inscrits » sans nombre de places
export function resumePlaces(donnees) {
  const n = donnees.apprenants.length
  const restantes = placesRestantes(donnees)
  if (restantes === null) return `${n} ${pluriel(n, 'inscrit')}`
  return `${n} / ${donnees.nombre_places} · ${restantes} ${pluriel(restantes, 'place restante', 'places restantes')}`
}

// Colonne « Inscrit via » : l'entreprise et « Salarié · poste », sinon « Individuel » et le statut
export function inscritVia(a) {
  const statut = LIBELLES_STATUT[a.statut] || ''
  if (a.entreprise) return { titre: a.entreprise, detail: [statut, a.poste].filter(Boolean).join(' · ') }
  return { titre: 'Individuel', detail: statut }
}

// ---- Panneau « Ajouter des apprenants » (SCRUM-179, maquettes 04 à 06) ----
// « Société Durand · Salarié · e-mail » ; « Individuel · Demandeur d’emploi · e-mail » ; « Individuel · e-mail »
export const detailApprenant = (p) =>
  [p.entreprise || 'Individuel', LIBELLES_STATUT[p.statut], p.email].filter(Boolean).join(' · ')

// Filtre au fil de la saisie, sans appel serveur : prénom, nom et entreprise, sans tenir compte des accents ni de la casse
export function filtrerApprenants(personnes, recherche) {
  const r = normaliser(recherche.trim())
  if (!r) return personnes
  return personnes.filter((p) => [p.prenom, p.nom, `${p.prenom} ${p.nom}`, p.entreprise].some((t) => normaliser(t).includes(r)))
}

// ---- Onglet Formateurs (SCRUM-180) ----
const STATUTS_FORMATEUR = { SALARIE: 'Salarié', SOUS_TRAITANT: 'Sous-traitant' }
const jourMoisFr = (iso) => dateFr(iso).slice(0, 5)

// Colonne « Intervient », d'après les dates de la session : « 3 jours » et « du 03/12 au 05/12/2026 » ;
// une session d'un jour : « 1 jour » et « le 10/12/2026 »
export function intervient({ date_debut: debut, date_fin: fin, nombre_jours: n }) {
  return {
    duree: `${n} ${n > 1 ? 'jours' : 'jour'}`,
    dates: debut === fin ? `le ${dateFr(debut)}` : `du ${jourMoisFr(debut)} au ${dateFr(fin)}`,
  }
}

// Panneau « Ajouter des formateurs » (maquettes 02 et 03) : « Salarié · e-mail », « Sous-traitant · NDA 11 75 12345 75 ·
// e-mail » (sous-traitant avec un numéro), l'e-mail seul sans statut
const ndaFr = (n) => n.replace(/^(\d{2})(\d{2})(\d{5})(\d{2})$/, '$1 $2 $3 $4')
export const detailFormateur = (p) => [
  STATUTS_FORMATEUR[p.statut], p.statut === 'SOUS_TRAITANT' && p.numero_nda ? `NDA ${ndaFr(p.numero_nda)}` : '', p.email,
].filter(Boolean).join(' · ')

// Recherche au fil de la saisie, sans appel serveur : prénom, nom et statut, sans accents ni casse
export function filtrerFormateurs(personnes, recherche) {
  const r = normaliser(recherche.trim())
  if (!r) return personnes
  return personnes.filter((p) => [p.prenom, p.nom, `${p.prenom} ${p.nom}`, STATUTS_FORMATEUR[p.statut]].some((t) => normaliser(t).includes(r)))
}

// ---- Onglet Entreprises (SCRUM-181) ----
// « AL » pour « Atelier Leroy », « SD » pour « Société Durand » ; une seule lettre pour un seul mot
export const initialesEntreprise = (raison) =>
  raison.split(/\s+/).filter(Boolean).slice(0, 2).map((m) => m[0]).join('').toUpperCase()
// « Julie Bernard · Ressources humaines », « Julie Bernard » sans fonction, vide sans interlocuteur
export const texteInterlocuteur = (i) =>
  (i ? [`${i.prenom} ${i.nom}`.trim(), i.fonction].filter(Boolean).join(' · ') : '')
// « 1 salarié », « 2 salariés »
export const nombreSalaries = (n) => `${n} ${n > 1 ? 'salariés' : 'salarié'}`
