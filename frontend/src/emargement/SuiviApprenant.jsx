import { useState } from 'react'
import { Modal } from '../components/Modal'
import { heureLisible } from './reglesEmargement'

// SCRUM-270 (RG-E15 à RG-E17, maquette prototype-sessions : emRowTxt, « Départ ») : pastilles du statut de l'apprenant,
// calculé par le serveur (une seule source) ; bouton « Départ » et sa fenêtre.
const CLASSES = { EN_ATTENTE: 'em-p-gris', PRESENT: 'em-p-ok', RETARD: 'em-p-attention', ABSENT: 'em-p-ko' }

export function StatutApprenant({ apprenant: a }) {
  if (!a.statut || a.statut === 'RETIRE') return null
  // Parti avant la fin : sa pastille d'arrivée (Présent ou Retard), puis « Parti à 15 h 30 »
  const arrivee = a.statut === 'PARTI' ? (a.retard ? 'RETARD' : 'PRESENT') : a.statut
  const texte = arrivee === 'PRESENT' && a.signe_a ? `Présent · ${heureLisible(a.signe_a)}` : a.statut_libelle
  return (
    <span className="em-statuts">
      <span className={`pill ${CLASSES[arrivee] || 'em-p-gris'}`}>{texte}</span>
      {a.depart_libelle && <span className="pill em-p-info">{a.depart_libelle}</span>}
    </span>
  )
}

// RG-E17 : seulement pour un apprenant qui a signé, sur une feuille en cours ; `onDepart(heure)` (null : retirer)
export function BoutonDepart({ apprenant: a, feuille, onDepart }) {
  const [ouvert, setOuvert] = useState(false)
  if (!onDepart || feuille.statut !== 'EN_COURS' || !a.signature) return null
  return (
    <>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setOuvert(true)}
        aria-label={`${a.depart ? 'Modifier le départ' : 'Départ'} de ${a.nom}`}>
        {a.depart ? 'Modifier le départ' : 'Départ'}
      </button>
      {ouvert && <FenetreDepart apprenant={a} onDepart={onDepart} onFermer={() => setOuvert(false)} />}
    </>
  )
}

// Fenêtre « Départ de Paul Garnier » : l'heure parmi les quarts d'heure possibles (après son arrivée, avant la fin,
// décision BA du 05/12/2026) ; le serveur contrôle de nouveau
function FenetreDepart({ apprenant: a, onDepart, onFermer }) {
  const heures = a.heures_depart || []
  const [heure, setHeure] = useState(a.depart?.replace('h', ':').padStart(5, '0') || heures[0] || '')
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  async function envoyer(valeur) {
    setEnvoi(true)
    setErreur(null)
    try {
      await onDepart(valeur)
      onFermer()
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre em-depart" aria-modal="true" aria-labelledby="em-depart-titre">
        <div className="em-depart-corps">
          <h2 id="em-depart-titre">Départ de {a.nom}</h2>
          <div className="field">
            <label htmlFor="em-depart-heure">Heure de départ</label>
            <select id="em-depart-heure" value={heure} onChange={(e) => setHeure(e.target.value)} disabled={!heures.length}>
              {heures.length === 0 && <option value="">Aucune heure possible</option>}
              {heures.map((h) => <option key={h} value={h}>{heureLisible(h.replace(':', 'h').replace(/^0/, ''))}</option>)}
            </select>
          </div>
          {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
        </div>
        <footer className="mod-fenetre-pied">
          {a.depart && (
            <button type="button" className="btn btn-line btn-sm em-depart-retirer" disabled={envoi} onClick={() => envoyer(null)}>
              Retirer le départ
            </button>
          )}
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={envoi || !heure} onClick={() => envoyer(heure)}>
            Enregistrer
          </button>
        </footer>
      </dialog>
    </Modal>
  )
}
