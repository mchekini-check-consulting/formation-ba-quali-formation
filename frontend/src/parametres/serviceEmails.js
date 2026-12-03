// SCRUM-206 : bloc « E-mails » des Paramètres (adresse e-mail du centre, objet et texte des e-mails d'envoi).
// Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'
import { ErreurMetier } from '../formations/service'

export const MESSAGE_ENREGISTRE = 'Paramètres enregistrés.'

async function appeler(options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/organisme/emails/`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const erreur = new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'Les paramètres des e-mails n’ont pas pu être lus. Réessayez.')
    // Champs en erreur : { email_envoi: 'message', … }
    erreur.champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw erreur
  }
  return json
}

// GET /organisme/emails/ -> { email_envoi, objet_email, texte_email, standard: { objet_email, texte_email }, etiquettes }
export const lireParametresEmails = () => appeler()

// PUT /organisme/emails/ { email_envoi, objet_email, texte_email } -> les paramètres enregistrés
export const enregistrerParametresEmails = ({ email_envoi, objet_email, texte_email }) => appeler({
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email_envoi, objet_email, texte_email }),
})

// Même contrôle que le serveur (critère 2) : l'adresse est signalée avant tout envoi
export function erreurAdresse(adresse) {
  const valeur = (adresse || '').trim()
  if (!valeur) return 'L’adresse e-mail du centre est obligatoire.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valeur)) return 'L’adresse e-mail n’est pas au bon format (ex. contact@organisme.fr).'
  return null
}

// Insère l'étiquette à la place de la sélection du texte ; renvoie le nouveau texte et la position du curseur
export function insererEtiquette(texte, etiquette, debut = texte.length, fin = debut) {
  return { texte: texte.slice(0, debut) + etiquette + texte.slice(fin), curseur: debut + etiquette.length }
}
