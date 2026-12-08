import { useEffect, useRef, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { aujourdhuiParis } from './listeSessions'
import {
  commencee, cochesInitiales, corpsAnnulation, GROUPES, MOTIF_COMMENCEE, TEXTE_BANDEAU, texteAvertissement, texteEnvois,
  titreBandeau,
} from './regleAnnulation'
import { annulerSession, apercuAnnulation } from './serviceApi'

// SCRUM-32 (maquettes 32_1 et 32_2) : menu « ⋯ » de la fiche session, à côté de « Modifier la session ». « Annuler la
// session » (rouge), grisé avec « Impossible : la session a commencé. » dès le premier jour. Se ferme au clic ailleurs
// ou sur Échap.
export function MenuSession({ session, onAnnuler }) {
  const [ouvert, setOuvert] = useState(false)
  const zone = useRef(null)
  useEffect(() => {
    if (!ouvert) return undefined
    const fermer = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !zone.current?.contains(e.target)) setOuvert(false) }
    document.addEventListener('mousedown', fermer)
    document.addEventListener('keydown', fermer)
    return () => { document.removeEventListener('mousedown', fermer); document.removeEventListener('keydown', fermer) }
  }, [ouvert])
  const impossible = commencee(session, aujourdhuiParis())
  return (
    <div className="oa-menu fs-menu" ref={zone}>
      <button type="button" className="btn btn-line fs-points" aria-label="Autres actions sur la session" aria-expanded={ouvert}
              onClick={() => setOuvert((o) => !o)}>
        <Icone nom="dots" taille={20} />
      </button>
      {ouvert && (
        <div className="oa-liste fs-liste" role="menu">
          <button type="button" role="menuitem" disabled={impossible} aria-describedby={impossible ? 'fs-annuler-motif' : undefined}
                  onClick={() => { setOuvert(false); onAnnuler() }}>
            Annuler la session
          </button>
          {impossible && <p className="fs-motif" id="fs-annuler-motif">{MOTIF_COMMENCEE}</p>}
        </div>
      )}
    </div>
  )
}

function Groupe({ titre, categorie, personnes, coches, onCocher }) {
  if (personnes.length === 0) return null
  return (
    <fieldset className="an-groupe">
      <legend>{titre}</legend>
      {personnes.map((p) => {
        const cle = `${categorie}-${p.id}`
        return (
          <label key={cle} className="an-personne">
            <input type="checkbox" checked={Boolean(coches[cle])} onChange={() => onCocher(cle)} />
            <span className="an-nom">{p.nom}</span>
            <span className="an-email">{p.email || 'Aucune adresse e-mail'}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

// SCRUM-32 (maquettes 32_3 et 32_4) : « Annuler la session « … » ? » : nombre d'envois non partis qui seront annulés ;
// case « Prévenir par e-mail » décochée par défaut ; cochée, les apprenants, entreprises et formateurs, tous cochés.
// « Retour » : rien n'est annulé. `onAnnulee(resultat)` : { annules, email, session } renvoyés par le serveur.
export function FenetreAnnulerSession({ session, onRetour, onAnnulee }) {
  const [apercu, setApercu] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [prevenir, setPrevenir] = useState(false)
  const [coches, setCoches] = useState({})
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState(null)

  useEffect(() => {
    apercuAnnulation(session.id).then((a) => { setApercu(a); setCoches(cochesInitiales(a.destinataires)) }).catch(setErreurChargement)
  }, [session.id])

  const corps = apercu ? corpsAnnulation(prevenir, apercu.destinataires, coches) : null
  const sansDestinataire = prevenir && corps?.destinataires.length === 0
  async function confirmer() {
    setEnCours(true)
    setErreur(null)
    try {
      onAnnulee(await annulerSession(session.id, corps))
    } catch (e) {
      setErreur(e.message)
      setEnCours(false)
    }
  }
  const retour = () => { if (!enCours) onRetour() }
  return (
    <Modal onFermer={retour}>
      <dialog open className="dialog an-fenetre" aria-modal="true" aria-labelledby="an-titre">
        <span className="dlg-ic an-ic" aria-hidden="true"><Icone nom="alert" taille={26} /></span>
        <h2 id="an-titre">Annuler la session « {session.formation_intitule} » ?</h2>
        {!apercu && (erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement…</p>)}
        {apercu && (
          <>
            <p>{texteAvertissement(session)}</p>
            <p><b>{texteEnvois(apercu.envois)}</b> Les envois déjà partis restent dans l’historique.</p>
            {!apercu.annulable && <p className="an-erreur" role="alert">{apercu.motif}</p>}
            <div className={`an-prevenir${prevenir ? ' ouvert' : ''}`}>
              <label className="an-case">
                <input type="checkbox" checked={prevenir} onChange={() => setPrevenir((p) => !p)} />
                <span><b>Prévenir par e-mail</b><span>Un e-mail d’annulation part depuis l’adresse du centre.</span></span>
              </label>
              {prevenir && (
                <div className="an-groupes">
                  {GROUPES.map(({ cle, categorie, titre }) => (
                    <Groupe key={cle} titre={titre} categorie={categorie} personnes={apercu.destinataires[cle]} coches={coches}
                            onCocher={(c) => setCoches((x) => ({ ...x, [c]: !x[c] }))} />
                  ))}
                  {GROUPES.every(({ cle }) => apercu.destinataires[cle].length === 0) && (
                    <p className="an-aucun">Personne à prévenir dans cette session.</p>
                  )}
                </div>
              )}
            </div>
            {sansDestinataire && <p className="an-aide">Cochez au moins un destinataire, ou décochez « Prévenir par e-mail ».</p>}
          </>
        )}
        {erreur && <p className="an-erreur" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" disabled={enCours} onClick={retour}>Retour</button>
          <button type="button" className="btn btn-danger" disabled={!apercu?.annulable || enCours || sansDestinataire}
                  onClick={confirmer}>
            {enCours ? 'Annulation…' : 'Annuler la session'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}

// SCRUM-32 (maquette 32_5) : « Session annulée le 08/12/2026. La fiche est en lecture seule. Aucun envoi ne partira. »
export function BandeauSessionAnnulee({ session }) {
  return (
    <div className="fs-annulee" role="note">
      <Icone nom="alert" taille={18} /><span><b>{titreBandeau(session)}</b> {TEXTE_BANDEAU}</span>
    </div>
  )
}
