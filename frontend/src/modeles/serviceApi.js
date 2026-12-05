// Modèles de documents (épic SCRUM-125) : appels à l'API Django (/modeles/...).
// Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'
import { ErreurMetier } from '../formations/service'

// Statuts d'un modèle (RG4) ; FORMATION : modèle de la formation (RG18, SCRUM-219)
export const STATUTS = { ORIGINE: 'Modèle d’origine', PERSONNALISE: 'Personnalisé', IMPORTE: 'Mon document', FORMATION: 'Modèle de la formation' }

// SCRUM-235 : GET /formulaires/?type=QUESTIONNAIRE|QUIZ -> { formulaires: [{ id (« origine-CODE » tant que l'organisme
// n'a pas sa version), code_origine, type, nom, statut, contenu, date_maj, nom_fichier_importe, variables }] }
export const listerFormulaires = (type) => lire(`/formulaires/?type=${encodeURIComponent(type)}`)
// SCRUM-236 : GET /formulaires/<id>/ -> la page (mêmes champs + nombre_questions, parametres) ;
// GET /formulaires/<id>/origine -> la version fournie (404 si le formulaire n'en a pas)
export const obtenirFormulaire = (id) => lire(`/formulaires/${encodeURIComponent(id)}/`)
export const obtenirOrigineFormulaire = (id) => lire(`/formulaires/${encodeURIComponent(id)}/origine`)
// SCRUM-241 (RG62) : « Rétablir le modèle d'origine » d'un questionnaire fourni, après confirmation
export const reinitialiserFormulaire = (id) => lire(`/formulaires/${encodeURIComponent(id)}/reinitialiser`, { method: 'POST' })
export const MESSAGE_ORIGINE_RETABLIE = 'Modèle d’origine rétabli.'
// SCRUM-241 (RG62) : le lien n'existe que pour un questionnaire fourni devenu « Personnalisé » ou « Mon questionnaire »
export const peutRetablirOrigine = (f) => Boolean(f.code_origine) && f.type === 'QUESTIONNAIRE'
  && ['PERSONNALISE', 'IMPORTE'].includes(f.statut)
// SCRUM-237 : PUT /formulaires/<id>/ { nom, contenu } -> la page enregistrée (au premier enregistrement d'un
// questionnaire fourni : la version de l'organisme, statut PERSONNALISE) ; 400 avec le message RG51
// SCRUM-238 : POST /formulaires/ { type, nom, contenu } -> 201 la page du formulaire créé (« Créé par vous »)
// SCRUM-239 : + parametres d'un quiz (RG57)
// SCRUM-242 (RG72) : + nom_fichier_importe après un import -> statut IMPORTE « Mon questionnaire / Mon quiz »
const corpsFormulaire = (donnees, parametres, nomFichierImporte) => JSON.stringify({
  ...donnees, ...(parametres ? { parametres } : {}), ...(nomFichierImporte ? { nom_fichier_importe: nomFichierImporte } : {}),
})
export const creerFormulaire = (type, { nom, contenu, parametres = null, nomFichierImporte = null }) => lire('/formulaires/', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: corpsFormulaire({ type, nom, contenu }, parametres, nomFichierImporte),
})
export const enregistrerFormulaire = (id, { nom, contenu, parametres = null, nomFichierImporte = null }) => lire(`/formulaires/${encodeURIComponent(id)}/`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: corpsFormulaire({ nom, contenu }, parametres, nomFichierImporte),
})

