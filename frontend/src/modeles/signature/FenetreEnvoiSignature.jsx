import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icone from '../../components/Icone'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { dateFr } from '../../sessions/serviceApi'
import { completerPersonne, envoyerSignature, preparerSignature } from '../serviceApi'
import { OrdreSignataires } from './CarteSignature'
import {
  aCompleter, cochable, cochablesParDefaut, corpsEnvoi, envoiPossible, libelleBouton, libelleManque, libelleSession, messageEnvoye, note,
  resumeSignataires, TITRES_PERSONNES,
} from './reglesEnvoi'
import {
  AVERTISSEMENT_SANS_CODE, deplacerSignataire, EXPIRATIONS, organismeSeul, RELANCES, VERIFICATIONS,
} from './reglesSignature'

// En haut : le document et la version qui part (RG-S03)
function EnteteDocument({ etat, formation }) {
  const ou = formation ? `Formation « ${formation.intitule} »` : 'Bibliothèque'
  return (
    <div className="ens-document">
      <Icone nom="signature" taille={20} />
      <p><b>{etat.document.nom}</b>
        <span className="ens-aide">{ou}{etat.version && ` · version envoyée : ${etat.version}`}</span></p>
    </div>
  )
}

function ChoixSession({ etat, onChoisir }) {
  return (
    <div className="field">
      <label htmlFor="ens-session">Session</label>
      <select id="ens-session" value={etat.session} onChange={(e) => onChoisir(e.target.value)}>
        {etat.sessions.map((s) => <option key={s.id} value={s.id}>{libelleSession(s, dateFr)}</option>)}
      </select>
    </div>
  )
}

// « Compléter » : saisie dans la fenêtre, enregistrée dans la fiche de la personne (RG-S10)
function Completer({ personne, fiche, onEnregistre, onAnnuler }) {
  const [valeurs, setValeurs] = useState({})
  const [erreur, setErreur] = useState(null)
  async function enregistrer() {
    try {
      await completerPersonne(fiche.cle, valeurs)
      onEnregistre()
    } catch (e) {
      setErreur(e.message)
    }
  }
  return (
    <div className="ens-completer">
      <b>{personne.nom}</b>
      {fiche.champs.map((m) => (
        <label key={m.champ} className="ens-champ">{m.libelle.charAt(0).toUpperCase() + m.libelle.slice(1)}
          <input type={m.champ === 'email' ? 'email' : 'text'} value={valeurs[m.champ] || ''}
            onChange={(e) => setValeurs((v) => ({ ...v, [m.champ]: e.target.value }))} />
        </label>
      ))}
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      <div className="ens-completer-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={enregistrer}>Enregistrer</button>
        <button type="button" className="btn btn-line btn-sm" onClick={onAnnuler}>Annuler</button>
      </div>
      <span className="ens-aide">Enregistré aussi dans la fiche de la personne.</span>
    </div>
  )
}

// Une personne : case, « Déjà envoyé » (RG-S05) ou « Information manquante » avec « Compléter » (RG-S10)
function Personne({ personne, verification, cochee, enCompletion, onCocher, onCompleter, onComplete }) {
  const fiche = aCompleter(personne, verification)
  if (enCompletion && fiche) {
    return <Completer personne={personne} fiche={fiche} onEnregistre={onComplete} onAnnuler={() => onCompleter(null)} />
  }
  const possible = cochable(personne, verification)
  let etiquette = null
  if (personne.deja_envoye) etiquette = <span className="pill ens-pill">Déjà envoyé</span>
  else if (!possible) {
    etiquette = (
      <span className="ens-manque">
        <span className="pill ens-pill ens-pill-warn">{libelleManque(personne, verification)}</span>
        {fiche && <button type="button" className="ens-lien" onClick={() => onCompleter(personne.cle)}>Compléter</button>}
      </span>
    )
  }
  return (
    <div className={`ens-personne${possible ? '' : ' ens-grisee'}`}>
      <span className="ens-case">
        <input id={`ens-${personne.cle}`} type="checkbox" checked={cochee} disabled={!possible}
          onChange={(e) => onCocher(personne.cle, e.target.checked)} />
        <label htmlFor={`ens-${personne.cle}`}><b>{personne.nom}</b> <span className="ens-aide">{personne.detail}</span></label>
      </span>
      {etiquette}
    </div>
  )
}

