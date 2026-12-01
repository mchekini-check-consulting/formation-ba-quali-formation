import {
  delaiEnvoi, libelleElements, libelleMode, nombreEnvois, partiesFrise, resumeDestinataires,
} from './regleEnvoi'
import { dateFr } from './serviceApi'

// SCRUM-177 : carte « Envois programmés · N envois », frise verticale (choix de la BA) en trois parties toujours affichées
// (avant, pendant, après la formation), envois triés par date puis heure. Une ligne par envoi : date et heure, délai,
// documents, destinataires et mode.
export function FriseEnvois({ envois, session }) {
  return (
    <section className="fe-carte" aria-labelledby="fe-titre">
      <h2 id="fe-titre">Envois programmés <span className="fe-nombre">· {nombreEnvois(envois.length)}</span></h2>
      <ol className="fe-frise">
        {partiesFrise(envois, session).map((partie) => (
          <li key={partie.cle} className="fe-partie">
            <h3 id={`fe-${partie.cle}`}>{partie.titre}</h3>
            {partie.envois.length === 0
              ? <p className="fe-aucun">Aucun envoi prévu.</p>
              : (
                <ul className="fe-envois" aria-labelledby={`fe-${partie.cle}`}>
                  {partie.envois.map((e) => (
                    <li key={e.id} className="fe-envoi">
                      <div className="fe-ligne">
                        <span className="fe-quand">{dateFr(e.date)} · {e.heure}</span>
                        <span className="fe-delai">{delaiEnvoi(e.date, session)}</span>
                      </div>
                      <p className="fe-quoi">{libelleElements(e.elements)}</p>
                      <div className="fe-ligne fe-detail">
                        <span>{resumeDestinataires(e.destinataires)}</span>
                        <span className={`fe-mode fe-mode-${e.mode.toLowerCase()}`}>{libelleMode(e.mode)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
          </li>
        ))}
      </ol>
    </section>
  )
}
