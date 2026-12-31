import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { creerAvoir, euros, lieeAnnulable, MOTIFS_AVOIR, titreFacture } from './serviceFacturationSession'

// SCRUM-293 : « Annuler par un avoir » : une facture envoyée ne se supprime pas ; le logiciel crée un avoir du même
// montant, l'envoie au client, et la facture est annulée. Motif « Formation annulée » par défaut si la session l'est.
// Erreur (déjà payée, e-mail pas parti…) : le message s'affiche dans la fenêtre, qui reste ouverte.
// SCRUM-301 : facture liée (part de l'OPCO ou reste à charge) : « Annuler aussi … par un avoir », coché par défaut.
export function FenetreAvoir({ facture, sessionAnnulee, onFermer, onCree }) {
  const [motif, setMotif] = useState(sessionAnnulee ? 'FORMATION_ANNULEE' : 'ERREUR')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const liee = lieeAnnulable(facture) ? facture.facture_liee : null
  const [annulerLiee, setAnnulerLiee] = useState(Boolean(liee))
  const nomLiee = liee?.numero || 'la facture liée (brouillon)'

  async function creer() {
    setEnCours(true)
    setErreur('')
    try {
      onCree(await creerAvoir(facture.id, motif, annulerLiee))
    } catch (e) {
      setErreur(e.message)
      setEnCours(false)
    }
  }

  return (
    <Modal onFermer={() => { if (!enCours) onFermer() }}>
      <dialog open className="dialog fa-fenetre fa-fenetre-avoir" aria-modal="true" aria-labelledby="fa-avoir-titre">
        <h2 id="fa-avoir-titre">Annuler la {titreFacture(facture).replace('Facture', 'facture')}</h2>
        <p>
          Une facture envoyée ne peut pas être supprimée. Pour l’annuler, le logiciel crée un <b>avoir</b> du même montant
          (<span className="fa-insecable">{euros(facture.montant_ttc)}</span>) et l’envoie à {facture.client_nom}. Vous pourrez ensuite créer une nouvelle facture.
        </p>
        <div className="fa-champ">
          <label htmlFor="fa-avoir-motif">Motif</label>
          <select id="fa-avoir-motif" className="inp" value={motif} onChange={(e) => setMotif(e.target.value)}>
            {MOTIFS_AVOIR.map(([valeur, texte]) => <option key={valeur} value={valeur}>{texte}</option>)}
          </select>
        </div>
        {liee && (
          <div className="fa-partage">
            <p>Cette facture est liée à <b>{nomLiee}</b> ({facture.subrogation ? 'reste à charge' : 'part de l’OPCO'}).</p>
            <label className="fa-piece">
              <input type="checkbox" checked={annulerLiee} onChange={(e) => setAnnulerLiee(e.target.checked)} />
              <span>Annuler aussi {nomLiee} par un avoir</span>
            </label>
          </div>
        )}
        {erreur && <p className="fa-avert" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" disabled={enCours} onClick={onFermer}>Retour</button>
          <button type="button" className="btn btn-danger" disabled={enCours} onClick={() => { void creer() }}>
            {enCours ? 'Création…' : 'Créer l’avoir'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