// « Modifier les réglages » : pour cet envoi seulement (RG-S18) ; « Sans code » : avertissement (RG-S20)
function Reglages({ reglages, onChanger }) {
  const [ouvert, setOuvert] = useState(false)
  return (
    <div className="ens-reglages">
      <button type="button" className="ens-lien" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        {ouvert ? 'Masquer les réglages' : 'Modifier les réglages'}
      </button>
      {ouvert && (
        <div className="ens-reglages-champs">
          <label className="ens-champ">Vérification du signataire
            <select value={reglages.verification} onChange={(e) => onChanger({ verification: e.target.value })}>
              {VERIFICATIONS.map((v) => <option key={v.valeur} value={v.valeur}>{v.libelle}</option>)}
            </select>
          </label>
          <label className="ens-champ">Expire après
            <select value={reglages.expiration_jours} onChange={(e) => onChanger({ expiration_jours: Number(e.target.value) })}>
              {EXPIRATIONS.map((j) => <option key={j} value={j}>{j} jours</option>)}
            </select>
          </label>
          <label className="ens-champ">Relance automatique
            <select value={reglages.relance_jours} onChange={(e) => onChanger({ relance_jours: Number(e.target.value) })}>
              {RELANCES.map((r) => <option key={r.valeur} value={r.valeur}>{r.libelle}</option>)}
            </select>
          </label>
          <p className="ens-aide">Pour cet envoi seulement. Les réglages par défaut restent ceux du modèle.</p>
          {reglages.verification === 'aucune' && <p className="sig-avertissement" role="alert">{AVERTISSEMENT_SANS_CODE}</p>}
        </div>
      )}
    </div>
  )
}

// Message qui empêche l'envoi ; document sans zone : « Ajouter la signature » ouvre la carte du document
function Blocage({ blocage, onAjouterSignature }) {
  return (
    <>
      <p className="sig-avertissement ens-blocage" role="alert">{blocage.message}</p>
      {blocage.code === 'SANS_ZONE' && onAjouterSignature && (
        <button type="button" className="btn btn-primary btn-sm" onClick={onAjouterSignature}>
          <Icone nom="signature" taille={16} /> Ajouter la signature
        </button>
      )}
    </>
  )
}

function Signataires({ etat, ordre, onOrdre }) {
  if (ordre.length > 1 && etat.ordre === 'ordonne') {
    return <OrdreSignataires idTitre="ens-premier" signataires={ordre} onDeplacer={(de, vers) => onOrdre(deplacerSignataire(ordre, de, vers))} />
  }
  return (
    <div className="ens-signataires">
      <b>Qui signe chaque copie ?</b>
      <p className="ens-aide">{resumeSignataires(ordre, false)}</p>
    </div>
  )
}

// Chargement de la fenêtre pour une session ; après le chargement, cases, ordre et réglages repartent du modèle
function useEnvoi(reference, formation) {
  const [etat, setEtat] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [choix, setChoix] = useState({ coches: [], ordre: [], reglages: null })
  const charger = useCallback((session = null, garder = false) => {
    preparerSignature({ reference, formation: formation?.id, session }).then((e) => {
      setEtat(e)
      setErreur(null)
      setChoix((c) => {
        const reglages = garder && c.reglages ? c.reglages : e.reglages
        const coches = cochablesParDefaut(e.personnes || [], reglages?.verification)
        return { coches: garder ? [...new Set([...c.coches, ...coches])] : coches, ordre: garder ? c.ordre : e.signataires || [], reglages }
      })
    }).catch((e) => setErreur(e.message))
  }, [reference, formation])
  useEffect(() => { charger() }, [charger])
  return { etat, erreur, choix, setChoix, charger }
}

