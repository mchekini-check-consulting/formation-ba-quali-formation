import { apiBase } from '../api'

// SCRUM-281 : taux de remplissage et de présence de la période (GET /tableau-de-bord/indicateurs?periode=…) :
// {periode, du, au, provisoire, remplissage: {valeur, precedente, provisoire, aucune_donnee}, presence: {…}}.
// Une réponse en erreur (ou pas de réponse) lève une erreur : la page affiche alors un message simple.
export async function lireIndicateurs(periode) {
  const reponse = await fetch(`${apiBase()}/tableau-de-bord/indicateurs?periode=${encodeURIComponent(periode)}`, { credentials: 'include' })
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`)
  return reponse.json()
}

// SCRUM-282 : actions à traiter aujourd'hui (GET /tableau-de-bord/actions, sans période) :
// {total, categories: [{code, nombre, elements: [{session: {id, intitule, date_debut, date_fin}, nom, detail, onglet, lien}]}]}
export async function lireActions() {
  const reponse = await fetch(`${apiBase()}/tableau-de-bord/actions`, { credentials: 'include' })
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`)
  return reponse.json()
}

// SCRUM-283 : conformité Qualiopi (GET /tableau-de-bord/qualiopi, sans période) : {valides, a_completer, total, taux,
// etiquette, formations_incompletes, indicateurs: [{numero, critere, libelle, valide, preuve}]}
export async function lireQualiopi() {
  const reponse = await fetch(`${apiBase()}/tableau-de-bord/qualiopi`, { credentials: 'include' })
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`)
  return reponse.json()
}
