// Sessions et planning (SCRUM-25) : appels à l'API Django (/sessions/, /formateurs/, /apprenants/, /formations/).
// Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'
import { demandeLieu, demandeLien } from './regles'

// `credentials: 'include'` : cookie de connexion (SCRUM-16), le backend ne renvoie que les sessions et formations du compte
// Erreur renvoyée à l'écran : `code` (règle métier du backend) et `champs` (champs refusés)
export class ErreurSession extends Error {
  constructor(code, message, champs = {}) { super(message); this.code = code; this.champs = champs }
}

export const MESSAGE_ERREUR_SERVEUR = 'Une erreur est survenue. Rechargez la page.'

// `methode` : 'DELETE' pour un retrait (sans corps) ; sinon POST si `corps` est donné, GET sinon. `corps` FormData :
// envoi d'un fichier (SCRUM-205), sans en-tête JSON
export async function appel(chemin, corps, methode) {
  let options = { credentials: 'include' }
  if (corps instanceof FormData) options = { method: 'POST', credentials: 'include', body: corps }
  else if (corps) options = { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }
  if (methode) options = { ...options, method: methode }
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, options)
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    if (json?.code) throw new ErreurSession(json.code, json.detail)
    // Erreur du serveur (500 et plus) : ce n'est pas une saisie invalide
    if (reponse.status >= 500) throw new ErreurSession('SERVEUR', MESSAGE_ERREUR_SERVEUR)
    throw new ErreurSession('VALIDATION', 'Certaines informations sont invalides.', json || {})
  }
  return json
}

export const listerSessions = () => appel('/sessions/')
// SCRUM-168 : fiche d'une session. GET -> en-tête (formation, dates, modalité, lieu, places, formateurs, entreprises) et
// nombres des onglets ; 404 SESSION_INTROUVABLE si la session n'existe pas ou appartient à un autre centre
export const ficheSession = (id) => appel(`/sessions/${encodeURIComponent(id)}/`)
// SCRUM-179 : onglet Apprenants. Chaque appel renvoie { nombre_places, apprenants: [{ id, prenom, nom, email, statut,
// entreprise, poste }] } ; 400 TROP_APPRENANTS (ajout au-delà des places), 400 DERNIER_APPRENANT (retrait du dernier)
const urlApprenants = (id) => `/sessions/${encodeURIComponent(id)}/apprenants/`
export const apprenantsSession = (id) => appel(urlApprenants(id))
export const ajouterApprenantsSession = (id, apprenants) => appel(urlApprenants(id), { apprenants })
// SCRUM-181 : onglet Entreprises (lecture seule) -> { entreprises: [{ id, raison_sociale, interlocuteur: { prenom, nom,
// fonction } | null, apprenants: [{ id, prenom, nom }] }] }
export const entreprisesSession = (id) => appel(`/sessions/${encodeURIComponent(id)}/entreprises/`)
// SCRUM-180 : onglet Formateurs. Chaque appel renvoie { formateurs: [{ id, prenom, nom, email, entreprise, statut }] } ;
// 400 DERNIER_FORMATEUR (retrait du dernier)
const urlFormateurs = (id) => `/sessions/${encodeURIComponent(id)}/formateurs/`
export const formateursSession = (id) => appel(urlFormateurs(id))
export const ajouterFormateursSession = (id, formateurs) => appel(urlFormateurs(id), { formateurs })
export const retirerFormateurSession = (id, formateur) =>
  appel(`${urlFormateurs(id)}${encodeURIComponent(formateur)}/`, null, 'DELETE')
export const retirerApprenantSession = (id, apprenant) =>
  appel(`${urlApprenants(id)}${encodeURIComponent(apprenant)}/`, null, 'DELETE')