// SCRUM-242 : POST /formulaires/import (multipart : fichier, type) -> { titre, introduction, sections, nombre_questions,
// nom_fichier } : le formulaire détecté dans un fichier Word ou Excel, rien n'est enregistré (RG72)
export function importerFormulaire(type, fichier) {
  const formulaire = new FormData()
  formulaire.append('fichier', fichier)
  formulaire.append('type', type)
  return lire('/formulaires/import', { method: 'POST', body: formulaire })
}
// SCRUM-242 (RG71) : GET /formulaires/modele-import?type=… -> le modèle Excel à remplir
export const telechargerModeleImport = (type) => telechargerWord(`/formulaires/modele-import?type=${encodeURIComponent(type)}`,
  `Modele-import-${type === 'QUIZ' ? 'quiz' : 'questionnaire'}.xlsx`, 'Le modèle Excel n’a pas pu être téléchargé. Réessayez.')
// SCRUM-243 (RG77) : DELETE /formulaires/<id>/ -> 204 ; 403 FORMULAIRE_FOURNI, 409 FORMULAIRE_DUPLIQUE / FORMULAIRE_UTILISE
// (message du backend avec le vrai nombre de formations ou de sessions)
export const supprimerFormulaire = (id) => lire(`/formulaires/${encodeURIComponent(id)}/`, { method: 'DELETE' })
// Lien « Supprimer » : formulaire « Créé par vous » ou « Mon questionnaire / Mon quiz » sans modèle d'origine
export const peutSupprimer = (f) => !f.code_origine && ['CREE', 'IMPORTE'].includes(f.statut)
const auPluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`
// Refus dès le clic (prototype) : même message que le backend
export const messageDuplique = (nom, n) => `« ${nom} » a été dupliqué pour ${auPluriel(n, 'formation')} : il ne peut pas être supprimé.`
export const messageSupprime = (nom) => `« ${nom} » supprimé.`

// RG44 / RG50 : étiquette d'une carte, seulement si le formulaire a changé (rien pour un modèle d'origine)
export function statutFormulaire({ type, statut }) {
  if (statut === 'PERSONNALISE') return 'Personnalisé'
  if (statut === 'IMPORTE') return type === 'QUIZ' ? 'Mon quiz' : 'Mon questionnaire'
  if (statut === 'CREE') return 'Créé par vous'
  if (statut === 'NOUVEAU') return 'Nouveau' // SCRUM-238 : pas encore enregistré
  if (statut === 'FORMATION') return STATUTS.FORMATION // SCRUM-240 : copie propre à une formation (page seulement)
  return null
}

// Appel avec le cookie de connexion : le backend ne lit et n'écrit que les données du compte connecté
async function lire(chemin, options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  // 413 : envoi refusé avant le backend (limite d'un proxy) ; message clair au lieu d'une erreur technique
  if (reponse.status === 413) throw new ErreurMetier('FICHIER_TROP_VOLUMINEUX', 'Le fichier est trop volumineux pour être envoyé (10 Mo maximum).')
  // 401 NON_CONNECTE, 404 MODELE_INTROUVABLE, 400 CONTENU_INVALIDE / FORMAT_INVALIDE… : le message du backend (avec « Se connecter » pour le 401)
  if (!reponse.ok) throw new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'Les modèles n’ont pas pu être chargés. Réessayez.')
  return json
}

// SCRUM-234 : GET /bibliotheque/ -> { formations: [{ id, intitule }] } : formations (hors archivées) qui ont au moins
// un élément propre, par ordre alphabétique
export const listerBibliotheque = () => lire('/bibliotheque/')

// SCRUM-211/212 : GET /modeles/ -> { modeles: [{ type, nom, statut, contenu, date_maj, variables }] }
export const listerModeles = () => lire('/modeles/')

// SCRUM-211 : GET /modeles/<type> -> { type, nom, statut, contenu, variables: [{ code, libelle }] }
export const obtenirModele = (type) => lire(`/modeles/${encodeURIComponent(type)}`)

// SCRUM-214 : GET /variables/ -> [{ code, libelle, categorie, exemple }], catégories dans l'ordre de RG10
export const listerVariables = () => lire('/variables/')

// SCRUM-213 : PUT /modeles/<type> { contenu } -> le modèle enregistré (PERSONNALISE) + formations_avec_leur_modele
// (SCRUM-244 RG25 : intitulés des formations qui gardent leur propre modèle, triés)
// SCRUM-215 : après un import Word, + nom_fichier_importe -> statut IMPORTE « Mon document »
// SCRUM-249 : + signature d'un document à signer ({ signataires, ordre, verification, expiration_jours, relance_jours }
// ou null) ; `undefined` : champ non envoyé, la signature enregistrée est gardée
export const enregistrerModele = (type, contenu, nomFichierImporte = null, signature = undefined) => lire(`/modeles/${encodeURIComponent(type)}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ contenu, ...(nomFichierImporte ? { nom_fichier_importe: nomFichierImporte } : {}),
    ...(signature === undefined ? {} : { signature }) }),
})

