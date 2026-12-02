// SCRUM-248 : connexion à Yousign (sandbox), carte « Signature électronique (Yousign) » des Paramètres.
// Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'
import { ErreurMetier } from '../formations/service'

async function lire(chemin, options = {}) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { credentials: 'include', ...options })
  } catch {
    throw new ErreurMetier('RESEAU', 'Le serveur ne répond pas : vérifiez que le backend est lancé.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) throw new ErreurMetier(json?.code || 'ERREUR', json?.detail || 'La connexion à Yousign n’a pas pu être lue. Réessayez.')
  return json
}

// GET /yousign/ -> { connecte, environnement, adresse_api } (jamais la clé)
export const lireConnexionYousign = () => lire('/yousign/')
// POST /yousign/test -> { statut: REUSSI | ECHEC, motif, date } : « Tester la connexion »
export const testerConnexionYousign = () => lire('/yousign/test', { method: 'POST' })

// Motif d'un échec, en clair
const MOTIFS = {
  CLE_REFUSEE: 'la clé API est refusée par Yousign.',
  CONFIGURATION_INCOMPLETE: 'la clé ou l’adresse de l’API n’est pas renseignée sur le serveur.',
  DELAI_DEPASSE: 'Yousign n’a pas répondu à temps.',
  API_INJOIGNABLE: 'Yousign est injoignable.',
}
export function motifEchec(motif) {
  if (MOTIFS[motif]) return MOTIFS[motif]
  const http = /^API_HTTP_(\d+)$/.exec(motif || '')
  return http ? `Yousign a répondu par une erreur (${http[1]}).` : 'raison inconnue.'
}

// « 02/12/2026 à 14:05 » (heure du poste)
export function dateDuTest(iso) {
  const d = new Date(iso)
  const jour = d.toLocaleDateString('fr-FR')
  const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  return `${jour} à ${heure}`
}

// Ligne « Dernier test » : la date et le résultat
export function resultatDuTest({ statut, motif, date }) {
  return statut === 'REUSSI' ? `${dateDuTest(date)} · réussi` : `${dateDuTest(date)} · échec : ${motifEchec(motif)}`
}
