import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import { horaires, joursDeLaPeriode, jourLisible, nombreDeJours, pastille, periodeParDefaut, PERIODES } from './reglesEmargement'
import { feuillesSession } from './serviceEmargement'
import './emargement.css'

// Une demi-journée : période, horaires, pastille de statut et ses boutons (maquette : emSlot)
function DemiJournee({ feuille, sessionId }) {
  const navigate = useNavigate()
  const { texte, classe } = pastille(feuille)
  const ouvrir = () => void navigate(`/sessions/${sessionId}/emargement/${feuille.id}`)
  const ecran = () => void navigate(`/sessions/${sessionId}/emargement/${feuille.id}/ecran`)
  const attendus = `${feuille.attendus} apprenant${feuille.attendus > 1 ? 's' : ''} attendu${feuille.attendus > 1 ? 's' : ''}`
  return (
    <article className="em-demi" aria-label={`${feuille.periode_libelle} ${horaires(feuille)}`}>
      <div className="em-demi-tete">
        <b>{feuille.periode_libelle}</b> <span className="em-aide">{horaires(feuille)}</span>
      </div>
      <p className="em-aide">{['A_VENIR', 'A_LANCER'].includes(feuille.statut) ? attendus : feuille.formateur}</p>
      <span className={`pill ${classe}`}>{texte}</span>
      <div className="em-demi-actions">
        {['A_VENIR', 'A_LANCER'].includes(feuille.statut) && <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Ouvrir</button>}
        {feuille.statut === 'A_LANCER' && <button type="button" className="btn btn-primary btn-sm" onClick={ecran}>▶ Lancer</button>}
        {feuille.statut === 'EN_COURS' && (
          <>
            <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Voir la feuille</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={ecran}>QR code</button>
          </>
        )}
        {feuille.statut === 'CLOTUREE' && <button type="button" className="btn btn-line btn-sm" onClick={ouvrir}>Voir</button>}
      </div>
    </article>
  )
}

// SCRUM-250 (RG-E47) : onglet Émargement de la session, juste après Planning : les feuilles (une par demi-journée)
// rangées en trois périodes, Aujourd'hui, À venir, Passées
export function OngletEmargement({ session }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [choix, setChoix] = useState(null)
  useEffect(() => { feuillesSession(session.id).then(setDonnees).catch(setErreur) }, [session.id])

  if (erreur) return <ErreurChargement erreur={erreur} />
  if (!donnees) return <p className="chargement">Chargement de l’émargement…</p>
  const { feuilles, aujourd_hui: aujourdHui } = donnees
  const periode = choix || periodeParDefaut(feuilles, aujourdHui)
  const jours = joursDeLaPeriode(feuilles, periode, aujourdHui)
  return (
    <section className="card em-onglet" aria-label="Émargement de la session">
      <div className="em-periodes" role="tablist" aria-label="Période">
        {PERIODES.map((p) => {
          const n = nombreDeJours(feuilles, p.cle, aujourdHui)
          return (
            <button key={p.cle} type="button" role="tab" aria-selected={periode === p.cle} disabled={n === 0}
              className={`em-periode${periode === p.cle ? ' actif' : ''}`} onClick={() => setChoix(p.cle)}>
              {p.libelle}{p.cle !== 'aujourdhui' && <span className="em-nombre">{n}</span>}
            </button>
          )
        })}
      </div>
      {jours.length === 0 && <p className="em-aide">Aucune demi-journée pour cette période.</p>}
      {jours.map((jour) => (
        <div key={jour.date} className="em-jour">
          <h3>{jourLisible(jour.date)}{jour.date === aujourdHui && <span className="pill em-p-info">Aujourd’hui</span>}</h3>
          <div className="em-demis">
            {jour.feuilles.map((f) => <DemiJournee key={f.id} feuille={f} sessionId={session.id} />)}
          </div>
        </div>
      ))}
    </section>
  )
}