// SCRUM-215 : POST /modeles/<type>/import (multipart, champ « fichier ») -> { contenu, nom_fichier } ; rien n'est enregistré
export function importerWord(type, fichier) {
  const formulaire = new FormData()
  formulaire.append('fichier', fichier)
  return lire(`/modeles/${encodeURIComponent(type)}/import`, { method: 'POST', body: formulaire })
}

// SCRUM-217 : GET /modeles/<type>/origine -> le modèle d'origine en lecture seule { type, nom, statut, contenu, variables }
export const obtenirOrigine = (type) => lire(`/modeles/${encodeURIComponent(type)}/origine`)

// SCRUM-217 : POST /modeles/<type>/reinitialiser -> le modèle rétabli (statut ORIGINE), sans passer par « Enregistrer » (RG8)
export const retablirOrigine = (type) => lire(`/modeles/${encodeURIComponent(type)}/reinitialiser`, { method: 'POST' })
export const MESSAGE_RETABLI = 'Modèle d’origine rétabli. Les modèles de la formation déjà créés ne changent pas.'

// SCRUM-218 : GET /modeles/<type>/formations -> { disponibles, deja_crees : [{ id, intitule }] } (hors archivées)
export const formationsPourDuplication = (type) => lire(`/modeles/${encodeURIComponent(type)}/formations`)

// SCRUM-218 : POST /formations/<id>/modeles/<type>/ { contenu, nom_fichier_importe?, signature? } -> 201 le modèle de
// la formation ; 409 MODELE_FORMATION_EXISTANT si elle a déjà le sien (RG16). Signature des modèles de la formation :
// `undefined` = champ non envoyé (la copie prend la signature du document type)
export const creerModeleFormation = (formation, type, contenu, nomFichierImporte = null, signature = undefined) => lire(
  `/formations/${encodeURIComponent(formation)}/modeles/${encodeURIComponent(type)}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contenu, ...(nomFichierImporte ? { nom_fichier_importe: nomFichierImporte } : {}),
      ...(signature === undefined ? {} : { signature }) }),
  })
export const messageCreationFormation = (intitule) => `Modèle de la formation « ${intitule} » créé.`

// SCRUM-240 : copies d'un questionnaire ou d'un quiz propres à une formation (RG59 à RG61)
// GET /formulaires/<id>/formations -> { disponibles, deja_crees } (fenêtre « Dupliquer »)
export const formationsPourDuplicationFormulaire = (id) => lire(`/formulaires/${encodeURIComponent(id)}/formations`)
// POST /formations/<id>/formulaires/<id_formulaire>/ { contenu, parametres? } -> 201 la copie ; 409 si elle existe déjà
export const creerCopie = (formation, source, { contenu, parametres = null }) => lire(
  `/formations/${encodeURIComponent(formation)}/formulaires/${encodeURIComponent(source)}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parametres ? { contenu, parametres } : { contenu }),
  })