// SCRUM-170 : programmer un envoi (POST /sessions/<id>/envois/ {elements, destinataires, date, heure, mode}) ;
// 400 DESTINATAIRE_SANS_EMAIL / ELEMENT_INTROUVABLE / DESTINATAIRE_INTROUVABLE : rien n'est enregistré
// SCRUM-177 : envois programmés de la session (GET -> { envois: [{ id, date, heure, mode, elements, destinataires }] })
export const envoisSession = (id) => appel(`/sessions/${encodeURIComponent(id)}/envois/`)
// SCRUM-206 (critère 6) : { adresse_renseignee, gestionnaire } ; route ouverte à tous les comptes du centre
export const etatAdresseCentre = () => appel('/organisme/emails/etat/')
export const programmerEnvoi = (id, corps) => appel(`/sessions/${encodeURIComponent(id)}/envois/`, corps)
// SCRUM-173 : modifier (PUT, même corps que la création) ou supprimer (DELETE) un envoi programmé ; 404 ENVOI_INTROUVABLE
const urlEnvoi = (id, envoi) => `/sessions/${encodeURIComponent(id)}/envois/${encodeURIComponent(envoi)}/`
export const modifierEnvoi = (id, envoi, corps) => appel(urlEnvoi(id, envoi), corps, 'PUT')
export const supprimerEnvoi = (id, envoi) => appel(urlEnvoi(id, envoi), null, 'DELETE')
// SCRUM-176 : envoyer maintenant -> l'envoi après son départ (statut ENVOYE, ou NON_ENVOYE et sa raison) ; 409 ENVOI_DEJA_PARTI
// SCRUM-202 : plan type. GET -> { formation, lignes } proposées ; POST { lignes } -> { envois } créés ; ajouter le
// fichier ou le questionnaire d'un envoi qui l'attend (nouvelle date obligatoire si la sienne est passée)
export const proposerPlan = (id) => appel(`/sessions/${encodeURIComponent(id)}/plan/`)
export const creerPlan = (id, corps) => appel(`/sessions/${encodeURIComponent(id)}/plan/`, corps)
export const ajouterElementEnvoi = (id, envoi, corps) => appel(`${urlEnvoi(id, envoi)}element`, corps)
// SCRUM-198 : nouvelles dates des envois cochés après un changement des dates de la session ({ envois: [{ id, date,
// heure }] }, liste vide : « Ne rien décaler ») -> { envois } de la session ; 400 DATE_PASSEE, 409 ENVOI_DEJA_PARTI
export const decalerEnvois = (id, corps) => appel(`/sessions/${encodeURIComponent(id)}/envois/decaler`, corps)
// SCRUM-199 : apprenant ajouté ou retiré en cours de route. Fenêtre « Que doit recevoir … ? » validée -> { recus, ajoutes } ;
// aperçu du retrait -> { envois, supprimes, bloques, recus, entreprise: { nom, envois } | null } ; « Envoyer » à un
// destinataire « À envoyer vous-même » (fenêtre Destinataires) -> l'envoi ; 400 ENVOI_IMPOSSIBLE, 409 PAS_A_ENVOYER
export const envoisApprenantAjoute = (id, apprenant, corps) =>
  appel(`${urlApprenants(id)}${encodeURIComponent(apprenant)}/envois`, corps)
// Envoi créé à la main : date changée pour lui -> son envoi à part, créé ou mis à jour tout de suite -> { id, date, heure }
export const dateAPart = (id, apprenant, envoi, date, heure) =>
  appel(`${urlApprenants(id)}${encodeURIComponent(apprenant)}/envois/${encodeURIComponent(envoi)}/date`, { date, heure })
// SCRUM-32 : avertissement « Annuler la session » (nombre d'envois non partis, destinataires possibles), puis annulation
export const apercuAnnulation = (id) => appel(`/sessions/${encodeURIComponent(id)}/annulation`)
export const annulerSession = (id, corps) => appel(`/sessions/${encodeURIComponent(id)}/annuler`, corps)
export const apercuRetrait = (id, apprenant) => appel(`${urlApprenants(id)}${encodeURIComponent(apprenant)}/retrait`)
export const envoyerRappel = (id, envoi, destinataire) =>
  appel(`${urlEnvoi(id, envoi)}destinataires/${encodeURIComponent(destinataire)}/envoyer`, {})
export const envoyerEnvoi = (id, envoi) => appel(`${urlEnvoi(id, envoi)}envoyer`, {})
// SCRUM-208 : renvoyer aux destinataires en échec -> l'envoi ; corriger l'adresse d'un destinataire en échec
export const renvoyerEnvoi = (id, envoi) => appel(`${urlEnvoi(id, envoi)}renvoyer`, {})
export const corrigerAdresse = (id, envoi, destinataire, email) =>
  appel(`${urlEnvoi(id, envoi)}destinataires/${encodeURIComponent(destinataire)}/email`, { email }, 'PUT')
