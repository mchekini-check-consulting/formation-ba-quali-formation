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
  { cle: 'facturation', titre: 'Facturation' }, // SCRUM-287 : après « Suivi des envois »
]

// « Du 03/12/2026 au 05/12/2026 · Présentiel · Lyon » ; « … · Distanciel » pour une session à distance
export function datesEtLieu(s) {
  const lieu = s.modalite === 'DISTANCIEL' ? null : s.lieu
  return [`Du ${dateFr(s.date_debut)} au ${dateFr(s.date_fin)}`, MODALITES[s.modalite] || s.modalite, lieu]
    .filter(Boolean).join(' · ')
}

// Maquette L3 : pastilles de l'en-tête, chacune avec sa petite icône : dates, « Modalité · lieu », inscrits (le nombre
// dans une pastille verte), formateurs (« — » sans formateur), puis les entreprises des apprenants s'il y en a
export function pastillesEnTete(s) {
  const [dates, ...lieu] = datesEtLieu(s).split(' · ')
  return [
    { cle: 'dates', icone: 'cal', texte: dates },
    { cle: 'lieu', icone: 'organisation', texte: lieu.join(' · ') },
    { cle: 'inscrits', nombre: s.nombre_apprenants, texte: s.nombre_places ? `/ ${s.nombre_places} inscrits` : pluriel(s.nombre_apprenants, 'inscrit') },
    { cle: 'formateurs', icone: 'personne', texte: s.formateurs.map((f) => `${f.prenom} ${f.nom}`).join(', ') || '—' },
    { cle: 'entreprises', icone: 'batiment', texte: s.entreprises.join(', ') },
  ].filter((p) => p.texte)
}

// ---- Onglet Aperçu (SCRUM-231, maquette L3, en lecture seule) ----
// « 35 h », « 10,5 h » ; « — » si la durée n'a pas été saisie
export const heuresFr = (h) => (h === null || h === undefined ? '—' : `${String(Number(h)).replace('.', ',')} h`)
const jours = (n) => `${n} ${n > 1 ? 'jours' : 'jour'}`

