import { useState } from 'react'
import { Modal } from '../../components/Modal'
import {
  aujourdhuiIso, enregistrerPaiement, euros, messagePaiement, MOYENS, moyenParDefaut, nombre, titreFacture,
} from './serviceFacturationSession'

// SCRUM-292 : fenêtre « Enregistrer un paiement » : rappel de la facture et du reste à payer ; montant (pré-rempli avec
// le reste), date (aujourd'hui), moyen et référence ; message selon le montant (soldée, partiel, trop élevé), mis à jour
// pendant la frappe. « Enregistrer » est désactivé tant que le montant n'est pas bon.
export function FenetrePaiement({ facture, onFermer, onEnregistre }) {
  const reste = Number(facture.reste_ttc)
  const recu = Number(facture.montant_ttc) - reste
  const [saisie, setSaisie] = useState({ montant: String(reste.toFixed(2)), date: aujourdhuiIso(), moyen: moyenParDefaut(facture), reference: '' })
  const [erreurs, setErreurs] = useState({})
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const message = messagePaiement(saisie.montant, reste)
  const changer = (champ) => (e) => {
    setSaisie((s) => ({ ...s, [champ]: e.target.value }))
    setErreurs((er) => ({ ...er, [champ]: undefined }))
  }

  async function enregistrer() {
    setEnCours(true)
    setErreur('')
    const montant = nombre(saisie.montant)
    try {
      const resultat = await enregistrerPaiement(facture.id, { ...saisie, montant: String(montant), reference: saisie.reference.trim() })
      onEnregistre({ montant, ...resultat })
    } catch (e) {
      if (e.champs && Object.keys(e.champs).length) setErreurs(e.champs)
      else setErreur(e.message)
      setEnCours(false)
    }
  }

  const champ = (id, nom) => ({
    id, value: saisie[nom], onChange: changer(nom), 'aria-invalid': erreurs[nom] ? true : undefined,
    'aria-describedby': erreurs[nom] ? `${id}-err` : undefined,
  })
  return (
    <Modal onFermer={() => { if (!enCours) onFermer() }}>
      <dialog open className="dialog fa-fenetre fa-fenetre-paiement" aria-modal="true" aria-labelledby="fa-paiement-titre">
        <h2 id="fa-paiement-titre">Enregistrer un paiement</h2>
        <div className="fa-corps">
          <div className="fa-total">
            <span>{titreFacture(facture)} · {facture.client_nom}
              <small className="fa-total-nombre">Total {euros(facture.montant_ttc)}{recu > 0 && ` · déjà reçu ${euros(recu)}`}</small>
            </span>
            <span className="fa-reste"><small>Reste à payer</small><b>{euros(reste)}</b></span>
          </div>
          <div className="fa-colonnes">
            <div className="fa-champ">
              <label htmlFor="fa-paiement-montant">Montant reçu</label>
              <span className="fa-suffixe">
                <input className={`inp${erreurs.montant ? ' fa-err' : ''}`} inputMode="decimal" {...champ('fa-paiement-montant', 'montant')} />
                <span aria-hidden="true">€</span>
              </span>
              {erreurs.montant && <span className="fa-avert" id="fa-paiement-montant-err">{erreurs.montant}</span>}
            </div>
            <div className="fa-champ">
              <label htmlFor="fa-paiement-date">Date du paiement</label>
              <input className={`inp${erreurs.date ? ' fa-err' : ''}`} type="date" max={aujourdhuiIso()} {...champ('fa-paiement-date', 'date')} />
              {erreurs.date && <span className="fa-avert" id="fa-paiement-date-err">{erreurs.date}</span>}
            </div>
            <div className="fa-champ">
              <label htmlFor="fa-paiement-moyen">Moyen de paiement</label>
              <select className="inp" {...champ('fa-paiement-moyen', 'moyen')}>
                {MOYENS.map(([valeur, texte]) => <option key={valeur} value={valeur}>{texte}</option>)}
              </select>
              {erreurs.moyen && <span className="fa-avert" id="fa-paiement-moyen-err">{erreurs.moyen}</span>}
            </div>
            <div className="fa-champ">
              <label htmlFor="fa-paiement-reference">Référence <small className="fa-facultatif">(facultatif)</small></label>
              <input className="inp" placeholder="ex. n° de virement" maxLength={100} {...champ('fa-paiement-reference', 'reference')} />
            </div>
          </div>
          <p className={`fa-message-paiement fa-message-${message.ton}`} aria-live="polite">{message.texte}</p>
          {erreur && <p className="fa-avert" role="alert">{erreur}</p>}
          {erreurs.facture && <p className="fa-avert" role="alert">{erreurs.facture}</p>}
        </div>
        <div className="foot">
          <button type="button" className="btn btn-line" disabled={enCours} onClick={onFermer}>Retour</button>
          <button type="button" className="btn btn-primary" disabled={enCours || message.bloque} onClick={() => { void enregistrer() }}>
            {enCours ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
