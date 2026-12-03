// SCRUM-204 : page publique de réponse à un questionnaire, ouverte par le lien personnel reçu par e-mail (sans compte).
// Adresse du backend : apiBase() (src/api.js), passerelle de l'environnement ou /api en local.
import { apiBase } from '../api'

export const MESSAGE_LIEN_INVALIDE = 'Ce lien n’est pas valide.'
export const MESSAGE_MERCI = 'Merci, vos réponses ont bien été enregistrées.'
export const MESSAGE_OBLIGATOIRES = 'Répondez aux questions obligatoires signalées.'
export const MESSAGE_OBLIGATOIRE = 'Cette question est obligatoire.'

export class ErreurReponse extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.code = code
    this.details = details
  }
}

async function appel(lien, corps) {
  const options = corps
    ? { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }
    : { credentials: 'include' }
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/reponses/${encodeURIComponent(lien)}/`, options)
  } catch {
    throw new ErreurReponse('RESEAU', 'Le serveur ne répond pas. Réessayez dans quelques instants.')
  }
  const json = await reponse.json().catch(() => null)
  if (!reponse.ok) {
    const { code, detail, ...details } = json || {}
    throw new ErreurReponse(code || 'ERREUR', detail || 'Une erreur est survenue. Rechargez la page.', details)
  }
  return json
}

// GET /reponses/<lien>/ -> { organisme, formation, date_debut, date_fin, nom, questionnaire | deja_repondu + message }
export const lireQuestionnaire = (lien) => appel(lien)
// POST /reponses/<lien>/ { reponses: { "<partie>-<question>": valeur } } -> { message, date_reception }
export const envoyerReponses = (lien, reponses) => appel(lien, { reponses })

// Adresse de la page publique pour un lien personnel (« Copier le lien », onglet Documents) : calculée depuis
// l'adresse de la page en cours, jamais écrite en dur
export const adressePageReponse = (lien, origine = globalThis.location.origin) => `${origine}/repondre/${encodeURIComponent(lien)}`
