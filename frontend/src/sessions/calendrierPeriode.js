// SCRUM-196 (demande de la BA) : calendrier du filtre « Période » de la page Sessions. Jours "AAAA-MM-JJ", semaines du
// lundi au dimanche, mois de 0 (janvier) à 11.
import { dateFr } from './serviceApi'

const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre']
export const JOURS_SEMAINE = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

const jourIso = (annee, mois, jour) => `${annee}-${String(mois + 1).padStart(2, '0')}-${String(jour).padStart(2, '0')}`

// Mois affiché à l'ouverture : celui du début de la période, sinon celui d'aujourd'hui
export const moisDe = (iso) => ({ annee: Number(iso.slice(0, 4)), mois: Number(iso.slice(5, 7)) - 1 })
export function moisVoisin({ annee, mois }, decalage) {
  const n = annee * 12 + mois + decalage
  return { annee: Math.floor(n / 12), mois: n % 12 }
}
export const titreMois = ({ annee, mois }) => `${MOIS[mois]} ${annee}`
// « 3 décembre 2026 » (nom lu pour chaque jour)
export const jourLong = (iso) => `${Number(iso.slice(8, 10))} ${MOIS[Number(iso.slice(5, 7)) - 1].toLowerCase()} ${iso.slice(0, 4)}`

// Cases du mois : vides avant le 1er (pour commencer un lundi), puis un jour "AAAA-MM-JJ" par case
export function casesMois({ annee, mois }) {
  const decalage = (new Date(Date.UTC(annee, mois, 1)).getUTCDay() + 6) % 7
  const nombre = new Date(Date.UTC(annee, mois + 1, 0)).getUTCDate()
  return [...Array(decalage).fill(null), ...Array.from({ length: nombre }, (_, i) => jourIso(annee, mois, i + 1))]
}

// Clic sur un jour : le 1er clic choisit le début, le 2e la fin (un jour avant le début devient le nouveau début)
export function choisirJour({ du, au }, jour) {
  if (!du || au || jour < du) return { du: jour, au: '' }
  return { du, au: jour }
}
export const dansPeriode = (jour, { du, au }) => Boolean(du && jour >= du && jour <= (au || du))

// Texte du bouton « Période »
export function libellePeriode({ du, au }) {
  if (du && au) return du === au ? `Le ${dateFr(du)}` : `Du ${dateFr(du)} au ${dateFr(au)}`
  if (du) return `À partir du ${dateFr(du)}`
  if (au) return `Jusqu’au ${dateFr(au)}`
  return 'Toutes'
}
