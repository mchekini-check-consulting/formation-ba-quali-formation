// SCRUM-203 : notifications de la cloche (rappels des envois « Me le rappeler ») ; adresse du backend : apiBase()
import { apiBase } from '../api'

// Mise à jour de la cloche quand la page reste ouverte (décision BA : chaque minute)
export const RAFRAICHISSEMENT_MS = 60_000

// GET /notifications/ -> { nonLues, notifications: [{ id, texte, date, lue, session, lien }] } (20 dernières, récentes
// d'abord) ; SCRUM-273 : `lien` = feuille d'émargement d'une alerte (null pour un envoi)
export async function lireNotifications() {
  const reponse = await fetch(`${apiBase()}/notifications/`, { credentials: 'include' })
  if (!reponse.ok) throw new Error('NOTIFICATIONS')
  const json = await reponse.json()
  return { nonLues: json?.non_lues || 0, notifications: Array.isArray(json?.notifications) ? json.notifications : [] }
}

// POST /notifications/<id>/lue
export async function marquerLue(id) {
  const reponse = await fetch(`${apiBase()}/notifications/${encodeURIComponent(id)}/lue`, { method: 'POST', credentials: 'include' })
  if (!reponse.ok) throw new Error('NOTIFICATIONS')
}

// Heure d'arrivée : « aujourd'hui à 09 h 00 », « hier à 09 h 00 », sinon « le 01/12 à 09 h 00 » (heure de Paris)
export function quandArrivee(date, maintenant) {
  const jour = date.slice(0, 10)
  const heure = `${date.slice(11, 13)} h ${date.slice(14, 16)}`
  const aujourdhui = maintenant.slice(0, 10)
  const veille = new Date(`${aujourdhui}T12:00:00Z`)
  veille.setUTCDate(veille.getUTCDate() - 1)
  if (jour === aujourdhui) return `aujourd’hui à ${heure}`
  if (jour === veille.toISOString().slice(0, 10)) return `hier à ${heure}`
  return `le ${jour.slice(8, 10)}/${jour.slice(5, 7)} à ${heure}`
}
