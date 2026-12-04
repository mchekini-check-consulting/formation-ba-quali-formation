import { useState } from 'react'
import { apiBase } from '../api'

// Complément SCRUM-208 : vérification d'une adresse e-mail en quittant le champ d'une fiche (apprenant, formateur,
// entreprise et interlocuteur). Le serveur dit si le domaine n'existe pas (message à côté du champ ; le serveur bloque
// aussi l'enregistrement) et propose une correction de faute de frappe (« Vouliez-vous dire … ? », non bloquant).
// Serveur ou réseau indisponible : rien n'est affiché, l'enregistrement reste possible.

// POST /emails/verification {email} -> { erreur, suggestion }
export async function verifierEmail(email) {
  const reponse = await fetch(`${apiBase()}/emails/verification`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
  })
  if (!reponse.ok) throw new Error('VERIFICATION')
  return reponse.json()
}

// `modifier(champ, valeur)` et `signaler(champ, message)` : ceux de la fiche. Renvoie { suggestions, verifier, choisir }.
export function useVerificationEmail(modifier, signaler) {
  const [suggestions, setSuggestions] = useState({})
  const proposer = (champ, suggestion) => setSuggestions((s) => ({ ...s, [champ]: suggestion || null }))

  const verifier = async (champ, email) => {
    const adresse = (email || '').trim()
    if (!adresse.includes('@')) {
      proposer(champ, null)
      return
    }
    try {
      const { erreur, suggestion } = await verifierEmail(adresse)
      proposer(champ, suggestion)
      if (erreur) signaler(champ, erreur)
    } catch {
      proposer(champ, null)
    }
  }
  const choisir = (champ) => {
    const adresse = suggestions[champ]
    proposer(champ, null)
    modifier(champ, adresse)
    void verifier(champ, adresse)
  }
  return { suggestions, verifier, choisir }
}
