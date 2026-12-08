import Icone from '../components/Icone'
import { MESSAGE_LIEN_COPIE, messageLienRenvoye } from './reglesEmargement'
import { lienFormateur, renvoyerLienFormateur } from './serviceEmargement'

// SCRUM-264 (RG-E04, point à valider n° 8) : sur la ligne d'un formateur de la session, « Renvoyer le lien » (par
// e-mail) et « Copier le lien » (à transmettre autrement) de son écran d'émargement. `onMessage` : le résultat.
// Boutons de 34 px avec leur icône (maquette Formateurs-boutons.png) ; sous 900 px, l'icône seule (nom lu par
// le lecteur d'écran : aria-label).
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
      <button type="button" className="em-lien-btn" aria-label="Renvoyer le lien par e-mail" onClick={renvoyer}>
        <Icone nom="enveloppe" taille={15} /><span className="em-lien-texte">Renvoyer le lien</span>
      </button>
      <button type="button" className="em-lien-btn" aria-label="Copier le lien" onClick={copier}>
        <Icone nom="copie" taille={15} /><span className="em-lien-texte">Copier le lien</span>
      </button>
    </span>
  )
}
