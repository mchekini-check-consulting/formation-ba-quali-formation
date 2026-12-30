import { useEffect, useState } from 'react'
import { Modal } from '../components/Modal'
import { accepterAction, ecarterAction, lireResponsables, MOTIFS_ECART } from './serviceAgentIa'

// SCRUM-314 « Accepter ou écarter les actions d'amélioration proposées par l'Agent IA » : fenêtres « Ajouter au plan
// d'amélioration » (responsable et date) et « Écarter cette proposition » (motif). Une décision à la fois (RG5).

const aujourdhuiIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })

// 400 : message dans la fenêtre ; autre erreur : remontée à la page (toast ou rechargement)
function useEnvoi(appel, onFait, onErreur) {
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const envoyer = async (...args) => {
    setEnCours(true)
    try {
      onFait(await appel(...args))
    } catch (e) {
      setEnCours(false)
      if (e.statut === 400) setErreur(e.message)
      else onErreur(e)
    }
  }
  return { erreur, setErreur, enCours, envoyer }
}

function Fenetre({ id, titre, action, aide, erreur, enCours, valider, libelle, onFermer, children }) {
  return (
    <Modal onFermer={() => { if (!enCours) onFermer() }}>
      <dialog open className="dialog aia-fenetre" aria-modal="true" aria-labelledby={id}>
        <h2 id={id}>{titre}</h2>
        <p className="aia-fenetre-action">{action.texte}</p>
        {children}
        <p className="aia-fenetre-aide">{aide}</p>
        {erreur && <p className="aia-erreur" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onFermer} disabled={enCours}>Annuler</button>
          <button type="button" className="btn btn-primary" onClick={valider} disabled={enCours}>{libelle}</button>
        </div>
      </dialog>
    </Modal>
  )
}

export function FenetreAccepter({ action, onFait, onErreur, onFermer }) {
  const [responsables, setResponsables] = useState([])
  const [responsable, setResponsable] = useState('')
  const [echeance, setEcheance] = useState('')
  const { erreur, setErreur, enCours, envoyer } = useEnvoi(accepterAction, onFait, onErreur)
  useEffect(() => {
    lireResponsables().then(setResponsables).catch(() => setResponsables([]))
  }, [])
  const valider = () => {
    if (!responsable || !echeance) return setErreur('Choisissez le responsable et la date')
    if (echeance < aujourdhuiIso()) return setErreur('La date doit être aujourd’hui ou plus tard')
    void envoyer(action.id, { responsable: Number(responsable), echeance })
  }
  return (
    <Fenetre id="aia-accepter-titre" titre="Ajouter au plan d’amélioration" action={action} erreur={erreur} enCours={enCours}
      aide="Un plan daté, avec un responsable, est attendu à l’audit (indicateur 32)." valider={valider} libelle="Ajouter au plan" onFermer={onFermer}>
      <div className="aia-fenetre-champs">
        <label className="field">Responsable *
          <select className="inp" value={responsable} onChange={(e) => { setResponsable(e.target.value); setErreur('') }}>
            <option value="">Choisir…</option>
            {responsables.map((r) => <option key={r.id} value={r.id}>{r.nom}</option>)}
          </select>
        </label>
        <label className="field">À faire avant le *
          <input className="inp" type="date" min={aujourdhuiIso()} value={echeance}
            onChange={(e) => { setEcheance(e.target.value); setErreur('') }} />
        </label>
      </div>
    </Fenetre>
  )
}

export function FenetreEcarter({ action, onFait, onErreur, onFermer }) {
  const [motif, setMotif] = useState('')
  const { erreur, setErreur, enCours, envoyer } = useEnvoi(ecarterAction, onFait, onErreur)
  const valider = () => {
    if (!motif) return setErreur('Choisissez un motif')
    void envoyer(action.id, motif)
  }
  return (
    <Fenetre id="aia-ecarter-titre" titre="Écarter cette proposition" action={action} erreur={erreur} enCours={enCours}
      aide="La décision reste visible pour l’audit." valider={valider} libelle="Écarter" onFermer={onFermer}>
      <fieldset className="aia-motifs">
        <legend>Pourquoi ? *</legend>
        {MOTIFS_ECART.map((m) => (
          <label key={m} className="aia-motif">
            <input type="radio" name="aia-motif" value={m} checked={motif === m} onChange={() => { setMotif(m); setErreur('') }} />
            {m}
          </label>
        ))}
      </fieldset>
    </Fenetre>
  )
}
