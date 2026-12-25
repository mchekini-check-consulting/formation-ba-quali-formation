import { useEffect, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { EnvoiImpossible } from './FenetreEnvoiFacture'
import { deposerFacture, euros, preparerDepot, telechargerPiece } from './serviceFacturationSession'

// Étapes : télécharger les pièces, les déposer sur le portail (lien s'il est connu), n° de dépôt facultatif
function Etapes({ prep, numeroDepot, onNumero }) {
  const toast = useToast()
  const telecharger = (piece) => { telechargerPiece(piece).catch((e) => toast(e.message)) }
  return (
    <div className="fa-corps">
      <p className="fa-info-depot">ℹ <span>Le logiciel n’est pas relié au portail de l’OPCO : <b>déposez la facture vous-même</b> sur
        le site, puis revenez cliquer sur « J’ai déposé la facture ».</span></p>
      <div className="fa-total">
        <span>Facture {prep.numero_prevu} · pour le compte de {prep.pour_le_compte_de}
          <small className="fa-total-nombre">{prep.salaries.map((s) => `${s.nom} (dossier ${s.dossier || '—'})`).join(', ')}</small>
        </span>
        <b>{euros(prep.montant_ttc)}</b>
      </div>
      <div className="fa-champ">
        <span className="fa-libelle">1. Téléchargez les pièces à déposer</span>
        <ul className="fa-depot-pieces">
          {prep.pieces.map((p) => (
            <li key={p.url}>
              <span>{p.nom}</span>
              <button type="button" className="fa-lien" aria-label={`Télécharger ${p.nom}`} onClick={() => telecharger(p)}>⤓ Télécharger</button>
            </li>
          ))}
        </ul>
      </div>
      <div className="fa-champ">
        <span className="fa-libelle">2. Déposez-les sur le portail de {prep.opco}</span>
        {prep.portail_url && (
          <a className="btn btn-line fa-portail" href={prep.portail_url} target="_blank" rel="noopener noreferrer">↗ Ouvrir le portail</a>
        )}
      </div>
      <div className="fa-champ">
        <label htmlFor="fa-depot-numero">3. N° de dépôt <span className="fa-facultatif">(facultatif)</span></label>
        <input id="fa-depot-numero" className="inp" value={numeroDepot} placeholder="ex. OS-DEP-2026-1187"
               onChange={(e) => onNumero(e.target.value)} />
      </div>
    </div>
  )
}

// SCRUM-301 : « Déposer sur le portail de <OPCO> » (menu ⋯ d'une facture adressée à l'OPCO) : mêmes blocages que
// l'envoi par e-mail ; « ✓ J'ai déposé la facture » : la facture reçoit son numéro et passe « Envoyée », sans e-mail.
export function FenetreDepotPortail({ facture, sessionId, onFermer, onDeposee }) {
  const [prep, setPrep] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [numeroDepot, setNumeroDepot] = useState('')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)

  useEffect(() => {
    let actif = true
    preparerDepot(facture.id)
      .then((p) => { if (actif) setPrep(p) })
      .catch((e) => { if (actif) setErreurChargement(e) })
    return () => { actif = false }
  }, [facture.id])

  async function deposer() {
    setEnCours(true)
    setErreur('')
    try {
      onDeposee(await deposerFacture(facture.id, numeroDepot))
    } catch (e) {
      setErreur(e.message)
      setEnCours(false)
    }
  }

  const bloquee = prep?.blocages.length > 0
  const fermer = () => { if (!enCours) onFermer() }
  return (
    <Modal onFermer={fermer}>
      <dialog open className="dialog fa-fenetre fa-fenetre-depot" aria-modal="true" aria-labelledby="fa-depot-titre">
        <h2 id="fa-depot-titre">{bloquee ? 'Envoi impossible pour le moment' : `Déposer sur le portail de ${facture.client_nom}`}</h2>
        {erreurChargement && <ErreurChargement erreur={erreurChargement} />}
        {!erreurChargement && !prep && <p className="chargement">Chargement…</p>}
        {bloquee && <EnvoiImpossible blocages={prep.blocages} sessionId={sessionId} onFermer={onFermer} />}
        {prep && !bloquee && (
          <>
            <Etapes prep={prep} numeroDepot={numeroDepot} onNumero={setNumeroDepot} />
            {erreur && <p className="fa-avert" role="alert">{erreur}</p>}
            <div className="foot">
              <button type="button" className="btn btn-line" disabled={enCours} onClick={fermer}>Annuler</button>
              <button type="button" className="btn btn-primary" disabled={enCours} onClick={() => { void deposer() }}>
                {enCours ? 'Enregistrement…' : '✓ J’ai déposé la facture'}
              </button>
            </div>
          </>
        )}
        {erreurChargement && (
          <div className="foot"><button type="button" className="btn btn-line" onClick={onFermer}>Fermer</button></div>
        )}
      </dialog>
    </Modal>
  )
}