// Trois pastilles : Inscrits (« 3 / 8 » et remplissage en %), Places restantes, Durée. Sans nombre de places (choix de la BA
// du 11/12/2026) : Inscrits « 3 » sans barre, Places restantes « — » et « pas de limite fixée »
export function indicateursApercu(s) {
  const places = s.nombre_places
  return {
    inscrits: places ? `${s.nombre_apprenants} / ${places}` : String(s.nombre_apprenants),
    remplissage: places ? Math.min(100, Math.round((s.nombre_apprenants / places) * 100)) : null,
    restantes: places ? String(Math.max(places - s.nombre_apprenants, 0)) : '—',
    // Maquette L3 : libellé de la pastille « Places restantes » (« 5 places restantes »)
    libelleRestantes: places ? pluriel(Math.max(places - s.nombre_apprenants, 0), 'place restante', 'places restantes') : 'pas de limite fixée',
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
// Maquette O6 : pastille « Intervient » de l'onglet Formateurs, dates complètes : « 5 jours · du 07/12/2026 au 11/12/2026 »,
// « 1 jour · le 07/12/2026 » ; « — » si une donnée manque
export function periodeIntervention({ date_debut: debut, date_fin: fin, nombre_jours: n }) {
  if (!debut || !fin || !n) return '—'
  const duree = `${n} ${n > 1 ? 'jours' : 'jour'}`
  return debut === fin ? `${duree} · le ${dateFr(debut)}` : `${duree} · du ${dateFr(debut)} au ${dateFr(fin)}`
}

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
// Maquette Q2 : « 1 salarié inscrit », « 2 salariés inscrits »
export const salariesInscrits = (n) => `${nombreSalaries(n)} ${n > 1 ? 'inscrits' : 'inscrit'}`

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
// Demande de la BA (14/12/2026) : `codes` (plan type, modèle de document, questionnaire d'origine) et `mots` (nom du
// document, sans accents ni majuscules) servent à cocher le repère dès qu'un envoi de la session le contient
export const REPERES_QUALIOPI = [
  { nom: 'Analyse du besoin', reference: 'indicateur 4', codes: ['ANALYSE_BESOIN'], mots: ['analyse du besoin'] },
  { nom: 'Devis', reference: 'financeur', codes: ['DEVIS'], mots: ['devis'] },
  { nom: 'Programme', reference: 'Code du travail', codes: ['PROGRAMME'], mots: ['programme'] },
  { nom: 'Convention ou contrat', reference: 'Code du travail', codes: ['CONVENTION', 'CONTRAT'],
    mots: ['convention de formation', 'contrat de formation'] },
  { nom: 'Règlement intérieur', reference: 'Code du travail', codes: ['REGLEMENT'], mots: ['reglement interieur'] },
  { nom: 'Convocation', reference: 'indicateur 9', codes: ['CONVOCATION'], mots: ['convocation'] },
  { nom: 'Test de positionnement', reference: 'indicateur 8', codes: ['POSITIONNEMENT'], mots: ['positionnement'] },
  { nom: 'Évaluation des acquis', reference: 'indicateur 11', codes: ['EVALUATION'], mots: ['evaluation des acquis'] },
  { nom: 'Satisfaction à chaud', reference: 'indicateur 30', codes: ['SATISFACTION_CHAUD'], mots: ['satisfaction a chaud'] },
  { nom: 'Attestation de fin de formation', reference: 'Code du travail', codes: ['ATTESTATION'], mots: ['attestation de fin'] },
  { nom: 'Satisfaction à froid', reference: 'indicateur 30', codes: ['SATISFACTION_FROID'], mots: ['satisfaction a froid'] },
]

const simplifie = (texte) => (texte || '').normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').toLowerCase()

// Noms des repères présents dans les envois de la session (envois annulés exclus) : code du plan type, référence d'un
// élément (« CONVOCATION », « origine-SATISFACTION_CHAUD ») ou nom de l'envoi ou d'un document
export function reperesPresents(envois) {
  const codes = new Set()
  const noms = []
  for (const e of envois.filter((x) => x.statut !== 'ANNULE')) {
    if (e.code_plan) codes.add(e.code_plan)
    noms.push(simplifie(e.nom_plan))
    for (const el of e.elements) {
      codes.add(String(el.reference).replace(/^origine-/, ''))
      noms.push(simplifie(el.nom))
    }
  }
  return new Set(REPERES_QUALIOPI
    .filter((r) => r.codes.some((c) => codes.has(c)) || r.mots.some((m) => noms.some((n) => n.includes(m))))
    .map((r) => r.nom))
}

// ---- Aperçu (maquette L3) : calendrier décoratif ----
const JOURS_COURTS = ['DIM', 'LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM']
const MOIS_MAJ = ['JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE']
const MOIS_COURTS_MAJ = ['JANV.', 'FÉVR.', 'MARS', 'AVR.', 'MAI', 'JUIN', 'JUIL.', 'AOÛT', 'SEPT.', 'OCT.', 'NOV.', 'DÉC.']
const JOURS_MAX = 10 // jusqu'à 10 jours : une case par jour ; au-delà : 9 jours puis « +N »

// Jours ouvrés du début à la fin (secours si la fiche ne donne pas les jours du planning)
function joursOuvres(debut, fin) {
  const jours = []
  for (const d = new Date(`${debut}T00:00:00Z`); iso(d) <= fin; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6 !== 0) jours.push(iso(d))
  }
  return jours
}

// En-tête « DÉCEMBRE 2026 », ou « DÉC. 2026 – JANV. 2027 » si la session s'étend sur deux mois ; une case par jour de la
// session (jours du planning, donnés par la fiche), « LUN » et « 07 » ; au-delà de 10 jours, les 9 premiers et « +N »
export function calendrierApercu(s) {
  const dates = s.jours?.length ? s.jours : joursOuvres(s.date_debut, s.date_fin)
  const premier = new Date(`${s.date_debut}T00:00:00Z`)
  const dernier = new Date(`${s.date_fin}T00:00:00Z`)
  const memeMois = premier.getUTCFullYear() === dernier.getUTCFullYear() && premier.getUTCMonth() === dernier.getUTCMonth()
  const entete = memeMois
    ? `${MOIS_MAJ[premier.getUTCMonth()]} ${premier.getUTCFullYear()}`
    : `${MOIS_COURTS_MAJ[premier.getUTCMonth()]} ${premier.getUTCFullYear()} – ${MOIS_COURTS_MAJ[dernier.getUTCMonth()]} ${dernier.getUTCFullYear()}`
  const visibles = dates.length > JOURS_MAX ? dates.slice(0, JOURS_MAX - 1) : dates
  const cases = visibles.map((date) => {
    const d = new Date(`${date}T00:00:00Z`)
    return { date, jour: JOURS_COURTS[d.getUTCDay()], numero: String(d.getUTCDate()).padStart(2, '0') }
  })
  return { entete, cases, plus: dates.length > JOURS_MAX ? dates.length - visibles.length : 0 }
}
