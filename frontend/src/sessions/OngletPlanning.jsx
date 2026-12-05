import Icone from '../components/Icone'
import { aujourdhuiParis } from './listeSessions'
import { datesEtLieu, horaires, intervenantsDuJour, intervient, joursPlanning, moisCalendrier } from './regleFiche'

const JOURS_SEMAINE = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

// SCRUM-201 (maquette « option C » : calendrier et cartes de jour) : onglet Planning de la fiche session, en lecture
// seule, à partir de la fiche (GET /sessions/<id>/, SCRUM-168). À gauche, le calendrier du ou des mois de la session
// (jours de session en vert clair, aujourd'hui en vert plein) ; à droite, une carte par jour, week-ends compris
// (« Jour N · Vendredi 27 nov. », formateurs et apprenants, horaires s'ils existent). Le jour en cours est mis en
// évidence (cadre vert et « Aujourd'hui »), les jours passés sont grisés.
// SCRUM-267 (RG-E50) : sous chaque jour de semaine, le matin et l'après-midi avec leurs horaires, lus sur les feuilles
// d'émargement ; une demi-journée modifiée porte « Modifié » et son lieu.
export function OngletPlanning({ session, aujourdhui = aujourdhuiParis() }) {
  const jours = joursPlanning(session, aujourdhui)
  const demiJournees = {}
  for (const d of session.demi_journees || []) (demiJournees[d.date] ??= []).push(d)
  const lieu = datesEtLieu(session).split(' · ').slice(1).join(' · ') // « Présentiel · Lyon » ou « Distanciel »
  const intervenants = intervenantsDuJour(session)
  const heures = horaires(session)
  return (
    <section className="card oa-carte" aria-labelledby="op-titre">
      <div className="oa-tete">
        <h2 id="op-titre">
          Planning <span className="oa-places">· {jours.length} {jours.length > 1 ? 'jours' : 'jour'} · {intervient(session).dates}</span>
        </h2>
        <span className="op-lieu">{lieu}</span>
      </div>
      <div className="op-corps">
        <div className="op-calendrier">
          {moisCalendrier(session, aujourdhui).map((m) => (
            <table key={m.titre} className="op-mois" aria-label={m.titre}>
              <caption>{m.titre}</caption>
              <thead><tr>{JOURS_SEMAINE.map((j, i) => <th key={i} scope="col">{j}</th>)}</tr></thead>
              <tbody>
                {Array.from({ length: Math.ceil(m.cases.length / 7) }, (_, s) => (
                  <tr key={s}>
                    {Array.from({ length: 7 }, (_, i) => {
                      const c = m.cases[s * 7 + i]
                      if (!c) return <td key={i} />
                      let classe = ''
                      if (c.aujourdhui) classe = 'op-c-auj'
                      else if (c.session) classe = 'op-c-session'
                      return <td key={i}><span className={classe}>{c.jour}</span></td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          <p className="op-legende">
            <span><i className="op-l-auj" aria-hidden="true" />Aujourd’hui</span>
            <span><i className="op-l-session" aria-hidden="true" />Jour de session</span>
          </p>
        </div>
        <ol className="op-jours" aria-label="Jours de la session">
          {jours.map((j) => (
            <li key={j.date} className={`op-jour op-${j.etat}`} aria-current={j.etat === 'aujourdhui' ? 'date' : undefined}>
              <div>
                <p className="op-titre">{j.titre}</p>
                <p className="op-qui"><Icone nom="personne" taille={14} />{intervenants}</p>
                {demiJournees[j.date] && <DemiJournees demis={demiJournees[j.date]} />}
              </div>
              {j.etat === 'aujourdhui' && <span className="op-auj">Aujourd’hui</span>}
              {j.etat !== 'aujourdhui' && !demiJournees[j.date] && heures && <span className="op-heures">{heures}</span>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

function DemiJournees({ demis }) {
  return (
    <ul className="op-demis" aria-label="Demi-journées">
      {demis.map((d) => (
        <li key={d.periode}>
          <span className="op-periode">{d.periode_libelle}</span>
          <span className="op-heures">{d.heure_debut} – {d.heure_fin}</span>
          {d.modifiee && <><span className="op-modifie">Modifié</span><span className="op-lieu-demi">{d.lieu}</span></>}
        </li>
      ))}
    </ul>
  )
}
