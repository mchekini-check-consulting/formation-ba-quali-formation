import { useEffect, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import Icone from '../../components/Icone'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { lireFacture, PASTILLES, telechargerFacture, titreFacture } from './serviceFacturationSession'

// SCRUM-289 : fenêtre d'une facture : numéro (ou brouillon), pastille de l'état, aperçu du document et « Télécharger ».
// L'aperçu est le HTML du serveur, affiché dans une iframe isolée (sandbox : ni script ni accès à la page). Les autres
// boutons du pied (modifier, encaisser, relancer, avoir) arrivent avec SCRUM-291 à 293. SCRUM-290 : « ✉ Envoyer par
// e-mail » pour une facture « Créée ».
export function FenetreFacture({ facture: resume, onFermer, onEnvoyer }) {
  const [facture, setFacture] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [enCours, setEnCours] = useState(false)
  const toast = useToast()

  useEffect(() => {
    let actif = true
    lireFacture(resume.id)
      .then((f) => { if (actif) setFacture(f) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [resume.id])

  const affichee = facture || resume
  const [libelle, couleur] = PASTILLES[affichee.etat] || PASTILLES.CREEE

  async function telecharger() {
    setEnCours(true)
    try {
      await telechargerFacture(affichee)
    } catch (e) {
      toast(e.message)
    } finally {
      setEnCours(false)
    }
  }

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog fa-fenetre fa-fenetre-facture" aria-modal="true" aria-labelledby="fa-facture-titre">
        <div className="fa-facture-tete">
          <h2 id="fa-facture-titre">{titreFacture(affichee)}</h2>
          <span className={`fa-etat-facture fa-etat-facture-${couleur}`}>{libelle}</span>
          <button type="button" className="fa-fermer" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="fa-document-zone">
          {erreur && <ErreurChargement erreur={erreur} />}
          {!erreur && !facture && <p className="chargement">Chargement de la facture…</p>}
          {facture && <iframe className="fa-document" title={`Aperçu de la ${titreFacture(facture).toLowerCase()}`} sandbox="" srcDoc={facture.apercu_html} />}
        </div>
        <div className="foot">
          {affichee.etat === 'CREEE' && onEnvoyer && (
            <button type="button" className="btn btn-primary" onClick={() => onEnvoyer(affichee)}>✉ Envoyer par e-mail</button>
          )}
          <button type="button" className={`btn ${affichee.etat === 'CREEE' && onEnvoyer ? 'btn-line' : 'btn-primary'}`} disabled={enCours}
                  onClick={() => { void telecharger() }}>
            <Icone nom="telecharger" taille={16} /> {enCours ? 'Téléchargement…' : 'Télécharger'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
