import { apiBase } from '../api'

// SCRUM-281 : taux de remplissage et de présence de la période (GET /tableau-de-bord/indicateurs?periode=…) :
// {periode, du, au, provisoire, remplissage: {valeur, precedente, provisoire, aucune_donnee}, presence: {…}}.
// Une réponse en erreur (ou pas de réponse) lève une erreur : la page affiche alors un message simple.
export async function lireIndicateurs(periode) {
  const reponse = await fetch(`${apiBase()}/tableau-de-bord/indicateurs?periode=${encodeURIComponent(periode)}`, { credentials: 'include' })
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`)
  return reponse.json()
}
