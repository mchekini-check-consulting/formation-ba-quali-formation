import { useEffect, useRef, useState } from 'react'
import Icone from '../components/Icone'
import {
  casesMois, choisirJour, dansPeriode, JOURS_SEMAINE, jourLong, libellePeriode, moisDe, moisVoisin, titreMois,
} from './calendrierPeriode'
import { aujourdhuiParis } from './listeSessions'

// SCRUM-196 (demande de la BA) : filtre « Période » de la page Sessions, bouton présenté comme les autres filtres. Un clic
// ouvre un calendrier : 1er clic sur un jour = début, 2e clic = fin (la période s'applique et le calendrier se ferme).
// « Appliquer » garde un début seul (« À partir du … ») ; « Effacer » retire la période. Échap ou un clic à côté ferment
// le calendrier sans rien changer.
// `libelle` : nom du filtre (« Période » par défaut ; SCRUM-172 : « Date de réception »)
export function ChoixPeriode({ du, au, onChoisir, aujourdhui = aujourdhuiParis(), libelle = 'Période' }) {
  const [ouvert, setOuvert] = useState(false)
  const [choix, setChoix] = useState({ du, au })
  const [mois, setMois] = useState(moisDe(du || aujourdhui))
  const zone = useRef(null)

  const ouvrir = () => { setChoix({ du, au }); setMois(moisDe(du || au || aujourdhui)); setOuvert(true) }
  const appliquer = (periode) => { onChoisir(periode); setOuvert(false) }

  useEffect(() => {
    if (!ouvert) return undefined
    const echap = (e) => { if (e.key === 'Escape') setOuvert(false) }
    const clicAcote = (e) => { if (!zone.current?.contains(e.target)) setOuvert(false) }
    document.addEventListener('keydown', echap)
    document.addEventListener('mousedown', clicAcote)
    return () => { document.removeEventListener('keydown', echap); document.removeEventListener('mousedown', clicAcote) }
  }, [ouvert])

  const cliquer = (jour) => {
    const suivant = choisirJour(choix, jour)
    if (suivant.au) appliquer(suivant)
    else setChoix(suivant)
  }
  const cases = casesMois(mois)
  return (
    <span className="sr-filtre sr-periode" ref={zone}>
      <span aria-hidden="true">{libelle}</span>
      <button type="button" className={`app-inp sr-periode-bouton${du || au ? ' actif' : ''}`} aria-label={`Filtrer par ${libelle.toLowerCase()} : ${libellePeriode({ du, au })}`}
              aria-haspopup="dialog" aria-expanded={ouvert} onClick={() => (ouvert ? setOuvert(false) : ouvrir())}>
        <Icone nom="cal" taille={16} /><span>{libellePeriode({ du, au })}</span>
      </button>
      {ouvert && (
        <div className="sr-calendrier" role="dialog" aria-label={`Choisir la ${libelle.toLowerCase()}`}>
          <div className="sr-cal-tete">
            <button type="button" className="sr-cal-nav" aria-label="Mois précédent" onClick={() => setMois(moisVoisin(mois, -1))}>‹</button>
            <b aria-live="polite">{titreMois(mois)}</b>
            <button type="button" className="sr-cal-nav" aria-label="Mois suivant" onClick={() => setMois(moisVoisin(mois, 1))}>›</button>
          </div>
          <p className="sr-cal-aide">{choix.du ? `Début : ${jourLong(choix.du)}. Choisissez la fin.` : 'Choisissez le premier jour.'}</p>
          <div className="sr-cal-grille">
            {JOURS_SEMAINE.map((j, i) => <span key={`s${i}`} className="sr-cal-semaine" aria-hidden="true">{j}</span>)}
            {cases.map((jour, i) => (jour
              ? (
                <button type="button" key={jour} aria-label={jourLong(jour)} aria-pressed={dansPeriode(jour, choix)}
                        className={[dansPeriode(jour, choix) && 'dans', (jour === choix.du || jour === choix.au) && 'borne', jour === aujourdhui && 'auj']
                          .filter(Boolean).join(' ')}
                        onClick={() => cliquer(jour)}>
                  {Number(jour.slice(8, 10))}
                </button>
              )
              : <span key={`v${i}`} />))}
          </div>
          <div className="sr-cal-pied">
            <button type="button" className="btn btn-line" onClick={() => appliquer({ du: '', au: '' })}>Effacer</button>
            <button type="button" className="btn btn-primary" disabled={!choix.du} onClick={() => appliquer(choix)}>Appliquer</button>
          </div>
        </div>
      )}
    </span>
  )
}
