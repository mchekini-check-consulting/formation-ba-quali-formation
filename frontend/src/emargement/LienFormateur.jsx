import { MESSAGE_LIEN_COPIE, messageLienRenvoye } from './reglesEmargement'
import { lienFormateur, renvoyerLienFormateur } from './serviceEmargement'

// SCRUM-264 (RG-E04, point à valider n° 8) : sur la ligne d'un formateur de la session, « Renvoyer le lien » (par
// e-mail) et « Copier le lien » (à transmettre autrement) de son écran d'émargement. `onMessage` : le résultat.
export function LienFormateur({ sessionId, formateur, onMessage }) {
  async function renvoyer() {
    try {
      await renvoyerLienFormateur(sessionId, formateur.id)
      onMessage(messageLienRenvoye(formateur))
    } catch (e) {
      onMessage(e.message)
    }
  }
  async function copier() {
    try {
      const { chemin } = await lienFormateur(sessionId, formateur.id)
      await navigator.clipboard.writeText(`${window.location.origin}${chemin}`)
      onMessage(MESSAGE_LIEN_COPIE)
    } catch (e) {
      onMessage(e.message || 'Le lien n’a pas pu être copié.')
    }
  }
  return (
    <span className="em-lien-formateur">
      <button type="button" className="btn btn-line btn-sm" onClick={renvoyer}>Renvoyer le lien</button>
      <button type="button" className="btn btn-line btn-sm" onClick={copier}>Copier le lien</button>
    </span>
  )
}