// GET /formations/<id>/formulaires/ -> { formation, formulaires (copies, avec `different`) }
export const formulairesDeLaFormation = (formation) => lire(`/formations/${encodeURIComponent(formation)}/formulaires/`)
// POST /formations/<id>/formulaires/<id_formulaire>/reinitialiser -> la copie, avec le contenu de la Bibliothèque
export const reinitialiserCopie = (formation, source) => lire(
  `/formations/${encodeURIComponent(formation)}/formulaires/${encodeURIComponent(source)}/reinitialiser`, { method: 'POST' })
const termeBibliotheque = (type) => (type === 'QUIZ' ? 'quiz de la Bibliothèque' : 'questionnaire de la Bibliothèque')
export const messageCopieRetablie = (type, intitule) => `Contenu du ${termeBibliotheque(type)} rétabli pour la formation « ${intitule} ».`
// RG59 (comme RG25) : message après « Enregistrer » d'un formulaire de la Bibliothèque qui a des copies
export function messageEnregistrementFormulaire({ type, formations_avec_leur_copie: formations = [] }) {
  const debut = type === 'QUIZ' ? 'Quiz enregistré.' : 'Questionnaire enregistré.'
  const noms = formations.map((f) => `« ${f} »`).join(', ')
  if (formations.length === 0) return debut
  if (formations.length === 1) return `${debut} La formation ${noms} garde son propre modèle.`
  return `${debut} Les formations ${noms} gardent leur propre modèle.`
}

// SCRUM-219, SCRUM-247 : GET /formations/<id>/modeles/ -> { formation, modeles (statut FORMATION) }
export const dossierFormation = (formation) => lire(`/formations/${encodeURIComponent(formation)}/modeles/`)

const adresseModeleFormation = (formation, type) => `/formations/${encodeURIComponent(formation)}/modeles/${encodeURIComponent(type)}/`

// SCRUM-219 : GET /formations/<id>/modeles/<type>/ -> le modèle de la formation (formation, contenu, variables…)
export const obtenirModeleFormation = (formation, type) => lire(adresseModeleFormation(formation, type))

// SCRUM-219 : PUT /formations/<id>/modeles/<type>/ { contenu, nom_fichier_importe?, signature? } -> le modèle
// enregistré ; signature des modèles de la formation : null = retirée, `undefined` = champ non envoyé (gardée)
export const enregistrerModeleFormation = (formation, type, contenu, nomFichierImporte = null, signature = undefined) => lire(
  adresseModeleFormation(formation, type), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contenu, ...(nomFichierImporte ? { nom_fichier_importe: nomFichierImporte } : {}),
      ...(signature === undefined ? {} : { signature }) }),
  })
export const messageEnregistrementFormation = (intitule) => `Document enregistré pour la formation « ${intitule} ».`

// SCRUM-219 : POST /formations/<id>/modeles/<type>/reinitialiser -> le modèle de la formation, dont le contenu est
// maintenant celui du modèle générique actuel (RG19) ; il reste dans le dossier de la formation
export const retablirGenerique = (formation, type) => lire(`${adresseModeleFormation(formation, type)}reinitialiser`, { method: 'POST' })
export const messageGeneriqueRetabli = (intitule) => `Contenu du document type rétabli pour la formation « ${intitule} ».`

// SCRUM-219 : GET /formations/<id>/modeles/<type>/export.docx -> le modèle de la formation enregistré en Word
export const adresseExportWordFormation = (formation, type) => `${adresseModeleFormation(formation, type)}export.docx`

// SCRUM-216 : GET /modeles/<type>/export.docx -> la dernière version ENREGISTRÉE en Word (variables {{code}}, RG9)
export const adresseExportWord = (type) => `/modeles/${encodeURIComponent(type)}/export.docx`
export const nomFichierWord = (nom) => `Modèle - ${nom}.docx`

