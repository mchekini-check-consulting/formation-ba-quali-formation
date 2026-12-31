// SCRUM-299 : rubrique « Facturation » des Paramètres (identité légale, banque, TVA, affichage des montants, valeurs
// par défaut). Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'
import { ErreurMetier } from '../formations/service'

export const MESSAGE_ENREGISTRE = 'Paramètres de facturation enregistrés'

async function appeler(chemin, options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/organisme/facturation/${chemin}`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const erreur = new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'Les paramètres de facturation n’ont pas pu être lus. Réessayez.')
    // Champs en erreur : { iban: 'message', … }
    erreur.champs = Object.fromEntries((json?.erreurs || []).map((e) => [e.champ, e.message]))
    throw erreur
  }
  return json
}

// GET /organisme/facturation/ -> { forme_juridique, capital_social, rcs, tva_intracommunautaire, iban, bic, exonere_tva,
// affichage_montants, delai_paiement, indemnite_recouvrement, penalites_retard, complet, siren }
export const lireFacturation = () => appeler('')

// PUT /organisme/facturation/ -> les paramètres enregistrés
export const enregistrerFacturation = (parametres) => appeler('', {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(parametres),
})

// GET /organisme/facturation/etat/ -> { complet } : IBAN, BIC et RCS remplis (tuile des Paramètres)
export const lireEtatFacturation = () => appeler('etat/')

// IBAN : format puis clé (modulo 97), comme le serveur
export function ibanValide(valeur) {
  const iban = valeur.replaceAll(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  const chiffres = (iban.slice(4) + iban.slice(0, 4)).replaceAll(/[A-Z]/g, (c) => String(c.codePointAt(0) - 55))
  let reste = 0
  for (const c of chiffres) reste = (reste * 10 + Number(c)) % 97
  return reste === 1
}

// Mêmes contrôles et mêmes messages que le serveur : les erreurs sont signalées avant tout envoi
export function erreursFacturation(p) {
  const erreurs = {}
  const compact = (v) => (v || '').replaceAll(/\s/g, '').toUpperCase()
  if (!p.rcs.trim()) erreurs.rcs = 'Indiquez le RCS.'
  if (!p.iban.trim()) erreurs.iban = 'Indiquez l’IBAN.'
  else if (!ibanValide(p.iban)) erreurs.iban = 'IBAN invalide : vérifiez les chiffres.'
  if (!p.bic.trim()) erreurs.bic = 'Indiquez le BIC.'
  else if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(compact(p.bic))) erreurs.bic = 'Le BIC a 8 ou 11 caractères.'
  if (compact(p.tva_intracommunautaire) && !/^FR[0-9A-Z]{2}\d{9}$/.test(compact(p.tva_intracommunautaire))) {
    erreurs.tva_intracommunautaire = 'Format attendu : FR + 2 caractères + 9 chiffres.'
  }
  const indemnite = Number(String(p.indemnite_recouvrement).replace(',', '.').replaceAll(/\s/g, ''))
  if (String(p.indemnite_recouvrement).trim() === '' || !Number.isFinite(indemnite) || indemnite < 0) {
    erreurs.indemnite_recouvrement = 'Indiquez un montant positif ou nul.'
  }
  return erreurs
}
