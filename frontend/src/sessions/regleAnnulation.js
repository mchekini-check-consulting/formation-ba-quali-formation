// SCRUM-32 « Annuler une session » : règles de l'en-tête de la fiche (menu « ⋯ », badge « Annulée »), de la fenêtre
// d'avertissement (maquettes 32_3 et 32_4) et du bandeau de la session annulée (32_5).
import { dateFr } from './serviceApi'

export const MOTIF_COMMENCEE = 'Impossible : la session a commencé.'
export const GROUPES = [
  { cle: 'apprenants', categorie: 'APPRENANT', titre: 'Apprenants' },
  { cle: 'entreprises', categorie: 'ENTREPRISE', titre: 'Entreprises' },
  { cle: 'formateurs', categorie: 'FORMATEUR', titre: 'Formateurs' },
]

export const estAnnulee = (session) => session?.statut === 'ANNULEE'

// Commencée dès son premier jour (heure de Paris) : même règle que « En cours » dans la liste des sessions
export const commencee = (session, aujourdhui) => session.date_debut <= aujourdhui

// « Vous êtes sur le point d'annuler cette session du 11/01/2027 au 12/01/2027. »
export const texteAvertissement = (session) =>
  `Vous êtes sur le point d’annuler cette session du ${dateFr(session.date_debut)} au ${dateFr(session.date_fin)}.`

export function texteEnvois(n) {
  if (n === 0) return 'Aucun envoi non parti à annuler.'
  return n > 1 ? `${n} envois non partis seront annulés.` : '1 envoi non parti sera annulé.'
}

// Tous les destinataires possibles cochés par défaut : { 'APPRENANT-3': true, … }
export function cochesInitiales(destinataires) {
  const coches = {}
  GROUPES.forEach(({ cle, categorie }) => (destinataires[cle] || []).forEach((p) => { coches[`${categorie}-${p.id}`] = true }))
  return coches
}

// Corps de POST /sessions/<id>/annuler : destinataires cochés seulement si « Prévenir par e-mail » est cochée
export function corpsAnnulation(prevenir, destinataires, coches) {
  if (!prevenir) return { prevenir: false, destinataires: [] }
  const choisis = []
  GROUPES.forEach(({ cle, categorie }) => (destinataires[cle] || []).forEach((p) => {
    if (coches[`${categorie}-${p.id}`]) choisis.push({ categorie, id: p.id })
  }))
  return { prevenir: true, destinataires: choisis }
}

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`

// Message de confirmation après l'annulation
export function messageAnnulation(session, { annules, email }) {
  const parties = [`La session « ${session.formation_intitule} » est annulée`]
  if (annules) parties.push(` : ${pluriel(annules, 'envoi annulé', 'envois annulés')}`)
  let texte = `${parties.join('')}.`
  if (email?.motif) texte += ` L’e-mail d’annulation n’est pas parti : ${email.motif}`
  else if (email) {
    texte += ` E-mail d’annulation envoyé à ${pluriel(email.envoyes, 'destinataire', 'destinataires')}`
    texte += email.echecs ? ` (${pluriel(email.echecs, 'échec', 'échecs')}).` : '.'
  }
  return texte
}

// Bandeau de la session annulée : « Session annulée le 08/12/2026. »
export const titreBandeau = (session) =>
  (session.date_annulation ? `Session annulée le ${dateFr(session.date_annulation)}.` : 'Session annulée.')
export const TEXTE_BANDEAU = 'La fiche est en lecture seule. Aucun envoi ne partira.'