// SCRUM-207 : document n° `numero` (à partir de 1) d'un envoi, en lecture seule -> { type, nom, contenu, importe, variables } ;
// en Word pour un document importé
export const elementEnvoi = (id, envoi, numero) => appel(`${urlEnvoi(id, envoi)}elements/${encodeURIComponent(numero)}/`)
export const adresseWordElement = (id, envoi, numero) => `${urlEnvoi(id, envoi)}elements/${encodeURIComponent(numero)}/export.docx`
// SCRUM-205 : importer un fichier pour un envoi (POST multipart, champ « fichier ») -> { id, nom, format, taille } ; 400
// FORMAT_INVALIDE / FICHIER_TROP_VOLUMINEUX. Lecture du fichier importé d'un envoi, tel quel
export function importerFichierEnvoi(id, fichier) {
  const formulaire = new FormData()
  formulaire.append('fichier', fichier)
  return appel(`/sessions/${encodeURIComponent(id)}/envois/fichiers/`, formulaire)
}
export const adresseFichierElement = (id, envoi, numero) => `${urlEnvoi(id, envoi)}elements/${encodeURIComponent(numero)}/fichier`
export const lireFichierElement = (id, envoi, numero) => lireFichier(adresseFichierElement(id, envoi, numero))
// SCRUM-174 : fenêtre « Destinataires » d'un envoi -> { envoi: { id, date, heure, statut, motif_non_envoi },
// destinataires: [{ id, categorie, nom, interlocuteur, etat, email, envoye, documents, questionnaires }] }
// SCRUM-172 / SCRUM-174 : un questionnaire répondu, tel que vu, en lecture seule
export const reponseQuestionnaireSession = (id, reponse) =>
  appel(`/sessions/${encodeURIComponent(id)}/questionnaires/${encodeURIComponent(reponse)}/`)
export const destinatairesEnvoi = (id, envoi) => appel(`${urlEnvoi(id, envoi)}destinataires/`)
// Fichier exact reçu par un destinataire (PDF à son nom, fichier importé tel quel)
export const adresseDocumentRecu = (id, envoi, destinataire, numero) =>
  `${urlEnvoi(id, envoi)}destinataires/${encodeURIComponent(destinataire)}/documents/${encodeURIComponent(numero)}`
export const lireDocumentRecu = (id, envoi, destinataire, numero) => lireFichier(adresseDocumentRecu(id, envoi, destinataire, numero))

async function lireFichier(chemin) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { credentials: 'include' })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  if (!reponse.ok) {
    const json = await reponse.json().catch(() => null)
    throw new ErreurSession(json?.code || 'SERVEUR', json?.detail || MESSAGE_ERREUR_SERVEUR)
  }
  return reponse.blob()
}
// SCRUM-220 : onglet Documents d'une session. GET -> { session, documents: [{ type, nom, source, generes }] } ;
// source : FORMATION (modèle de la formation) ou GENERIQUE (modèle générique, ou d'origine) (RG20)
export const documentsSession = (id) => appel(`/sessions/${encodeURIComponent(id)}/documents/`)
// POST -> 201 { type, source, nombre } ; 400 session sans apprenant / convention sans entreprise cliente
export const genererDocuments = (id, type) => appel(`/sessions/${encodeURIComponent(id)}/documents/${encodeURIComponent(type)}/generer`, {})
// PDF figé (RG22), téléchargé avec le cookie de connexion : jamais de lien public
export const adressePdf = (id, document) => `/sessions/${encodeURIComponent(id)}/documents/${encodeURIComponent(document)}/pdf`
// SCRUM-119 : formateurs du centre triés par nom, avec leur nombre de sessions, filtrés par `recherche` (nom ou e-mail)
export const listerFormateurs = (recherche = '') =>
  appel(recherche.trim() ? `/formateurs/?recherche=${encodeURIComponent(recherche.trim())}` : '/formateurs/')