// SCRUM-262 : fenêtre « Envoyer pour signature » (maquette : prototype-bibliotheque, bouton du document ouvert)
// `reference` : type du document type ou « formation-<n°> » ; `formation` : { id, intitule } pour un document d'une
// formation (seulement ses sessions, RG-S07), sinon null
export function FenetreEnvoiSignature({ reference, formation = null, onFermer, onAjouterSignature }) {
  const navigate = useNavigate()
  const toast = useToast()
  const { etat, erreur, choix, setChoix, charger } = useEnvoi(reference, formation)
  const [enCompletion, setEnCompletion] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const [erreurEnvoi, setErreurEnvoi] = useState(null)
  const verification = choix.reglages?.verification
  // Une personne cochée qui ne peut plus l'être (ex. code SMS choisi, sans téléphone) n'est plus comptée
  const coches = choix.coches.filter((c) => (etat?.personnes || []).some((p) => p.cle === c && cochable(p, verification)))
  const cocher = (cle, oui) => setChoix((c) => ({ ...c, coches: oui ? [...c.coches, cle] : c.coches.filter((x) => x !== cle) }))

  async function envoyer() {
    setEnvoi(true)
    setErreurEnvoi(null)
    try {
      const resultat = await envoyerSignature(corpsEnvoi({ reference, formation: formation?.id, session: etat.session,
        coches, ordre: choix.ordre, reglages: choix.reglages }))
      toast(messageEnvoye(resultat))
      // RG-S08 : le suivi se fait dans la Session, onglet Documents (même ouverture que les notifications, SCRUM-203)
      void navigate(`/sessions/${resultat.session_id}`, { state: { onglet: 'documents' } })
    } catch (e) {
      setErreurEnvoi(e.message)
      setEnvoi(false)
    }
  }

  const peutEnvoyer = etat && !etat.blocage
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre ens-fenetre" aria-modal="true" aria-labelledby="ens-titre">
        <div className="ens-corps">
          <h2 id="ens-titre">Envoyer pour signature</h2>
          {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
          {etat && <EnteteDocument etat={etat} formation={formation} />}
          {etat?.sessions.length > 0 && <ChoixSession etat={etat} onChoisir={(id) => { setEnCompletion(null); charger(id) }} />}
          {etat?.blocage && <Blocage blocage={etat.blocage} onAjouterSignature={onAjouterSignature} />}
          {peutEnvoyer && (
            <>
              <p className="ens-titre-liste">{TITRES_PERSONNES[etat.famille]} ({coches.length} sur {etat.personnes.length})</p>
              <div className="ens-liste">
                {etat.personnes.map((p) => (
                  <Personne key={p.cle} personne={p} verification={verification} cochee={coches.includes(p.cle)}
                    enCompletion={enCompletion === p.cle} onCocher={cocher} onCompleter={setEnCompletion}
                    onComplete={() => { setEnCompletion(null); charger(etat.session, true) }} />
                ))}
              </div>
              <Signataires etat={etat} ordre={choix.ordre} onOrdre={(ordre) => setChoix((c) => ({ ...c, ordre }))} />
              <p className="ens-note">{note({ organismeSeul: etat.organisme_seul, nombre: coches.length, famille: etat.famille })}</p>
              <Reglages reglages={choix.reglages} onChanger={(m) => setChoix((c) => ({ ...c, reglages: { ...c.reglages, ...m } }))} />
            </>
          )}
          {erreurEnvoi && <p className="mod-erreur" role="alert">{erreurEnvoi}</p>}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>{peutEnvoyer ? 'Annuler' : 'Fermer'}</button>
          {peutEnvoyer && (
            <button type="button" className="btn btn-primary btn-sm" disabled={!coches.length || envoi} onClick={envoyer}>
              <Icone nom="signature" taille={16} /> {envoi ? 'Envoi…' : libelleBouton(etat.organisme_seul, coches.length)}
            </button>
          )}
        </footer>
      </dialog>
    </Modal>
  )
}

// SCRUM-262 (RG-S07, RG-M34) : bouton du document ouvert, après « Enregistrer », et sa fenêtre ; rien sur un document qui
// ne se signe pas ni sur un brouillon. `carte` : le document a sa carte « Signature électronique » (« Ajouter la
// signature » l'ouvre avec `onAjouterSignature`)
export function EnvoiSignature({ modele, formation, nouveau, signature, carte, onAjouterSignature }) {
  const [ouverte, setOuverte] = useState(false)
  if (!envoiPossible(modele, nouveau)) return null
  const reference = modele.origine === 'CREE' ? `formation-${modele.id}` : modele.type
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOuverte(true)}>
        <Icone nom="signature" taille={16} /> {organismeSeul(signature) ? 'Signer et envoyer' : 'Envoyer pour signature'}
      </button>
      {ouverte && (
        <FenetreEnvoiSignature reference={reference} formation={formation} onFermer={() => setOuverte(false)}
          onAjouterSignature={carte ? () => { setOuverte(false); onAjouterSignature() } : null} />
      )}
    </>
  )
}
