// SCRUM-262 « Envoyer un document pour signature depuis la Bibliothèque » : règles de la fenêtre (sans affichage)
import { estSignable, signataire } from './reglesSignature'

// RG-S07, RG-M34 : bouton sur un document à signer déjà enregistré (pas sur un brouillon, RG-M33) : document type ou
// copie d'un document à signer, document créé pour une formation avec « Ce document doit être signé » (RG-M32)
export const envoiPossible = (modele, nouveau) =>
  !nouveau && (estSignable(modele.type) || (modele.origine === 'CREE' && Boolean(modele.signature)))
// « Enregistrer » reste le bouton principal sauf quand « Envoyer pour signature » le suit
export const classeEnregistrer = (modele, nouveau) => (envoiPossible(modele, nouveau) ? 'btn btn-line' : 'btn btn-primary')

// RG-S04 : titre de la liste des personnes concernées
export const TITRES_PERSONNES = { apprenants: 'Apprenants', particuliers: 'Particuliers', entreprises: 'Entreprises', formateurs: 'Formateur' }
// Message quand rien n'est coché
export const A_COCHER = { entreprises: 'Cochez au moins une entreprise.', formateurs: 'Cochez le formateur.' }
export const A_COCHER_DEFAUT = 'Cochez au moins un apprenant.'

// RG-S10, RG-S19 : informations manquantes visibles ; le téléphone ne manque que pour un code par SMS
export const manquesVisibles = (personne, verification) =>
  personne.manques.filter((m) => m.champ !== 'telephone' || verification === 'sms')

// RG-S05, RG-S10 : une personne peut être cochée si elle n'a pas déjà une demande active et qu'il ne lui manque rien
export const cochable = (personne, verification) => !personne.deja_envoye && manquesVisibles(personne, verification).length === 0

// Personnes cochées par défaut : toutes celles qui peuvent l'être
export const cochablesParDefaut = (personnes, verification) =>
  personnes.filter((p) => cochable(p, verification)).map((p) => p.cle)

// « Compléter » : la fiche à compléter et ses champs ({ cle, champs }), ou null si rien ne se complète ici
export function aCompleter(personne, verification) {
  const manques = manquesVisibles(personne, verification).filter((m) => m.cle)
  if (!manques.length) return null
  const cle = manques[0].cle
  return { cle, champs: manques.filter((m) => m.cle === cle) }
}

// Libellé de la pastille grise
export const libelleManque = (personne, verification) =>
  `Information manquante : ${manquesVisibles(personne, verification)[0].libelle}`

// RG-S17 : document signé par l'organisme seul : « Signer et envoyer »
export function libelleBouton(organismeSeul, nombre) {
  if (organismeSeul) return nombre ? `Signer et envoyer à ${nombre}` : 'Signer et envoyer'
  return nombre ? `Envoyer ${nombre} pour signature` : 'Envoyer pour signature'
}

// RG-S16 : « Qui signe chaque copie ? » quand l'ordre est libre (ou une seule personne)
export function resumeSignataires(ordre, ordonne) {
  const noms = ordre.map((code) => signataire(code).carte)
  if (ordre.length < 2) return `${noms[0]}.`
  return ordonne ? noms.join(' puis ') : `${noms.join(' · ')} — dans n’importe quel ordre.`
}

// Phrase sous la liste
export function note({ organismeSeul, nombre, famille }) {
  if (!nombre) return A_COCHER[famille] || A_COCHER_DEFAUT
  if (organismeSeul) {
    const qui = nombre > 1 ? `chacun des ${nombre} apprenants reçoit` : 'l’apprenant reçoit'
    return `Vous signez une seule fois pour toute la session, puis ${qui} son exemplaire signé, rempli avec ses informations.`
  }
  const debut = nombre > 1 ? `${nombre} exemplaires vont partir, un par personne cochée. Chacun` : '1 exemplaire va partir. La personne'
  return `${debut} reçoit son propre lien et signe sa copie, remplie avec ses informations.`
}

// Message après l'envoi, affiché dans la Session
export function messageEnvoye({ envoyes, echecs, noms_echecs: nomsEchecs = [] }) {
  const debut = envoyes > 1 ? `${envoyes} exemplaires envoyés pour signature.` : '1 exemplaire envoyé pour signature.'
  return echecs ? `${debut} Pas envoyé (Yousign ne répond pas) : ${nomsEchecs.join(', ')}.` : debut
}

// Corps de « Envoyer » (RG-S16, RG-S18 : ordre et réglages de cet envoi seulement)
export const corpsEnvoi = ({ reference, formation, session, coches, ordre, reglages }) =>
  ({ reference, formation, session, personnes: coches, signataires: ordre, reglages })

// Session dans la liste : « Management d'équipe · 12/01/2027 au 13/01/2027 »
export function libelleSession(s, dateFr) {
  const dates = s.date_debut === s.date_fin ? dateFr(s.date_debut) : `${dateFr(s.date_debut)} au ${dateFr(s.date_fin)}`
  return `${s.formation} · ${dates}`
}
