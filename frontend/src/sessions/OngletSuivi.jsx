import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { FenetreDestinataires } from './FenetreDestinataires'
import { estAnnulee } from './regleAnnulation'
import { groupesDestinataires, heureFr, nombreEnvois, partiesFrise } from './regleEnvoi'
import { envoisSuivis, etatSuivi, iconeEnvoi, modeSuivi, nomsEnvoi, typesEnvoi } from './regleSuivi'
import { dateFr, envoisSession } from './serviceApi'

// SCRUM-285 (maquettes 285_1 et 285_2) : onglet « Suivi des envois » : tous les envois de la session (documents,
// questionnaires et quiz ; un envoi mixte existant en entier), dans une frise unique par date (avant, pendant, après la
// formation), comme le tableau des autres onglets, avec une colonne « Type » et l'état de chaque envoi. Consultation
// seule : ni envoi, ni programmation, ni modification, ni suppression. Un clic sur un envoi (ou sur un groupe de
// destinataires) ouvre la fenêtre « Destinataires » existante (réception, réponses, scores), elle aussi en lecture seule.

// Une ligne : icône, noms, étiquettes de type, destinataires, mode, date, état
function LigneSuivi({ envoi: e, cle, onDestinataires }) {
  const etat = etatSuivi(e)
  const noms = nomsEnvoi(e)
  return (
    <li className="te-ligne su-ligne">
      <div className="te-docs">
        <span className={`te-vignette te-vignette-${cle}`} aria-hidden="true"><Icone nom={iconeEnvoi(e)} taille={16} /></span>
        <button type="button" className="te-document su-noms" aria-haspopup="dialog"
                aria-label={`Destinataires de l’envoi : ${noms.join(', ')}`} onClick={() => onDestinataires(e, null)}>
          {noms.map((nom) => <span key={nom} className="su-nom">{nom}</span>)}
        </button>
      </div>
      <div className="su-types">
        {typesEnvoi(e).map((t) => <span key={t.cle} className={`su-type su-type-${t.cle}`}>{t.libelle}</span>)}
      </div>
      <div className="te-dest">
        <span>
          {groupesDestinataires(e.destinataires).map((g, i) => (
            <span key={g.valeur}>
              {i > 0 && <span className="te-virgule">, </span>}
              <button type="button" className="te-groupe" onClick={() => onDestinataires(e, g.valeur)}>{g.libelle}</button>
            </span>
          ))}
        </span>
      </div>
      <div className="te-mode">{modeSuivi(e.mode)}</div>
      <div className="te-date"><span className="te-jour">{dateFr(e.date)}</span> <span className="te-heure">à {heureFr(e.heure)}</span></div>
      <div className="te-statut"><span className={`su-etat su-etat-${etat.cle}`}>{etat.texte}</span></div>
    </li>
  )
}

// Une partie (avant, pendant, après la formation) avec son nombre d'envois
function PartieSuivi({ partie, onDestinataires }) {
  const id = `su-${partie.cle}`
  return (
    <section className="te-partie" aria-labelledby={id}>
      <div className="te-partie-tete">
        <h3 id={id} className="te-titre">
          <span className={`te-titre-${partie.cle}`}>{partie.titre.split(' · ')[0]}</span>
          {partie.periode && <>{' '}<span className="te-periode">· {partie.periode}</span></>}
        </h3>
        <span className="te-compte">{nombreEnvois(partie.envois.length)}</span>
      </div>
      {partie.envois.length === 0 ? <p className="te-aucun">Aucun envoi prévu.</p> : (
        <ul className="te-lignes" aria-labelledby={id}>
          {partie.envois.map((e) => <LigneSuivi key={e.id} envoi={e} cle={partie.cle} onDestinataires={onDestinataires} />)}
        </ul>
      )}
    </section>
  )
}

function Contenu({ envois, erreur, session, onDestinataires }) {
  if (erreur) return <ErreurChargement erreur={erreur} />
  if (envois === null) return <p className="chargement">Chargement des envois…</p>
  if (envois.length === 0) return <p className="te-aucun">Aucun envoi pour cette session.</p>
  return (
    <section className="te-tableau su-tableau" aria-labelledby="su-titre">
      <div className="te-colonnes" aria-hidden="true">
        <span>Envois</span><span>Type</span><span>Destinataires</span><span>Mode</span><span>Date</span><span>État</span>
      </div>
      {partiesFrise(envois, session).map((partie) => <PartieSuivi key={partie.cle} partie={partie} onDestinataires={onDestinataires} />)}
    </section>
  )
}

export function OngletSuivi({ session }) {
  const [envois, setEnvois] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [destinataires, setDestinataires] = useState(null) // { envoi, categorie }
  useEffect(() => {
    let actif = true
    envoisSession(session.id)
      .then((r) => { if (actif) setEnvois(envoisSuivis(r.envois)) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [session.id])
  const annulee = estAnnulee(session)
  return (
    <section className="su-onglet" aria-label="Suivi des envois">
      <h2 className="ap-cache" id="su-titre">Suivi des envois{envois?.length > 0 && ` · ${nombreEnvois(envois.length)}`}</h2>
      <p className="su-intro">
        {annulee
          ? 'Session annulée : tous ses envois restent visibles ; ceux qui n’étaient pas encore partis sont « Annulé ».'
          : 'Consultation seule. Cliquez sur un envoi pour voir ses destinataires.'}
      </p>
      <Contenu envois={envois} erreur={erreur} session={session}
               onDestinataires={(envoi, categorie) => setDestinataires({ envoi, categorie })} />
      {destinataires && (
        <FenetreDestinataires sessionId={session.id} envoi={destinataires.envoi} categorie={destinataires.categorie}
                              onFermer={() => setDestinataires(null)} lectureSeule />
      )}
    </section>
  )
}
