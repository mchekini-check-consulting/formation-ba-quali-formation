import { useState } from 'react'
import { telechargerEtatPresence } from './serviceEmargement'
import './emargement.css'

// SCRUM-274 (RG-E33) : « État de présence ▾ » : l'état de présence de la session (apprenant × demi-journée, heures
// prévues et suivies, feuilles non émargées signalées), téléchargé à tout moment en PDF ou en Excel. Composant
// autonome (seul `sessionId` est nécessaire) : son emplacement reste à confirmer par le métier, il se déplace en une
// ligne (aujourd'hui : onglet Apprenants de la session).
const FORMATS = [{ cle: 'pdf', libelle: 'PDF' }, { cle: 'xlsx', libelle: 'Excel' }]

export function EtatPresence({ sessionId }) {
  const [ouvert, setOuvert] = useState(false)
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  async function telecharger(format) {
    setOuvert(false)
    setErreur(null)
    setEnvoi(true)
    try {
      await telechargerEtatPresence(sessionId, format)
    } catch (e) {
      setErreur(e.message)
    } finally {
      setEnvoi(false)
    }
  }
  return (
    <span className="em-menu em-etat-presence">
      <button type="button" className="btn btn-line" aria-haspopup="menu" aria-expanded={ouvert} disabled={envoi}
        onClick={() => setOuvert(!ouvert)}>
        {envoi ? 'Téléchargement…' : 'État de présence ▾'}
      </button>
      {ouvert && (
        <span className="em-menu-liste" role="menu" aria-label="État de présence">
          {FORMATS.map((f) => (
            <button key={f.cle} type="button" role="menuitem" onClick={() => telecharger(f.cle)}>{f.libelle}</button>
          ))}
        </span>
      )}
      {erreur && <span className="mod-erreur em-etat-erreur" role="alert">{erreur}</span>}
    </span>
  )
}
