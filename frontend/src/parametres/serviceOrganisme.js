// SCRUM-304 : rubriques « Identité du centre », « Contacts et référents » et « Conditions de vente » des Paramètres.
// Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'
import { ErreurMetier } from '../formations/service'

async function appeler(chemin, options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/organisme/parametres/${chemin}`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const erreur = new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'Les informations du centre n’ont pas pu être lues. Réessayez.')
    // Champs en erreur : { raison_sociale: 'message', … }
    erreur.champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw erreur
  }
  return json
}

// GET /organisme/parametres/ -> { identite, contacts, conditions_vente, etat: { pourcentage, manquants } }
export const lire = () => appeler('')

// PUT /organisme/parametres/ { section, valeurs } -> les valeurs enregistrées et le nouvel état
export const enregistrer = (section, valeurs) => appeler('', {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ section, valeurs }),
})

// GET /organisme/parametres/etat/ -> { pourcentage, manquants: { identite, contacts, conditions_vente } } (tuiles)
export const lireEtat = () => appeler('etat/')

// Mêmes contrôles que le serveur (et que la première connexion) : obligatoires, longueur, NDA de 11 chiffres, e-mail
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export function erreursSection(champs, saisie) {
  const erreurs = {}
  for (const { nom, requis, max } of champs) {
    const valeur = (saisie[nom] || '').trim()
    if (requis && !valeur) erreurs[nom] = requis
    else if (max && valeur.length > max) erreurs[nom] = `${max} caractères maximum`
  }
  const nda = (saisie.numero_declaration_activite || '').replaceAll(' ', '')
  if (!erreurs.numero_declaration_activite && nda && !/^\d{11}$/.test(nda)) {
    erreurs.numero_declaration_activite = 'Le N° de déclaration d’activité doit contenir 11 chiffres'
  }
  const email = (saisie.email_contact || '').trim()
  if (!erreurs.email_contact && email && !EMAIL.test(email)) erreurs.email_contact = 'Adresse e-mail invalide'
  return erreurs
}

// Tuile d'une rubrique : « ● n informations à compléter » ; rien s'il ne manque rien (« Modifier → »)
export function etatTuile(manquants) {
  if (!manquants) return null
  return { type: 'a-completer', texte: manquants === 1 ? '1 information à compléter' : `${manquants} informations à compléter` }
}