// SCRUM-112 : apprenants du centre triés par nom, filtrés par `recherche` (nom, e-mail ou entreprise)
export const listerApprenants = (recherche = '') =>
  appel(recherche.trim() ? `/apprenants/?recherche=${encodeURIComponent(recherche.trim())}` : '/apprenants/')
// Entreprises clientes du centre (liste « Entreprise » de « Nouvel apprenant », SCRUM-112), triées par raison sociale,
// avec SIRET, ville, OPCO, interlocuteur et nombre de salariés, filtrées par `recherche` (raison sociale, SIRET ou ville, SCRUM-120)
export const listerEntreprises = (recherche = '') =>
  appel(recherche.trim() ? `/entreprises/?recherche=${encodeURIComponent(recherche.trim())}` : '/entreprises/')
// SCRUM-113 : jusqu'à 10 établissements de l'annuaire officiel (raison sociale, SIRET, forme juridique, code NAF,
// adresse, code postal, ville) dont la raison sociale ou le SIRET correspond au texte (3 caractères au moins)
export const rechercherAnnuaire = (texte) => appel(`/annuaire-entreprises/?recherche=${encodeURIComponent(texte.trim())}`)
// SCRUM-113 : POST /entreprises/ ; 409 SIRET_DEJA_ENREGISTRE si le SIRET est déjà enregistré dans le centre
export const creerEntreprise = (entreprise) => appel('/entreprises/', entreprise)
// SCRUM-295 : fiche complète d'une entreprise cliente (fenêtre « Modifier »), puis PUT de ses champs (mêmes règles
// qu'à la création, SIRET modifiable ; 409 SIRET_DEJA_ENREGISTRE)
export const ficheEntreprise = (id) => appel(`/entreprises/fiche/${encodeURIComponent(id)}/`)
export const modifierEntreprise = (id, entreprise) => appel(`/entreprises/fiche/${encodeURIComponent(id)}/`, entreprise, 'PUT')

// POST {prenom, nom, email} : formateur (SCRUM-26) ou apprenant (SCRUM-27)
const identite = (p) => ({ prenom: p.prenom.trim(), nom: p.nom.trim(), email: p.email.trim() })
// Formateur : + statut et NDA (obligatoire pour un sous-traitant, SCRUM-295) ; le NDA n'est envoyé que pour un
// sous-traitant (SCRUM-119) ; téléphone (SCRUM-295)
function corpsFormateur(p) {
  const statut = p.statut || ''
  return {
    ...identite(p), statut, numero_nda: statut === 'SOUS_TRAITANT' ? (p.numero_nda || '').trim() : '',
    specialites: (p.specialites || '').trim(), // SCRUM-298 : titre ou qualité
    telephone: (p.telephone || '').trim(),
  }
}
export const creerFormateur = (p) => appel('/formateurs/', corpsFormateur(p))
// SCRUM-295 : fiche d'un formateur (avec ses documents) et modification (PUT, mêmes champs qu'à la création)
export const ficheFormateur = (id) => appel(`/formateurs/${encodeURIComponent(id)}/`)
export const modifierFormateur = (id, p) => appel(`/formateurs/${encodeURIComponent(id)}/`, corpsFormateur(p), 'PUT')

// SCRUM-298 : PATCH /formateurs/<id>/ {specialites} -> le formateur mis à jour (titre ou qualité seulement)
export const modifierTitreFormateur = (id, specialites) =>
  appel(`/formateurs/${encodeURIComponent(id)}/`, { specialites: specialites.trim() }, 'PATCH')

