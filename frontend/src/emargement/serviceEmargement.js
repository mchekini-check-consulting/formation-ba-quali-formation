// Émargement, lot A (SCRUM-263 à 265) : appels à l'API Django. Côté organisme : /sessions/<id>/emargement/... et
// /organisme/emargement/ ; sans compte : /emargement/formateur/<lien>/... (écran du formateur) et
// /emargement/scan/<jeton>/ (QR code scanné par l'apprenant).
import { apiBase } from '../api'

export class ErreurEmargement extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

async function appel(chemin, { methode = 'GET', corps } = {}) {
  const options = { method: methode, credentials: 'include' }
  if (corps !== undefined) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(corps)
  }
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, options)
  } catch {
    throw new ErreurEmargement('RESEAU', 'Le serveur ne répond pas : vérifiez votre connexion.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) throw new ErreurEmargement(json?.code || 'ERREUR', json?.detail || 'Une erreur est survenue. Réessayez.')
  return json
}

const session = (id) => `/sessions/${encodeURIComponent(id)}/emargement/`
const feuille = (id, f) => `${session(id)}${encodeURIComponent(f)}/`

// Côté organisme
export const feuillesSession = (id) => appel(session(id))
export const feuilleSession = (id, f) => appel(feuille(id, f))
export const lancerDepuisCompte = (id, f, signature) => appel(`${feuille(id, f)}lancer`, { methode: 'POST', corps: { signature } })
export const qrDepuisCompte = (id, f) => appel(`${feuille(id, f)}qr`)
const lien = (id, formateur) => `/sessions/${encodeURIComponent(id)}/formateurs/${encodeURIComponent(formateur)}/lien`
export const lienFormateur = (id, formateur) => appel(lien(id, formateur))
export const renvoyerLienFormateur = (id, formateur) => appel(lien(id, formateur), { methode: 'POST', corps: {} })
export const lireParametres = () => appel('/organisme/emargement/')
export const enregistrerParametres = (modifs) => appel('/organisme/emargement/', { methode: 'PUT', corps: modifs })

// Écran du formateur, par son lien personnel (sans compte)
const ecran = (l) => `/emargement/formateur/${encodeURIComponent(l)}/`
export const ecranFormateur = (l) => appel(ecran(l))
export const feuilleFormateur = (l, f) => appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/`)
export const lancerParLien = (l, f, signature) => appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/lancer`,
  { methode: 'POST', corps: { signature } })
export const qrParLien = (l, f) => appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/qr`)

// QR code scanné par l'apprenant ; SCRUM-268 : puis son téléphone, avec le laissez-passer du scan (le cookie du
// téléphone reconnu part avec chaque appel, credentials: 'include')
export const scannerQr = (jeton) => appel(`/emargement/scan/${encodeURIComponent(jeton)}/`)
const presence = (acces) => `/emargement/presence/${encodeURIComponent(acces)}/`
export const etatPresence = (acces) => appel(presence(acces))
export const demanderCode = (acces, apprenant) => appel(`${presence(acces)}code`, { methode: 'POST', corps: { apprenant } })
export const verifierCode = (acces, apprenant, code) =>
  appel(`${presence(acces)}verifier`, { methode: 'POST', corps: { apprenant, code } })
export const pasMoi = (acces) => appel(`${presence(acces)}pas-moi`, { methode: 'POST', corps: {} })
export const signerPresence = (acces, signature) => appel(`${presence(acces)}signer`, { methode: 'POST', corps: { signature } })

// SCRUM-269 (RG-E13) : lien personnel de l'apprenant (sans code ni cookie) et « Envoyer le lien » (gestionnaire, formateur)
const lienPerso = (l) => `/emargement/lien/${encodeURIComponent(l)}/`
export const lienApprenant = (l) => appel(lienPerso(l))
export const signerParLien = (l, signature) => appel(`${lienPerso(l)}signer`, { methode: 'POST', corps: { signature } })
export const envoyerLienDepuisCompte = (id, f, apprenant) =>
  appel(`${feuille(id, f)}apprenants/${encodeURIComponent(apprenant)}/lien`, { methode: 'POST', corps: {} })
// SCRUM-270 : suivi en direct (toutes les 5 secondes) et départ anticipé ({ heure: "15:30" } ; null : retiré)
export const suiviDepuisCompte = (id, f) => appel(`${feuille(id, f)}suivi`)
export const suiviParLien = (l, f) => appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/suivi`)
export const departDepuisCompte = (id, f, apprenant, heure) =>
  appel(`${feuille(id, f)}apprenants/${encodeURIComponent(apprenant)}/depart`, { methode: 'PUT', corps: { heure } })
