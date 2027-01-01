import { useState } from 'react'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import { supprimerApprenant } from '../sessions/serviceApi'
import { messageSuppressionImpossible } from './apprenants'

// SCRUM-295 : suppression d'un apprenant depuis la liste « Parties prenantes ».
// Sans session : « Supprimer [Prénom Nom] ? Cette action est définitive. », la suppression est faite ici, puis
// onSupprime(). Avec au moins une session (ou refus du serveur) : « Rattaché à N session(s) : suppression impossible. »
export default function SupprimerApprenant({ apprenant, onAnnuler, onSupprime }) {
  const [envoi, setEnvoi] = useState(false)
  const [refus, setRefus] = useState(apprenant.nombre_sessions > 0 ? messageSuppressionImpossible(apprenant.nombre_sessions) : null)
  const [erreur, setErreur] = useState(null)
  const nom = `${apprenant.prenom} ${apprenant.nom}`

  const supprimer = async () => {
    setEnvoi(true)
    try {
      await supprimerApprenant(apprenant.id)
      onSupprime()
    } catch (e) {
      setEnvoi(false)
      if (e.code === 'APPRENANT_RATTACHE') setRefus(e.message)
      else setErreur(e.message)
    }
  }

  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog oa-dialogue" aria-modal="true" aria-labelledby="sa-titre">
        <div className="oa-dialogue-tete">
          <h2 id="sa-titre">{refus ? 'Suppression impossible' : `Supprimer ${nom} ?`}</h2>
          <button type="button" className="oa-croix" aria-label="Fermer" onClick={onAnnuler}><Icone nom="x" taille={18} /></button>
        </div>
        <p>{refus || 'Cette action est définitive.'}</p>
        {erreur && <p className="errtxt" role="alert">{erreur}</p>}
        <div className="foot">
          {refus
            ? <button type="button" className="btn btn-primary" onClick={onAnnuler} autoFocus>Fermer</button>
            : (
              <>
                <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
                <button type="button" className="btn btn-danger" disabled={envoi} onClick={supprimer} autoFocus>
                  {envoi ? 'Suppression…' : 'Supprimer'}
                </button>
              </>
            )}
        </div>
      </dialog>
    </Modal>
  )
}
