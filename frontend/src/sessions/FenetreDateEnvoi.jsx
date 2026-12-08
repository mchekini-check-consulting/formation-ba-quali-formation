import { useState } from 'react'
import { Modal } from '../components/Modal'
import { dateHeurePassee, maintenantParis, MESSAGE_DATE_PASSEE } from './regleEnvoi'
import { dateFr } from './serviceApi'

// SCRUM-202 (maquette 202_5) : petite fenêtre « Date d'envoi · Devis » : date et heure, rappel de la date conseillée
// quand elle est déjà passée, « Revenir à la date proposée », « Annuler », « Valider » (date et heure à venir).
// `proposee` : { date, heure } proposées ; `conseillee` : { date, repere } ou null ; `depassee` : date conseillée passée.
// `onValider` peut enregistrer tout de suite (promesse) : en cas d'erreur, son message s'affiche et la fenêtre reste ouverte.
export function FenetreDateEnvoi({ nomEnvoi, date: dateDepart, heure: heureDepart, proposee, conseillee = null, depassee = false,
  onValider, onAnnuler }) {
  const [date, setDate] = useState(dateDepart)
  const [heure, setHeure] = useState(heureDepart)
  const [erreur, setErreur] = useState(null)
  const [enCours, setEnCours] = useState(false)

  async function valider() {
    if (!date || !heure || dateHeurePassee(date, heure, maintenantParis())) {
      setErreur(MESSAGE_DATE_PASSEE)
      return
    }
    setEnCours(true)
    try {
      await onValider(date, heure)
    } catch (e) {
      setErreur(e.message)
    }
    setEnCours(false)
  }
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog pt-date" aria-modal="true" aria-labelledby="pt-date-titre">
        <h2 id="pt-date-titre">Date d’envoi · {nomEnvoi}</h2>
        <div className="pt-date-champs">
          <input type="date" className="inp" aria-label="Date d’envoi" value={date}
                 onChange={(e) => { setErreur(null); setDate(e.target.value) }} />
          <input type="time" className="inp" aria-label="Heure d’envoi" value={heure}
                 onChange={(e) => { setErreur(null); setHeure(e.target.value) }} />
        </div>
        {depassee && conseillee && (
          <p className="pt-date-alerte">
            Date conseillée : {dateFr(conseillee.date).slice(0, 5)} ({conseillee.repere}), déjà passée. Par défaut, l’envoi part
            demain à {proposee.heure}.
          </p>
        )}
        {erreur && <p className="pt-date-erreur" role="alert">{erreur}</p>}
        <div className="foot pt-date-pied">
          <button type="button" className="btn-lien" onClick={() => { setErreur(null); setDate(proposee.date); setHeure(proposee.heure) }}>
            Revenir à la date proposée
          </button>
          <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={enCours} onClick={valider}>Valider</button>
        </div>
      </dialog>
    </Modal>
  )
}