export const departParLien = (l, f, apprenant, heure) =>
  appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/apprenants/${encodeURIComponent(apprenant)}/depart`,
    { methode: 'PUT', corps: { heure } })
// SCRUM-271 : clôture ({ confirme } ; 409 CONFIRMATION_REQUISE avant l'heure de fin) et commentaire d'une feuille
// non émargée (gestionnaire)
export const cloturerDepuisCompte = (id, f, confirme) => appel(`${feuille(id, f)}cloturer`, { methode: 'POST', corps: { confirme } })
export const cloturerParLien = (l, f, confirme) =>
  appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/cloturer`, { methode: 'POST', corps: { confirme } })
export const commenterFeuille = (id, f, commentaire) => appel(`${feuille(id, f)}commentaire`, { methode: 'PUT', corps: { commentaire } })
// SCRUM-271 (2/2) : feuille PDF (affichée) et preuves (téléchargées), gestionnaire seulement ; présences d'un apprenant
export async function fichierFeuille(id, f, quoi) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${feuille(id, f)}${quoi === 'preuves' ? 'preuves.pdf' : 'feuille.pdf'}`, { credentials: 'include' })
  } catch {
    throw new ErreurEmargement('RESEAU', 'Le serveur ne répond pas : vérifiez votre connexion.')
  }
  if (!reponse.ok) {
    const json = await reponse.json().catch(() => null)
    throw new ErreurEmargement(json?.code || 'ERREUR', json?.detail || 'Le fichier n’a pas pu être ouvert. Réessayez.')
  }
  return reponse.blob()
}
// Preuves de signature à l'écran (onglet « Preuves » de la fenêtre de la feuille ; adresse IP masquée)
export const preuvesFeuille = (id, f) => appel(`${feuille(id, f)}preuves`)
export const presencesApprenant = (apprenant) => appel(`/apprenants/${encodeURIComponent(apprenant)}/presences`)
export const envoyerLienParLien = (l, f, apprenant) =>
  appel(`${ecran(l)}feuilles/${encodeURIComponent(f)}/apprenants/${encodeURIComponent(apprenant)}/lien`, { methode: 'POST', corps: {} })

// SCRUM-266 : modifier la feuille (gestionnaire) : retirer, chercher et ajouter un apprenant, changer de formateur
export const retirerApprenant = (id, f, apprenant) =>
  appel(`${feuille(id, f)}apprenants/${encodeURIComponent(apprenant)}/retirer`, { methode: 'POST', corps: {} })
export const chercherApprenants = (id, f, q) => appel(`${feuille(id, f)}apprenants/?q=${encodeURIComponent(q)}`)
export const ajouterApprenant = (id, f, corps) => appel(`${feuille(id, f)}apprenants/`, { methode: 'POST', corps })
export const chercherFormateurs = (id, f, q) => appel(`${feuille(id, f)}formateur/?q=${encodeURIComponent(q)}`)
export const changerFormateur = (id, f, corps) => appel(`${feuille(id, f)}formateur/`, { methode: 'POST', corps })
// SCRUM-267 (RG-E50) : horaires et lieu d'une demi-journée
export const modifierHoraires = (id, f, corps) => appel(`${feuille(id, f)}horaires`, { methode: 'POST', corps })
export const listerEntreprisesCentre = () => appel('/entreprises/')

// SCRUM-267 (RG-E49) : modèle de la feuille pour la session : { source: FORMATION, modele } ou { source: DEFAUT } ;
// import d'un .docx (multipart, champ « fichier »)
export const choisirModeleFeuille = (id, f, corps) => appel(`${feuille(id, f)}modele`, { methode: 'POST', corps })
export async function importerModeleFeuille(id, f, fichier) {
  const donnees = new FormData()
  donnees.append('fichier', fichier)
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${feuille(id, f)}modele/import`, { method: 'POST', credentials: 'include', body: donnees })
  } catch {
    throw new ErreurEmargement('RESEAU', 'Le serveur ne répond pas : vérifiez votre connexion.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) throw new ErreurEmargement(json?.code || 'ERREUR', json?.detail || 'Le fichier n’a pas pu être importé.')
  return json
}

// SCRUM-274 (RG-E33) : état de présence de la session (PDF ou Excel), téléchargé
export async function telechargerEtatPresence(sessionId, format) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/sessions/${encodeURIComponent(sessionId)}/etat-presence.${format}`, { credentials: 'include' })
  } catch {
    throw new ErreurEmargement('RESEAU', 'Le serveur ne répond pas : vérifiez votre connexion.')
  }
  if (!reponse.ok) {
    const json = await reponse.json().catch(() => null)
    throw new ErreurEmargement(json?.code || 'ERREUR', json?.detail || 'L’état de présence n’a pas pu être téléchargé. Réessayez.')
  }
  const adresse = URL.createObjectURL(await reponse.blob())
  const lien = document.createElement('a')
  lien.href = adresse
  lien.download = `État de présence.${format}`
  document.body.append(lien)
  lien.click()
  lien.remove()
  setTimeout(() => URL.revokeObjectURL(adresse), 1000)
}