// Téléchargement d'un fichier du backend sous `nomFichier` (accents compris) ; réutilisable (SCRUM-219 ; PDF : SCRUM-220)
export async function telechargerWord(chemin, nomFichier, messageErreur = 'Le fichier Word n’a pas pu être téléchargé. Réessayez.') {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { credentials: 'include' })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  if (!reponse.ok) {
    const json = await reponse.json().catch(() => null)
    throw new ErreurMetier(json?.code || 'ERREUR', json?.detail || messageErreur)
  }
  const adresse = URL.createObjectURL(await reponse.blob())
  const lien = document.createElement('a')
  lien.href = adresse
  lien.download = nomFichier
  document.body.append(lien)
  lien.click()
  lien.remove()
  setTimeout(() => URL.revokeObjectURL(adresse), 1000)
}

// SCRUM-244 (maquette SCRUM-244-2, RG25) : message après « Enregistrer » un document type ; il cite les formations qui
// gardent leur propre modèle ; sans formation concernée, seulement la confirmation
export function messageEnregistrement({ formations_avec_leur_modele: formations = [] }) {
  const noms = formations.map((f) => `« ${f} »`).join(', ')
  if (formations.length === 0) return 'Document type enregistré.'
  if (formations.length === 1) return `Document type enregistré. La formation ${noms} garde son propre modèle.`
  return `Document type enregistré. Les formations ${noms} gardent leur propre modèle.`
}

// Bibliothèque « Créer un document » pour une formation (RG-M30 à RG-M33)
// Formations proposées dans la fenêtre : celles de l'organisme, hors archivées, triées par nom
export async function listerFormationsActives() {
  const formations = await lire('/formations/')
  return formations.filter((f) => f.statut !== 'ARCHIVEE')
    .sort((a, b) => a.intitule.localeCompare(b.intitule, 'fr', { sensitivity: 'base' }))
}
// POST /formations/<id>/documents/ { type, depart, nom?, modele?, contenu, signature?, parametres? } au premier
// « Enregistrer » (RG-M33 : rien n'est créé avant) -> 201 l'élément créé
export const creerElementFormation = (formation, corps) => lire(`/formations/${encodeURIComponent(formation)}/documents/`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
})
// Document créé à partir de zéro (RG-M31) : GET / PUT /formations/<id>/documents/<n°>/ ; Word : export.docx
const adresseDocumentFormation = (formation, id) => `/formations/${encodeURIComponent(formation)}/documents/${encodeURIComponent(id)}/`
export const obtenirDocumentFormation = (formation, id) => lire(adresseDocumentFormation(formation, id))
export const enregistrerDocumentFormation = (formation, id, contenu, nomFichierImporte = null, signature = undefined) => lire(
  adresseDocumentFormation(formation, id), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contenu, ...(nomFichierImporte ? { nom_fichier_importe: nomFichierImporte } : {}),
      ...(signature === undefined ? {} : { signature }) }),
  })
export const adresseExportWordDocumentFormation = (formation, id) => `${adresseDocumentFormation(formation, id)}export.docx`
export const messageElementCree = (nom, intitule) => `« ${nom} » créé pour la formation « ${intitule} ».`

// SCRUM-262 : « Envoyer pour signature » depuis la Bibliothèque. GET /signatures/preparer -> la fenêtre (sessions, version
// qui part, personnes, signataires, réglages, blocage) ; POST /signatures/ -> { session_id, envoyes, echecs } ;
// PUT /signatures/personnes/<clé>/ : « Compléter » (enregistré dans la fiche de la personne)
const json = (methode, corps) => ({ method: methode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) })
export function preparerSignature({ reference, formation = null, session = null }) {
  const parametres = new URLSearchParams({ reference })
  if (formation) parametres.set('formation', formation)
  if (session) parametres.set('session', session)
  return lire(`/signatures/preparer?${parametres}`)
}
export const envoyerSignature = (corps) => lire('/signatures/', json('POST', corps))
export const completerPersonne = (cle, donnees) => lire(`/signatures/personnes/${encodeURIComponent(cle)}/`, json('PUT', donnees))
