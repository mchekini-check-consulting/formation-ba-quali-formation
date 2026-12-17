// SCRUM-170 : règles du panneau « Ajouter un envoi » (onglet Documents de la fiche session)
import { STATUTS, statutFormulaire } from '../modeles/serviceApi'
import { normaliser } from './regles'
import { dateFr } from './serviceApi'

export const HEURE_PAR_DEFAUT = '09:00'
export const MODES_ENVOI = [{ valeur: 'AUTOMATIQUE', libelle: 'Automatique' }, { valeur: 'RAPPEL', libelle: 'Me le rappeler' }]
export const CATEGORIES = [
  { valeur: 'ENTREPRISE', libelle: 'Entreprises' },
  { valeur: 'APPRENANT', libelle: 'Apprenants' },
  { valeur: 'FORMATEUR', libelle: 'Formateurs' },
]
// FICHIER (SCRUM-205) : fichier importé de l'ordinateur, affiché « envoyé tel quel »
export const TYPES_ELEMENT = { DOCUMENT: 'Document', QUESTIONNAIRE: 'Questionnaire', FICHIER: 'envoyé tel quel' }

// Clé unique d'un élément ou d'un destinataire (ex. « DOCUMENT-CONVOCATION », « APPRENANT-12 »)
export const cleElement = (e) => `${e.type}-${e.reference}`
export const cleDestinataire = (d) => `${d.categorie}-${d.id}`

// Éléments de la Bibliothèque proposés à l'étape « Quoi ? » : documents types puis questionnaires et quiz (SCRUM-277,
// décision BA) ; `modeles` : réponse de GET /modeles/, `formulaires` : GET /formulaires/?type=QUESTIONNAIRE puis QUIZ
// SCRUM-171 : chaque élément garde aussi son statut (libellé affiché dans « Choisir dans mes modèles ») et, pour un
// questionnaire, s'il est fourni par l'application (`fourni`)
// RG-M35 : `documentsFormation` : documents créés à partir de zéro pour la formation de la session (dossier de la
// formation, référence « formation-<n°> »). Critère 13 : « À signer » (`aSigner`) sur ceux qui ont une signature
// SCRUM-284 : chaque élément garde aussi sa page (`contenu`, `variables`) pour la miniature de « Choisir dans mes
// modèles » ; documents de la formation : `dossier` = intitulé de la formation (pas de documents importés : décision BA)
// SCRUM-284 (retour de la BA) : le dossier de la formation de la session contient aussi ses documents types adaptés
// (copies : envoyés par le type, le moteur d'envoi prend la version de la formation) et ses questionnaires et quiz
// (copies ou créés pour elle, `formulairesFormation`) ; `dossier` : intitulé de la formation, `copie` : doublon d'un
// modèle commun (pas proposé dans la recherche du panneau)
const STATUT_FORMATION = (cree) => (cree ? 'Créé pour la formation' : 'Modèle de la formation')

function documentDeFormation(d, intitule) {
  const cree = d.origine === 'CREE'
  return {
    type: 'DOCUMENT', reference: cree ? `formation-${d.id}` : d.type, nom: d.nom, statut: STATUT_FORMATION(cree),
    aSigner: Boolean(d.signature), contenu: d.contenu, variables: d.variables, dossier: intitule, copie: !cree,
  }
}

