import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import {
  horaires, joursAffiches, joursDeLaPeriode, jourLisible, JOURS_EN_PLUS, nombreDeJours, pastille, periodeParDefaut, PERIODES, texteJours,
} from './reglesEmargement'
import { FichiersFeuille } from './FichiersFeuille'
import { feuillesSession } from './serviceEmargement'
import './emargement.css'

// En cours et clôturée : petite barre et « 1 / 4 signés » (signes et attendus renvoyés par feuillesSession)
function Progression({ feuille }) {
  const part = feuille.attendus ? Math.min(100, Math.round((feuille.signes / feuille.attendus) * 100)) : 0
  return (
    <>
      <span className="em-progres" aria-hidden="true"><span style={{ width: `${part}%` }} /></span>
      <span className="em-signes">{feuille.signes} / {feuille.attendus} signés</span>
    </>
  )
}

// Une demi-journée : période, horaires, pastille de statut et ses boutons (maquette : emSlot)
function DemiJournee({ feuille, sessionId, formation, lectureSeule }) {
  const navigate = useNavigate()
  const { texte, classe } = pastille(feuille)
  const matin = feuille.periode === 'MATIN'
  const ouvrir = () => void navigate(`/sessions/${sessionId}/emargement/${feuille.id}`)
  const ecran = () => void navigate(`/sessions/${sessionId}/emargement/${feuille.id}/ecran`)
  const attendus = `${feuille.attendus} apprenant${feuille.attendus > 1 ? 's' : ''} attendu${feuille.attendus > 1 ? 's' : ''}`
  const enCours = feuille.statut === 'EN_COURS'
  return (
    <article className={`em-demi ${matin ? 'em-demi-matin' : 'em-demi-apres'}${enCours ? ' em-demi-en-cours' : ''}`}
      aria-label={`${feuille.periode_libelle} ${horaires(feuille)}`}>
      {/* Carte compacte (prototype-interface-amelioree) : en haut le carré « AM » / « PM », la demi-journée, ses
          horaires et la pastille, puis la ligne d'aide (attendus ou formateur, progression) ; en bas les boutons */}
      <div className="em-demi-haut">
        <span className="em-demi-ic" aria-hidden="true">{matin ? 'AM' : 'PM'}</span>
        <div className="em-demi-texte">
          <div className="em-demi-tete">
            <b>{feuille.periode_libelle}</b> <span className="em-aide">{horaires(feuille)}</span>
            <span className={`pill ${classe}`}>{texte}</span>
          </div>
          <p className="em-aide em-demi-sous">
            <span>{['A_VENIR', 'A_LANCER'].includes(feuille.statut) ? attendus : feuille.formateur}</span>
            {['EN_COURS', 'CLOTUREE'].includes(feuille.statut) && <Progression feuille={feuille} />}
          </p>
        </div>
      </div>
      {/* SCRUM-32 : session annulée : onglet en lecture seule, aucune action */}
      {!lectureSeule && <div className="em-demi-actions">
        {['A_VENIR', 'A_LANCER'].includes(feuille.statut) && <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Ouvrir</button>}
        {feuille.statut === 'A_LANCER' && <button type="button" className="btn btn-primary btn-sm" onClick={ecran}>▶ Lancer</button>}
        {feuille.statut === 'EN_COURS' && (
          <>
            <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Voir la feuille</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={ecran}>QR code</button>
          </>
        )}
        {/* SCRUM-271 : clôturée : feuille PDF et preuves (RG-E25), puis le détail ; non émargée : « Voir » pour le
            commentaire du gestionnaire (RG-E21) */}
        {feuille.statut === 'CLOTUREE' && <FichiersFeuille sessionId={sessionId} feuille={feuille} formation={formation} />}
        {feuille.statut === 'CLOTUREE' && <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Détail</button>}
        {feuille.statut === 'NON_EMARGEE' && <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Voir</button>}
      </div>}
    </article>
  )
}

// « À venir » (maquette prototype-sessions, em-more) : sous la liste, « 1 jour sur 6 » et « Voir plus » (3 jours de
// plus à chaque clic) ; tout affiché : « Voir moins » revient au prochain jour
function VoirPlus({ affiches, total, onChanger }) {
  const plus = affiches < total
  return (
    <div className="em-plus">
      <span className="em-plus-info">{texteJours(affiches, total)}</span>
      <button type="button" className="em-plus-b" onClick={() => onChanger(plus ? affiches + JOURS_EN_PLUS : 1)}>
        {plus ? 'Voir plus' : 'Voir moins'}
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true"><path d={plus ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} /></svg>
      </button>
    </div>
  )
}

// SCRUM-263 (RG-E47) : onglet Émargement de la session, juste après Planning : les feuilles (une par demi-journée)
// rangées en trois périodes, Aujourd'hui, À venir (le prochain jour d'abord, puis « Voir plus »), Passées
export function OngletEmargement({ session }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [choix, setChoix] = useState(null)
  const [nombreAVenir, setNombreAVenir] = useState(1)
  useEffect(() => { feuillesSession(session.id).then(setDonnees).catch(setErreur) }, [session.id])

  if (erreur) return <ErreurChargement erreur={erreur} />
  if (!donnees) return <p className="chargement">Chargement de l’émargement…</p>
  const { feuilles, aujourd_hui: aujourdHui } = donnees
  const periode = choix || periodeParDefaut(feuilles, aujourdHui)
  const tous = joursDeLaPeriode(feuilles, periode, aujourdHui)
  const jours = periode === 'avenir' ? joursAffiches(tous, nombreAVenir) : tous
  return (
    // Plus de cadre autour de l'onglet : un seul cadre par jour (pas de cadre dans un cadre)
    <section className="em-onglet" aria-label="Émargement de la session">
      <div className="em-periodes" role="tablist" aria-label="Période">
        {PERIODES.map((p) => {
          const n = nombreDeJours(feuilles, p.cle, aujourdHui)
          return (
            <button key={p.cle} type="button" role="tab" aria-selected={periode === p.cle} disabled={n === 0}
              className={`em-periode em-periode-${p.cle}${periode === p.cle ? ' actif' : ''}`} onClick={() => setChoix(p.cle)}>
              <span className="em-periode-point" aria-hidden="true" />{p.libelle}
              {p.cle !== 'aujourdhui' && <span className="em-nombre">{n}</span>}
            </button>
          )
        })}
      </div>
      {jours.length === 0 && <p className="em-aide">Aucune demi-journée pour cette période.</p>}
      {jours.map((jour) => (
        // Un cadre blanc par jour (maquette prototype-sessions, emday2) : la date, « Aujourd'hui », le nombre de demi-journées
        <div key={jour.date} className="em-jour">
          <div className="em-jour-tete">
            <h3>{jourLisible(jour.date)}{jour.date === aujourdHui && <span className="pill em-p-info">Aujourd’hui</span>}</h3>
            <span className="em-jour-sous">{jour.feuilles.length} demi-journée{jour.feuilles.length > 1 ? 's' : ''}</span>
          </div>
          <div className="em-demis">
            {jour.feuilles.map((f) => <DemiJournee key={f.id} feuille={f} sessionId={session.id} formation={session.formation_intitule}
                                                 lectureSeule={session.statut === 'ANNULEE'} />)}
          </div>
        </div>
      ))}
      {periode === 'avenir' && tous.length > 1 && (
        <VoirPlus affiches={jours.length} total={tous.length} onChanger={setNombreAVenir} />
      )}
    </section>
  )
}
