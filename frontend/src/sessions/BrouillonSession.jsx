import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import { datesCourtes } from './listeSessions'
import { ETAPES_SESSION, lienBrouillon } from './regleBrouillon'
import { supprimerBrouillon } from './serviceApi'

// SCRUM-294 : brouillon de session : carte de l'onglet « Brouillons » de la liste et confirmation de suppression

// « Supprimer ce brouillon ? » : la suppression est faite ici ; onSupprime() ensuite
export function ConfirmerSuppressionBrouillon({ brouillon, onAnnuler, onSupprime }) {
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)
  const supprimer = async () => {
    setEnvoi(true)
    try {
      await supprimerBrouillon(brouillon.id)
      onSupprime()
    } catch (e) {
      setEnvoi(false)
      setErreur(e.message)
    }
  }
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog oa-dialogue" aria-modal="true" aria-labelledby="sb-titre">
        <div className="oa-dialogue-tete">
          <h2 id="sb-titre">Supprimer ce brouillon ?</h2>
          <button type="button" className="oa-croix" aria-label="Fermer" onClick={onAnnuler}><Icone nom="x" taille={18} /></button>
        </div>
        <p>Le brouillon de la session « {brouillon.formation_intitule} » sera définitivement supprimé.</p>
        {erreur && <p className="errtxt" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-danger" disabled={envoi} onClick={supprimer} autoFocus>{envoi ? 'Suppression…' : 'Supprimer'}</button>
        </div>
      </dialog>
    </Modal>
  )
}

// Carte d'un brouillon : formation, dates s'il y en a, étiquette « Brouillon », étape où le rouvrir ; un clic le rouvre,
// la corbeille le supprime (avec confirmation)
export function CarteBrouillon({ brouillon: b, onSupprimer }) {
  const navigate = useNavigate()
  const etape = ETAPES_SESSION[(b.etape_brouillon || 1) - 1]
  return (
    <article className="sp-carte sp-brouillon" onClick={(e) => { if (!e.target.closest('a, button')) void navigate(lienBrouillon(b.id)) }}>
      <div className="sp-brouillon-haut">
        <span className="sp-statut sp-etiquette-brouillon">Brouillon</span>
        <button type="button" className="sp-corbeille" aria-label={`Supprimer le brouillon « ${b.formation_intitule} »`}
                onClick={() => onSupprimer(b)}>
          <Icone nom="trash" taille={16} />
        </button>
      </div>
      <h3 className="sp-titre"><Link className="sp-formation" to={lienBrouillon(b.id)}>{b.formation_intitule}</Link></h3>
      <p className="sp-brouillon-info">{b.date_debut && b.date_fin ? datesCourtes(b) : 'Dates à définir'}</p>
      <p className="sp-brouillon-info">Arrêté à l’étape {b.etape_brouillon || 1} sur 3 · {etape}</p>
    </article>
  )
}
