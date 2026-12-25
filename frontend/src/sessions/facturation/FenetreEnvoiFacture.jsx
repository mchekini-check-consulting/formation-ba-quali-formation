import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import ErreurChargement from '../../components/ErreurChargement'
import { Modal } from '../../components/Modal'
import { adresseRubrique } from '../../parametres/rubriques'
import { clePiece, corpsEnvoi, envoyerFacture, MESSAGES_BLOCAGE, preparerEnvoi } from './serviceFacturationSession'

// « Envoi impossible pour le moment » : un message par blocage (émargement, paramètres) et le bouton qui y mène
export function EnvoiImpossible({ blocages, sessionId, onFermer }) {
  const naviguer = useNavigate()
  return (
    <>
      {blocages.map((b) => <p key={b} className="fa-avert fa-blocage">{MESSAGES_BLOCAGE[b]}</p>)}
      <div className="foot">
        <button type="button" className="btn btn-line" onClick={onFermer}>Fermer</button>
        {blocages.includes('EMARGEMENT') && (
          <button type="button" className="btn btn-primary"
                  onClick={() => { onFermer(); naviguer(`/sessions/${sessionId}`, { state: { onglet: 'emargement' } }) }}>
            Aller à l’onglet Émargement
          </button>
        )}
        {blocages.includes('PARAMETRES') && (
          <button type="button" className="btn btn-primary" onClick={() => naviguer(adresseRubrique('facturation'))}>
            Compléter les paramètres
          </button>
        )}
      </div>
    </>
  )
}

// Pièces jointes : la facture (cochée, grisée : obligatoire), puis les certificats et les feuilles d'émargement
function PiecesJointes({ pieces, coches, onCocher }) {
  return (
    <fieldset className="fa-pieces">
      <legend>Pièces jointes</legend>
      {pieces.map((p) => (
        <label key={clePiece(p)} className="fa-piece">
          <input type="checkbox" checked={p.obligatoire || Boolean(coches[clePiece(p)])} disabled={p.obligatoire}
                 onChange={() => onCocher(clePiece(p))} />
          <span>{p.nom}{p.nombre > 1 && <small> ({p.nombre} demi-journées)</small>}</span>
        </label>
      ))}
    </fieldset>
  )
}

// Fenêtre d'envoi : À (obligatoire), Objet, Message modifiables, pièces jointes ; « ✉ Envoyer » désactivé pendant l'envoi
function Formulaire({ prep, facture, onFermer, onEnvoyee }) {
  const [saisie, setSaisie] = useState({ a: prep.a, objet: prep.objet, message: prep.message })
  const [coches, setCoches] = useState(() => Object.fromEntries(prep.pieces_jointes.map((p) => [clePiece(p), true])))
  const [erreurA, setErreurA] = useState(prep.a ? '' : 'Indiquez l’adresse e-mail du client.')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const changer = (champ) => (e) => {
    setSaisie((s) => ({ ...s, [champ]: e.target.value }))
    if (champ === 'a') setErreurA(e.target.value.trim() ? '' : 'Indiquez l’adresse e-mail du client.')
  }

  async function envoyer() {
    if (!saisie.a.trim()) return
    setEnCours(true)
    setErreur('')
    try {
      onEnvoyee(await envoyerFacture(facture.id, corpsEnvoi(prep, saisie, coches)))
    } catch (e) {
      if (e.champs?.a) setErreurA(e.champs.a)
      else setErreur(e.message)
      setEnCours(false)
    }
  }

  return (
    <>
      <div className="fa-corps">
        <div className="fa-champ">
          <label htmlFor="fa-envoi-a">À</label>
          <input id="fa-envoi-a" type="email" className={`inp${erreurA ? ' fa-err' : ''}`} value={saisie.a} onChange={changer('a')}
                 aria-invalid={erreurA ? true : undefined} aria-describedby={erreurA ? 'fa-envoi-a-aide' : undefined} />
          {erreurA && <span className="fa-avert" id="fa-envoi-a-aide">{erreurA}</span>}
        </div>
        <div className="fa-champ">
          <label htmlFor="fa-envoi-objet">Objet</label>
          <input id="fa-envoi-objet" className="inp" value={saisie.objet} onChange={changer('objet')} />
        </div>
        <div className="fa-champ">
          <label htmlFor="fa-envoi-message">Message</label>
          <textarea id="fa-envoi-message" className="inp fa-message" rows={8} value={saisie.message} onChange={changer('message')} />
        </div>
        <PiecesJointes pieces={prep.pieces_jointes} coches={coches} onCocher={(cle) => setCoches((c) => ({ ...c, [cle]: !c[cle] }))} />
        {erreur && <p className="fa-avert" role="alert">{erreur}</p>}
      </div>
      <div className="foot">
        <button type="button" className="btn btn-line" disabled={enCours} onClick={onFermer}>Annuler</button>
        <button type="button" className="btn btn-primary" disabled={enCours || !saisie.a.trim()} onClick={() => { void envoyer() }}>
          {enCours ? 'Envoi…' : '✉ Envoyer'}
        </button>
      </div>
    </>
  )
}

// SCRUM-290 : envoyer une facture « Créée » par e-mail. Si l'émargement n'est pas clôturé ou si les paramètres de
// facturation sont incomplets : « Envoi impossible pour le moment ». Sinon, fenêtre d'envoi pré-remplie ; à l'envoi, le
// numéro définitif est attribué par le serveur et la facture passe « Envoyée ».
export function FenetreEnvoiFacture({ facture, sessionId, onFermer, onEnvoyee }) {
  const [prep, setPrep] = useState(null)
  const [erreur, setErreur] = useState(null)

  useEffect(() => {
    let actif = true
    preparerEnvoi(facture.id)
      .then((p) => { if (actif) setPrep(p) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [facture.id])

  const bloquee = prep?.blocages.length > 0
  const titre = bloquee ? 'Envoi impossible pour le moment' : 'Envoyer la facture par e-mail'
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog fa-fenetre" aria-modal="true" aria-labelledby="fa-envoi-titre">
        <h2 id="fa-envoi-titre">{titre}</h2>
        {erreur && <ErreurChargement erreur={erreur} />}
        {!erreur && !prep && <p className="chargement">Chargement…</p>}
        {prep && bloquee && <EnvoiImpossible blocages={prep.blocages} sessionId={sessionId} onFermer={onFermer} />}
        {prep && !bloquee && <Formulaire prep={prep} facture={facture} onFermer={onFermer} onEnvoyee={onEnvoyee} />}
      </dialog>
    </Modal>
  )
}