export function elementsBibliotheque(modeles, formulaires, documentsFormation = [], formation = null, formulairesFormation = []) {
  // SCRUM-267 (RG-M35) : la feuille d'émargement n'est pas un document de la session (onglet Émargement)
  const pasFeuille = (m) => m.type !== 'EMARGEMENT'
  const intitule = formation?.intitule || 'Formation de la session'
  return [
    ...modeles.filter(pasFeuille).map((m) => ({
      type: 'DOCUMENT', reference: m.type, nom: m.nom, statut: STATUTS[m.statut] || '', aSigner: Boolean(m.signature),
      contenu: m.contenu, variables: m.variables,
    })),
    ...documentsFormation.filter(pasFeuille).map((d) => documentDeFormation(d, intitule)),
    ...formulairesFormation.map((f) => ({
      type: 'QUESTIONNAIRE', reference: String(f.id), nom: f.nom, quiz: f.type === 'QUIZ', statut: STATUT_FORMATION(f.cree),
      contenu: f.contenu, variables: f.variables, dossier: intitule, copie: !f.cree,
    })),
    ...formulaires.map((f) => ({
      type: 'QUESTIONNAIRE', reference: String(f.id), nom: f.nom, fourni: Boolean(f.code_origine), quiz: f.type === 'QUIZ',
      statut: statutFormulaire({ type: f.type || 'QUESTIONNAIRE', statut: f.statut }) || STATUTS.ORIGINE,
      contenu: f.contenu, variables: f.variables,
    })),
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
// Apprenant : `entreprise` = raison sociale de son entreprise cliente, '' pour un particulier (convention et contrat)
export function inscritsParCategorie({ entreprises, apprenants, formateurs }) {
  const employeur = new Map(entreprises.flatMap((e) => (e.apprenants || []).map((a) => [a.id, e.raison_sociale])))
  return {
    ENTREPRISE: entreprises.map((e) => ({ categorie: 'ENTREPRISE', id: e.id, nom: e.raison_sociale, email: e.email || '' })),
    APPRENANT: apprenants.map((a) => ({
      categorie: 'APPRENANT', id: a.id, nom: `${a.prenom} ${a.nom}`, email: a.email || '', entreprise: employeur.get(a.id) || '',
    })),
    FORMATEUR: formateurs.map((f) => ({ categorie: 'FORMATEUR', id: f.id, nom: `${f.prenom} ${f.nom}`, email: f.email || '' })),
  }
}

export function filtrerInscrits(personnes, recherche) {
  const r = normaliser(recherche.trim())
  return r ? personnes.filter((p) => normaliser(p.nom).includes(r)) : personnes
}

// Message des destinataires sélectionnés sans adresse e-mail (même texte que le backend) ; `verbe` : « enregistrer » en
// modification (demande de la BA), « programmer » en création
export function messageSansEmail(noms, verbe = 'programmer') {
  if (noms.length === 0) return null
  if (noms.length === 1) {
    return `1 destinataire n’a pas d’adresse e-mail : ${noms[0]}. Ajoutez son adresse ou décochez-le pour ${verbe} l’envoi.`
  }
  return `${noms.length} destinataires n’ont pas d’adresse e-mail : ${noms.join(', ')}. `
    + `Ajoutez leur adresse ou décochez-les pour ${verbe} l’envoi.`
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

// ---- Frise des envois programmés (SCRUM-177) ----
const ecartJours = (de, a) => Math.round((enDate(a) - enDate(de)) / 86400000)
const jourMois = (iso) => dateFr(iso).slice(0, 5)

// « 1 envoi », « 3 envois »
export const nombreEnvois = (n) => `${n} ${n > 1 ? 'envois' : 'envoi'}`

// Délai par rapport à la session : « J-30 », « J-1 » (avant le 1er jour), « 1er jour », « Jour 2 » (décision BA),
// « Dernier jour », « J+2 » (après le dernier jour)
export function delaiEnvoi(date, { date_debut: debut, date_fin: fin }) {
  if (date < debut) return `J-${ecartJours(date, debut)}`
  if (date > fin) return `J+${ecartJours(fin, date)}`
  if (date === debut) return '1er jour'
  if (date === fin) return 'Dernier jour'
  return `Jour ${ecartJours(debut, date) + 1}`
}

// Trois parties de la frise, toujours affichées, envois triés par date puis heure
export function partiesFrise(envois, session) {
  const { date_debut: debut, date_fin: fin } = session
  const tries = [...envois].sort((a, b) => `${a.date} ${a.heure}`.localeCompare(`${b.date} ${b.heure}`) || a.id - b.id)
  const periode = debut === fin ? `le ${jourMois(debut)}` : `du ${jourMois(debut)} au ${jourMois(fin)}`
  return [
    { cle: 'avant', titre: 'Avant la formation', envois: tries.filter((e) => e.date < debut) },
    { cle: 'pendant', titre: `Pendant la formation · ${periode}`, periode, envois: tries.filter((e) => e.date >= debut && e.date <= fin) },
    { cle: 'apres', titre: 'Après la formation', envois: tries.filter((e) => e.date > fin) },
  ]
}

// « Convocation + Règlement intérieur »
export const libelleElements = (elements) => elements.map((e) => e.nom).join(' + ')

// En-tête de la fenêtre « Destinataires » : « Apprenants · Programme · 07/12/2026 à 09:00 ». Envoi sans élément : son
// nom (plan type). SCRUM-32 : e-mail d'annulation : « Annulation de la session · 08/12/2026 à 22:07 ».
export function enteteDestinataires(envoi, groupe) {
  const nom = libelleElements(envoi.elements) || envoi.nom_plan || 'Envoi'
  const quand = `${dateFr(envoi.date)} à ${envoi.heure}`
  return envoi.annulation_session ? `${nom} · ${quand}` : `${groupe} · ${nom} · ${quand}`
}

// « Entreprises (1) · Apprenants (3) · Formateurs (1) », dans l'ordre de l'étape « À qui ? »
export function resumeDestinataires(destinataires) {
  return CATEGORIES
    .map((c) => [c.libelle, destinataires.filter((d) => d.categorie === c.valeur).length])
    .filter(([, n]) => n > 0)
    .map(([libelle, n]) => `${libelle} (${n})`)
    .join(' · ')
}

export const libelleMode = (mode) => MODES_ENVOI.find((m) => m.valeur === mode)?.libelle || mode

// ---- Modifier ou supprimer un envoi (SCRUM-173) ----
// Après « Enregistrer » : « "Convocation" modifié, programmé le 03/12/2026 à 09:00 (rappel). » ;
// « 2 éléments modifiés, programmés le 08/12/2026 à 09:00 (rappel). » (décision BA : comme à la création)
export function messageModifie({ elements, date, heure, mode }) {
  const quoi = elements.length === 1 ? `"${elements[0].nom}" modifié, programmé` : `${elements.length} éléments modifiés, programmés`
  return `${quoi} le ${dateFr(date)} à ${heure} (${MODES_CONFIRMATION[mode]}).`
}
export const MESSAGE_SUPPRIME = 'Envoi supprimé.'

// Saisie du panneau à partir d'un envoi enregistré (stylo) : 4 étapes déjà remplies
export function saisieDepuisEnvoi(envoi) {
  return {
    // SCRUM-278 : un quiz reste reconnu comme tel (`quiz`)
    elements: envoi.elements.map(({ type, reference, nom, quiz }) => ({ type, reference, nom, ...(quiz ? { quiz } : {}) })),
    destinataires: envoi.destinataires.map(({ categorie, id, nom, email }) => ({ categorie, id, nom, email })),
    categories: CATEGORIES.map((c) => c.valeur).filter((v) => envoi.destinataires.some((d) => d.categorie === v)),
    date: envoi.date, heure: envoi.heure, mode: envoi.mode,
  }
}

// Destinataires repris avec les informations actuelles des inscrits (adresse e-mail à jour) ; un destinataire qui n'est
// plus inscrit garde celles de l'envoi (le backend le refusera à l'enregistrement)
export const destinatairesActuels = (destinataires, inscrits) => destinataires.map(
  (d) => inscrits[d.categorie]?.find((p) => p.id === d.id) || d)

// ---- Fenêtre « Choisir dans mes modèles » (SCRUM-171) ----
export const ONGLETS_CHOIX = [{ type: 'DOCUMENT', titre: 'Documents' }, { type: 'QUESTIONNAIRE', titre: 'Questionnaires' }]

// Groupes d'un onglet (décision BA) : documents, un groupe par type ; questionnaires, « Questionnaires fournis » puis
// « Mes questionnaires ». Filtre par nom sans accents ni majuscules ; un groupe vide n'est pas affiché.
// SCRUM-278 (`quiz`) : « Quiz fournis » puis « Mes quiz »
export function groupesChoix(elements, type, filtre, quiz = false) {
  const r = normaliser(filtre.trim())
  const retenus = elements.filter((e) => e.type === type && (!r || normaliser(e.nom).includes(r)))
  if (type === 'DOCUMENT') return retenus.map((e) => ({ titre: e.nom, elements: [e] }))
  return [
    { titre: quiz ? 'Quiz fournis' : 'Questionnaires fournis', elements: retenus.filter((e) => e.fourni) },
    { titre: quiz ? 'Mes quiz' : 'Mes questionnaires', elements: retenus.filter((e) => !e.fourni) },
  ].filter((g) => g.elements.length > 0)
}

// ---- Date et heure à venir (demande de la BA, création et modification) ----
export const MESSAGE_DATE_PASSEE = 'La date et l’heure de l’envoi doivent être à venir.'

// « AAAA-MM-JJTHH:MM » actuel à Paris (heure de référence des envois)
export const maintenantParis = (maintenant = new Date()) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(maintenant).replace(' ', 'T')

// Date et heure saisies déjà passées (à la minute près, comme le serveur)
export const dateHeurePassee = (date, heure, maintenant) => Boolean(date && heure) && `${date}T${heure}` <= maintenant

// Suggestion de l'étape « Quand ? » dont la date est déjà passée : affichée désactivée
export const suggestionPassee = (date, maintenant) => date < maintenant.slice(0, 10)

// ---- Importer un document (SCRUM-205) : PDF, Word, JPG, PNG, 10 Mo au plus par fichier ----
export const FORMATS_IMPORT = ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png']
export const ACCEPT_IMPORT = FORMATS_IMPORT.map((f) => `.${f}`).join(',')
export const TAILLE_MAX_IMPORT = 10 * 1024 * 1024
export const MESSAGE_FICHIER_TROP_GROS = 'Ce fichier dépasse 10 Mo.'
export const MESSAGE_FORMAT_REFUSE = 'Format non accepté. Utilisez un PDF, un Word ou une image.'

// Motif de refus d'un fichier (format, puis taille), ou null s'il est accepté
export function refusFichier({ name, size }) {
  const extension = String(name).toLowerCase().split('.').pop()
  if (!String(name).includes('.') || !FORMATS_IMPORT.includes(extension)) return MESSAGE_FORMAT_REFUSE
  if (size > TAILLE_MAX_IMPORT) return MESSAGE_FICHIER_TROP_GROS
  return null
}

// Message d'un fichier refusé, qui le nomme (décision BA : les autres fichiers du lot sont importés)
export const messageRefus = (nom, motif) => `"${nom}" : ${motif}`

// SCRUM-206 (critère 6) : adresse e-mail du centre pas encore renseignée, aucun envoi ne part. Le gestionnaire la saisit
// dans Paramètres ; les autres comptes ne peuvent pas ouvrir ce bloc : ils le demandent au gestionnaire (choix de la BA).
export const MESSAGE_ADRESSE_GESTIONNAIRE = 'Renseignez l’adresse e-mail du centre dans Paramètres pour que vos envois partent.'
export const MESSAGE_ADRESSE_AUTRE_COMPTE = 'L’adresse e-mail du centre n’est pas renseignée : demandez au gestionnaire du centre de la saisir dans Paramètres pour que vos envois partent.'
export function messageAdresseCentre(etat) {
  if (etat?.adresse_renseignee !== false) return null // inconnu (réponse illisible) : pas de message
  return etat.gestionnaire ? MESSAGE_ADRESSE_GESTIONNAIRE : MESSAGE_ADRESSE_AUTRE_COMPTE
}

// SCRUM-175 : état d'un envoi sur la frise. Parti : « Envoyé le 02/12 à 09 h 00 » (heure de Paris donnée par le
// serveur), sans stylo ni corbeille ; « Non envoyé : <raison> » (décision BA) : modifiable pour le reprogrammer.
// SCRUM-208 : « nombre échec(s) »
export const libelleEchecs = (n) => `${n} échec${n > 1 ? 's' : ''}`

// SCRUM-208 : des destinataires en échec : pastille orange « Envoyé le … · 1 échec » (`echecs` : leur nombre)
export function etatEnvoi({ statut, depart, motif_non_envoi: motif, echecs = 0 }) {
  if (statut === 'ENVOYE' && depart) {
    const [, mois, jour] = depart.date.split('-')
    const [h, m] = depart.heure.split(':')
    const texte = `Envoyé le ${jour}/${mois} à ${h} h ${m}`
    return echecs > 0 ? { parti: true, echecs, texte: `${texte} · ${libelleEchecs(echecs)}` } : { parti: true, texte }
  }
  if (statut === 'NON_ENVOYE') return { parti: false, texte: `Non envoyé : ${motif}` }
  if (statut === 'ANNULE') return { parti: false, annule: true, texte: 'Annulé' } // SCRUM-32 : session annulée
  return { parti: false, texte: '' }
}

// Classe de la ligne d'état : envoyé (vert), annulé (gris, SCRUM-32) ou non envoyé (rouge)
export function classeStatut(etat) {
  if (etat.parti) return 'fe-envoye'
  return etat.annule ? 'fe-annule' : 'fe-non-envoye'
}

// ---- Convention (entreprises) et contrat de formation (particuliers) : mêmes messages que le backend ----
// « A », « A et B », « A, B et C »
export const listeNoms = (noms) => (noms.length === 1 ? noms[0] : `${noms.slice(0, -1).join(', ')} et ${noms.at(-1)}`)

export const messageConventionParticuliers = (noms) =>
  `La convention ne concerne que les entreprises. Pour ${listeNoms(noms)}, choisissez le contrat de formation.`

export function messageContratEntreprises(raisonsSociales) {
  const qui = raisonsSociales.length === 1 ? `l’entreprise ${raisonsSociales[0]}` : `les entreprises ${listeNoms(raisonsSociales)}`
  return `Le contrat de formation ne concerne que les particuliers. Pour ${qui}, choisissez la convention.`
}

export const messageDocumentsFormateurs = (noms, plusieursDocuments = false) =>
  `La convention et le contrat de formation ne concernent pas les formateurs. Retirez ${listeNoms(noms)} des destinataires `
  + `ou retirez ${plusieursDocuments ? 'ces documents' : 'ce document'}.`

// `salaries` : [{ nom, entreprise }] ; `verbe` : « Programmer », « Enregistrer » (modification) ou « Générer »
export function messageContratSalaries(salaries, verbe = 'Programmer') {
  const noms = salaries.map((s) => s.nom)
  const entreprises = [...new Set(salaries.map((s) => s.entreprise))]
  const etre = noms.length === 1 ? 'est salarié(e)' : 'sont salarié(e)s'
  return `${listeNoms(noms)} ${etre} de ${listeNoms(entreprises)} : la convention est généralement le bon document. ${verbe} quand même ?`
}

function documentsChoisis(elements) {
  const types = new Set(elements.filter((e) => e.type === 'DOCUMENT').map((e) => e.reference))
  return { convention: types.has('CONVENTION'), contrat: types.has('CONTRAT') }
}
const nomsDe = (destinataires, categorie, filtre = () => true) =>
  destinataires.filter((d) => d.categorie === categorie && filtre(d)).map((d) => d.nom)

// Blocage (même ordre que le backend) : formateurs, convention pour des particuliers, contrat pour des entreprises ;
// null si rien ne bloque. Particulier : apprenant inscrit sans entreprise cliente
export function blocageConventionContrat({ elements, destinataires }) {
  const { convention, contrat } = documentsChoisis(elements)
  if (!convention && !contrat) return null
  const formateurs = nomsDe(destinataires, 'FORMATEUR')
  if (formateurs.length) return messageDocumentsFormateurs(formateurs, convention && contrat)
  const particuliers = nomsDe(destinataires, 'APPRENANT', (d) => d.entreprise === '')
  if (convention && particuliers.length) return messageConventionParticuliers(particuliers)
  const entreprises = nomsDe(destinataires, 'ENTREPRISE')
  if (contrat && entreprises.length) return messageContratEntreprises(entreprises)
  return null
}

// Avertissement à confirmer (jamais bloquant côté serveur) : contrat de formation pour des apprenants salariés
export function avertissementContrat({ elements, destinataires }, verbe = 'Programmer') {
  if (!documentsChoisis(elements).contrat) return null
  const salaries = destinataires.filter((d) => d.categorie === 'APPRENANT' && d.entreprise)
  return salaries.length ? messageContratSalaries(salaries, verbe) : null
}

// ---- SCRUM-176 : envoyer moi-même un envoi programmé ----
// « Me le rappeler » pas encore parti dont la date et l'heure (Paris) sont arrivées : pastille orange « À envoyer »
export const aEnvoyer = ({ mode, statut, date, heure }, maintenant) =>
  mode === 'RAPPEL' && (statut || 'PROGRAMME') === 'PROGRAMME' && `${date}T${heure}` <= maintenant

// Confirmation : « Envoyer maintenant à 3 destinataires ? »
export const questionEnvoyer = ({ destinataires }) =>
  `Envoyer maintenant à ${destinataires.length} ${destinataires.length > 1 ? 'destinataires' : 'destinataire'} ?`

// Après « Envoyer » : « "Convocation" envoyé à 3 destinataires. » ; « Non envoyé : <raison> » si l'envoi n'a pas pu partir
export function messageEnvoye(envoi) {
  if (envoi.statut !== 'ENVOYE') return `Non envoyé : ${envoi.motif_non_envoi}`
  const echecs = envoi.echecs || 0
  const n = envoi.destinataires.length - echecs
  const quoi = envoi.elements.length === 1 ? `"${envoi.elements[0].nom}" envoyé` : `${envoi.elements.length} éléments envoyés`
  const message = `${quoi} à ${n} ${n > 1 ? 'destinataires' : 'destinataire'}`
  return echecs > 0 ? `${message} · ${libelleEchecs(echecs)} : voir les destinataires.` : `${message}.`
}

// ---- SCRUM-174 : fenêtre « Destinataires » d'un envoi ----
export const TYPES_DESTINATAIRE = { APPRENANT: 'Apprenant', FORMATEUR: 'Formateur', ENTREPRISE: 'Entreprise' }

// Groupes cliquables de la frise, dans l'ordre de l'étape « À qui ? » : [{ valeur, libelle: « Apprenants (3) » }]
export const groupesDestinataires = (destinataires) => CATEGORIES
  .map((c) => ({ valeur: c.valeur, nombre: destinataires.filter((d) => d.categorie === c.valeur).length, nom: c.libelle }))
  .filter((g) => g.nombre > 0)
  .map(({ valeur, nombre, nom }) => ({ valeur, libelle: `${nom} (${nombre})` }))

export const heureFr = (heure) => heure.replace(':', ' h ')
// « Programmé le 02/12 à 09 h 00 » ; « Envoyé le 02/12/2026 à 09 h 00 » ; « Échec : <raison de l'envoi> »
export function etatDestinataire(destinataire, envoi) {
  if (destinataire.etat === 'ENVOYE' && destinataire.envoye) {
    return `Envoyé le ${dateFr(destinataire.envoye.date)} à ${heureFr(destinataire.envoye.heure)}`
  }
  if (destinataire.etat === 'ECHEC') return `Échec : ${destinataire.motif || envoi.motif_non_envoi}`
  if (destinataire.etat === 'A_ENVOYER') return 'À envoyer vous-même' // SCRUM-199 : ajouté en cours de route
  if (destinataire.etat === 'ANNULE') return 'Annulé' // SCRUM-32 : envoi d'une session annulée
  return `Programmé le ${dateFr(envoi.date).slice(0, 5)} à ${heureFr(envoi.heure)}`
}

// Questionnaire : « Répondu le 05/12/2026 à 17 h 42 » ou « En attente »
export const etatQuestionnaire = ({ repondu }) =>
  (repondu ? `Répondu le ${dateFr(repondu.date)} à ${heureFr(repondu.heure)}` : 'En attente')

// ---- Maquette XE6 : tableau des envois de l'onglet Documents ----
// Identifiant de la ligne d'un envoi (« Voir l'envoi » du bandeau y fait défiler la page)
export const idLigneEnvoi = (envoi) => `envoi-${envoi.id}`

// Colonne « Mode » : « Me le rappeler » s'affiche « Manuellement » (libellé seulement, la règle ne change pas)
export const libelleModeTableau = (mode) => (mode === 'RAPPEL' ? 'Manuellement' : libelleMode(mode))

// Pastille grise de la colonne « État » : { texte, action (point orange : l'envoi demande une action), info (date et heure
// réelles de départ, montrées seulement au survol du ⓘ), echecs (ouvre les destinataires) }. `incomplet` : document à
// ajouter (plan type) ; `bloque` : aucun destinataire de sa catégorie ; `aEnvoyerMaintenant` : « Me le rappeler » arrivé.
export function pastilleEnvoi(envoi, { incomplet = false, bloque = false, aEnvoyerMaintenant = false } = {}) {
  const { statut, depart, echecs = 0 } = envoi
  if (statut === 'ANNULE') return { texte: 'Annulé', action: false }
  if (statut === 'ENVOYE' && depart) {
    if (echecs > 0) return { texte: `Envoyé · ${libelleEchecs(echecs)}`, action: true, echecs }
    return { texte: 'Envoyé', action: false, info: `Envoyé le ${dateFr(depart.date)} à ${heureFr(depart.heure)}` }
  }
  if (incomplet) return { texte: envoi.attente === 'QUESTIONNAIRE' ? 'Questionnaire à choisir' : 'Document à ajouter', action: true }
  if (bloque) return { texte: 'Bloqué', action: true }
  if (statut === 'NON_ENVOYE') return { texte: 'Non envoyé', action: true }
  if (aEnvoyerMaintenant) return { texte: 'À envoyer', action: true }
  return { texte: 'Prévu', action: false }
}