// SCRUM-119 : POST /formateurs/<id>/documents/ (multipart : « fichier » et « type » CV ou DIPLOME), un fichier par appel
export async function ajouterDocumentFormateur(id, type, fichier) {
  const formulaire = new FormData()
  formulaire.append('type', type)
  formulaire.append('fichier', fichier)
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/formateurs/${id}/documents/`, { method: 'POST', credentials: 'include', body: formulaire })
  } catch {
    throw new ErreurSession('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) throw new ErreurSession(json?.code || 'ERREUR', json?.detail || 'Le fichier n’a pas pu être enregistré.')
  return json
}
// Apprenant : + téléphone, statut, entreprise cliente et poste (ces deux derniers pour un salarié seulement, SCRUM-112)
function corpsApprenant(p) {
  const salarie = p.statut === 'SALARIE'
  return {
    ...identite(p), telephone: (p.telephone || '').trim(), statut: p.statut,
    entreprise_id: salarie && p.entreprise_id ? Number(p.entreprise_id) : null, poste: salarie ? (p.poste || '').trim() : '',
  }
}
export const creerApprenant = (p) => appel('/apprenants/', corpsApprenant(p))
// SCRUM-295 : modification (PUT ; entreprise vide = détaché) et suppression (seulement sans session :
// 409 APPRENANT_RATTACHE « Rattaché à N session(s) : suppression impossible. » sinon)
export const modifierApprenant = (id, p) => appel(`/apprenants/${encodeURIComponent(id)}/`, corpsApprenant(p), 'PUT')
export const supprimerApprenant = (id) => appel(`/apprenants/${encodeURIComponent(id)}/`, null, 'DELETE')

// Formations proposées dans le formulaire : identifiant, intitulé, durée et modalité (reprises dans la session, SCRUM-166)
export async function listerFormations() {
  return (await appel('/formations/')).map((f) => ({
    id: f.id, intitule: f.intitule, duree: f.duree_heures === null ? '' : String(Number(f.duree_heures)), modalite: f.modalite || '',
  }))
}

// s : valeurs du formulaire (chaînes), formateurs et apprenants : identifiants cochés
// SCRUM-294 : plus de case FSE+ à la création (session non cofinancée) ; `brouillonId` : « Créer la session » depuis un
// brouillon (POST /sessions/brouillons/<id>/creer, mêmes données et contrôles)
export function creerSession(s, formateurs, apprenants, brouillonId = null) {
  const chemin = brouillonId ? `${urlBrouillon(brouillonId)}creer` : '/sessions/'
  return appel(chemin, {
    formation: Number(s.formation), date_debut: s.debut, date_fin: s.fin,
    duree_heures: s.duree.replaceAll(',', '.'), modalite: s.modalite,
    lieu: demandeLieu(s.modalite) ? s.lieu.trim() : '', lien_classe_virtuelle: demandeLien(s.modalite) ? s.lien.trim() : '',
    nombre_places: Number(s.places), formateurs, apprenants,
  })
}

// ---- Brouillons de session (SCRUM-294) ----
const urlBrouillon = (id) => `/sessions/brouillons/${encodeURIComponent(id)}/`
export const listerBrouillons = () => appel('/sessions/brouillons/')
export const supprimerBrouillon = (id) => appel(urlBrouillon(id), null, 'DELETE')
const vide = (texte) => (texte ?? '').trim() || null
// « Enregistrer le brouillon » : seule la formation est obligatoire ; champ vide ou invalide -> non enregistré (vide)
export function enregistrerBrouillon({ s, formateurs, apprenants, etape, id = null }) {
  const duree = Number((s.duree ?? '').replaceAll(',', '.'))
  const places = (s.places ?? '').trim()
  const corps = {
    formation: Number(s.formation), date_debut: vide(s.debut), date_fin: vide(s.fin), duree_heures: duree > 0 ? String(duree) : null,
    modalite: s.modalite, lieu: demandeLieu(s.modalite) ? s.lieu.trim() : '',
    lien_classe_virtuelle: demandeLien(s.modalite) ? s.lien.trim() : '',
    nombre_places: /^[1-9]\d*$/.test(places) ? Number(places) : null, etape_brouillon: etape, formateurs, apprenants,
  }
  return id ? appel(urlBrouillon(id), corps, 'PUT') : appel('/sessions/brouillons/', corps)
}
// Brouillon rouvert : valeurs du formulaire, personnes cochées et étape
export async function rouvrirBrouillon(id) {
  const b = await appel(urlBrouillon(id))
  return {
    s: {
      formation: String(b.formation), debut: b.date_debut || '', fin: b.date_fin || '',
      duree: b.duree_heures === null ? '' : String(Number(b.duree_heures)), places: b.nombre_places ? String(b.nombre_places) : '',
      modalite: b.modalite, lieu: b.lieu || '', lien: b.lien_classe_virtuelle || '',
    },
    formateurs: b.formateurs, apprenants: b.apprenants, etape: b.etape_brouillon || 1,
  }
}

// ---- Affichage ----

// "2026-11-18" -> "18/11/2026"
export const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '')
// "09:00:00" -> "09 h" ; "09:30" -> "09 h 30"
export function heureFr(h) {
  if (!h) return ''
  const [hh, mm] = h.split(':')
  return mm && mm !== '00' ? `${hh} h ${mm}` : `${hh} h`
}
const MOIS = ['JANV.', 'FÉVR.', 'MARS', 'AVR.', 'MAI', 'JUIN', 'JUIL.', 'AOÛT', 'SEPT.', 'OCT.', 'NOV.', 'DÉC.']
export const moisCourt = (iso) => MOIS[Number(iso.slice(5, 7)) - 1]
export const jour = (iso) => String(Number(iso.slice(8, 10)))

// « Du 18/11/2026 au 20/11/2026 · 09 h – 17 h » (heures : seulement pour les sessions créées avant SCRUM-166)
export function periode({ date_debut, date_fin, heure_debut, heure_fin }) {
  const heures = heure_debut && heure_fin ? ` · ${heureFr(heure_debut)} – ${heureFr(heure_fin)}` : ''
  return `Du ${dateFr(date_debut)} au ${dateFr(date_fin)}${heures}`
}

export const MODALITES = { PRESENTIEL: 'Présentiel', DISTANCIEL: 'Distanciel', MIXTE: 'Mixte' }
export const STATUTS = { PREVUE: 'Prévue' }
export const initiales = (p) => `${p.prenom[0] || ''}${p.nom[0] || ''}`.toUpperCase()

// ---- SCRUM-36 : modifier une session ----

// Valeurs actuelles de la session pour pré-remplir le formulaire (mêmes champs que l'étape 1 de la création), lues
// dans la liste des sessions (SCRUM-167) : la fiche ne renvoie ni la formation, ni la durée, ni le lien.
export async function valeursSession(id) {
  const s = (await listerSessions()).find((x) => String(x.id) === String(id))
  if (!s) throw new ErreurSession('SESSION_INTROUVABLE', 'Session introuvable')
  return {
    formation: String(s.formation), debut: s.date_debut, fin: s.date_fin,
    duree: s.duree_heures === null ? '' : String(Number(s.duree_heures)), places: String(s.nombre_places),
    modalite: s.modalite, lieu: s.lieu || '', lien: s.lien_classe_virtuelle || '', fse: Boolean(s.cofinancee_fse),
  }
}

// PUT /sessions/<id>/ : mêmes champs que la création -> la fiche à jour. SCRUM-294 : `personnes` = { formateurs,
// apprenants } (listes complètes d'identifiants) : remplacent ceux de la session ; la fiche porte alors `arrivees`
export function modifierSession(id, s, personnes = {}) {
  return appel(`/sessions/${encodeURIComponent(id)}/`, {
    formation: Number(s.formation), date_debut: s.debut, date_fin: s.fin,
    duree_heures: s.duree.replaceAll(',', '.'), modalite: s.modalite,
    lieu: demandeLieu(s.modalite) ? s.lieu.trim() : '', lien_classe_virtuelle: demandeLien(s.modalite) ? s.lien.trim() : '',
    cofinancee_fse: Boolean(s.fse), nombre_places: Number(s.places), ...personnes,
  }, 'PUT')
}

// SCRUM-196 : sessions du centre filtrées (GET /sessions/?recherche=&formation=&formateur=&modalite=&du=&au=, critères vides
// non envoyés : sans critère, la liste de la SCRUM-167)
export function rechercherSessions({ recherche = '', formation = '', formateur = '', modalite = '', du = '', au = '' } = {}) {
  const params = new URLSearchParams(Object.entries({ recherche: recherche.trim(), formation, formateur, modalite, du, au }).filter(([, v]) => v))
  const requete = params.toString()
  return appel(requete ? `/sessions/?${requete}` : '/sessions/')
}

// SCRUM-262 : exemplaires envoyés en signature pour la session et leur statut (onglet Documents)
export const signaturesSession = (id) => appel(`/sessions/${encodeURIComponent(id)}/signatures/`)
