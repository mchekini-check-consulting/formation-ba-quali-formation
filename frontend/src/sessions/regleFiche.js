// SCRUM-168 : règles d'affichage de la fiche d'une session (onglets et textes de l'en-tête)
import { normaliser } from './regles'
import { pluriel } from '../formations/catalogue'
import { dateFr, MODALITES } from './serviceApi'

// Onglets de la fiche, dans l'ordre des maquettes ; plus de nombre à côté des libellés (maquette H1)
export const ONGLETS_FICHE = [
  { cle: 'apercu', titre: 'Aperçu' },
  { cle: 'apprenants', titre: 'Apprenants' },
  { cle: 'formateurs', titre: 'Formateurs' },
  { cle: 'entreprises', titre: 'Entreprises' },
  { cle: 'planning', titre: 'Planning' },
  { cle: 'emargement', titre: 'Émargement' }, // SCRUM-263 : juste après Planning (RG-E47)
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

// Ligne d'informations du bandeau (maquette H1) : « Du 03/12/2026 au 05/12/2026 », « Présentiel · Lyon » (« Distanciel »
// seul à distance), « 3 / 8 inscrits », les noms des formateurs (« — » sans formateur, choix de la BA du 11/12/2026),
// puis les entreprises des apprenants s'il y en a (SCRUM-168)
export function ligneBandeau(s) {
  const inscrits = s.nombre_places
    ? `${s.nombre_apprenants} / ${s.nombre_places} inscrits`
    : `${s.nombre_apprenants} ${pluriel(s.nombre_apprenants, 'inscrit')}`
  const [dates, ...lieu] = datesEtLieu(s).split(' · ')
  const noms = s.formateurs.map((f) => `${f.prenom} ${f.nom}`).join(', ') || '—'
  return [dates, lieu.join(' · '), inscrits, noms, s.entreprises.join(', ')].filter(Boolean)
}

// ---- Onglet Aperçu (SCRUM-231, maquette H1, en lecture seule) ----
// « 35 h », « 10,5 h » ; « — » si la durée n'a pas été saisie
export const heuresFr = (h) => (h === null || h === undefined ? '—' : `${String(Number(h)).replace('.', ',')} h`)
const jours = (n) => `${n} ${n > 1 ? 'jours' : 'jour'}`

// Trois cartes : Inscrits (« 3 / 8 » et remplissage en %), Places restantes, Durée. Sans nombre de places (choix de la BA
// du 11/12/2026) : Inscrits « 3 » sans barre, Places restantes « — » et « pas de limite fixée »
export function indicateursApercu(s) {
  const places = s.nombre_places
  return {
    inscrits: places ? `${s.nombre_apprenants} / ${places}` : String(s.nombre_apprenants),
    remplissage: places ? Math.min(100, Math.round((s.nombre_apprenants / places) * 100)) : null,
    restantes: places ? String(Math.max(places - s.nombre_apprenants, 0)) : '—',
    surPlaces: places ? `sur ${places} ${pluriel(places, 'place')}` : 'pas de limite fixée',
    duree: heuresFr(s.duree_heures),
    surJours: `sur ${jours(s.nombre_jours)}`,
  }
}

// Bloc « Informations » : Formation, Dates (« Du … au … · 3 jours »), Modalité, Lieu, Entreprises (« — » si aucune).
// Lieu : l'adresse en présentiel, le lien de la classe virtuelle à distance, les deux en mixte (choix de la BA du
// 11/12/2026). Ni durée (dans sa carte) ni formateurs (dans le bandeau).
export function lieuApercu(s) {
  const adresse = s.modalite === 'DISTANCIEL' ? '' : (s.lieu || '').trim()
  const lien = s.modalite === 'PRESENTIEL' ? '' : (s.lien_classe_virtuelle || '').trim()
  return { adresse, lien }
}
export const informationsApercu = (s) => [
  { cle: 'formation', icone: 'formations', titre: 'Formation', valeur: s.formation_intitule || '—' },
  { cle: 'dates', icone: 'cal', titre: 'Dates', valeur: `Du ${dateFr(s.date_debut)} au ${dateFr(s.date_fin)} · ${jours(s.nombre_jours)}` },
  { cle: 'modalite', icone: 'moyens', titre: 'Modalité', valeur: MODALITES[s.modalite] || s.modalite || '—' },
  { cle: 'lieu', icone: 'organisation', titre: 'Lieu' },
  { cle: 'entreprises', icone: 'batiment', titre: 'Entreprises', valeur: s.entreprises.join(', ') || '—' },
]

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

// ---- Onglet Planning (SCRUM-201, maquette « option C » : calendrier et cartes de jour) ----
const NOMS_JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
const MOIS_LONGS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
const MOIS_ABREGES = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
const iso = (d) => d.toISOString().slice(0, 10)
const etatJour = (date, aujourdhui) => {
  if (date < aujourdhui) return 'passe'
  return date === aujourdhui ? 'aujourdhui' : 'a-venir'
}

// Un jour par date, du début à la fin de la session, week-ends compris. `aujourdhui` : « AAAA-MM-JJ » (heure de Paris).
// titre : « Jour 1 · Vendredi 27 nov. » ; etat : 'passe', 'aujourdhui' ou 'a-venir'
export function joursPlanning({ date_debut: debut, date_fin: fin }, aujourdhui) {
  const jours = []
  const d = new Date(`${debut}T00:00:00Z`)
  for (let n = 1; iso(d) <= fin; n += 1, d.setUTCDate(d.getUTCDate() + 1)) {
    const date = iso(d)
    const titre = `Jour ${n} · ${NOMS_JOURS[d.getUTCDay()]} ${d.getUTCDate()} ${MOIS_ABREGES[d.getUTCMonth()]}`
    jours.push({ date, numero: n, titre, etat: etatJour(date, aujourdhui) })
  }
  return jours
}

// Calendrier : un mois par mois concerné par la session (« Novembre 2026 »), semaines du lundi au dimanche ;
// cases vides avant le 1er. Chaque jour : numéro, jour de session ou non, aujourd'hui ou non.
export function moisCalendrier({ date_debut: debut, date_fin: fin }, aujourdhui) {
  const mois = []
  const m = new Date(`${debut.slice(0, 7)}-01T00:00:00Z`)
  while (iso(m).slice(0, 7) <= fin.slice(0, 7)) {
    const cases = Array((m.getUTCDay() + 6) % 7).fill(null)
    const d = new Date(m)
    while (d.getUTCMonth() === m.getUTCMonth()) {
      const date = iso(d)
      cases.push({ date, jour: d.getUTCDate(), session: date >= debut && date <= fin, aujourdhui: date === aujourdhui })
      d.setUTCDate(d.getUTCDate() + 1)
    }
    mois.push({ titre: `${MOIS_LONGS[m.getUTCMonth()]} ${m.getUTCFullYear()}`, cases })
    m.setUTCMonth(m.getUTCMonth() + 1)
  }
  return mois
}

// « 9:00 – 17:00 » pour les sessions créées avant SCRUM-166 ; '' sans horaires
const heure = (h) => `${Number(h.slice(0, 2))}:${h.slice(3, 5)}`
export const horaires = ({ heure_debut: debut, heure_fin: fin }) => (debut && fin ? `${heure(debut)} – ${heure(fin)}` : '')

// « Nadia Haddad · 3 apprenants » (plusieurs formateurs séparés par des virgules)
export function intervenantsDuJour(session) {
  const noms = session.formateurs.map((f) => `${f.prenom} ${f.nom}`).join(', ') || 'Aucun formateur'
  const n = session.nombre_apprenants
  return `${noms} · ${n} ${n > 1 ? 'apprenants' : 'apprenant'}`
}

// ---- Onglet Documents (SCRUM-178) ----
// Repères Qualiopi, dans l'ordre de l'US : nom du repère et sa référence (affichée en gris plus clair)
export const REPERES_QUALIOPI = [
  { nom: 'Analyse du besoin', reference: 'indicateur 4' },
  { nom: 'Devis', reference: 'financeur' },
  { nom: 'Programme', reference: 'Code du travail' },
  { nom: 'Convention ou contrat', reference: 'Code du travail' },
  { nom: 'Règlement intérieur', reference: 'Code du travail' },
  { nom: 'Convocation', reference: 'indicateur 9' },
  { nom: 'Test de positionnement', reference: 'indicateur 8' },
  { nom: 'Évaluation des acquis', reference: 'indicateur 11' },
  { nom: 'Satisfaction à chaud', reference: 'indicateur 30' },
  { nom: 'Attestation de fin de formation', reference: 'Code du travail' },
  { nom: 'Satisfaction à froid', reference: 'indicateur 30' },
]
