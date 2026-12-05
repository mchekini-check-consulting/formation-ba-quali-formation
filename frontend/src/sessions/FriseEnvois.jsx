import Icone from '../components/Icone'
import {
  aEnvoyer, delaiEnvoi, etatEnvoi, groupesDestinataires, maintenantParis, libelleMode, nombreEnvois, partiesFrise,
} from './regleEnvoi'
import { compteur, pastilleReponses } from './regleQuestionnaires'
import { dateFr } from './serviceApi'

// SCRUM-177 : carte « Envois programmés · N envois », frise verticale (choix de la BA) en trois parties toujours affichées
// (avant, pendant, après la formation), envois triés par date puis heure. Une ligne par envoi : date et heure, délai,
// documents, destinataires et mode. SCRUM-173 : stylo (`onModifier`) et corbeille (`onSupprimer`) sur chaque envoi.
// SCRUM-207 : le nom de chaque document est cliquable (`onOuvrir(envoi, numero)`, numéro à partir de 1).
// SCRUM-175 : envoi parti : « Envoyé le … » (heure de Paris donnée par le serveur), sans stylo ni corbeille ;
// « Non envoyé : <raison> » sinon, stylo et corbeille gardés pour le corriger et le reprogrammer.
// SCRUM-176 : « Envoyer » (`onEnvoyer`) sur chaque envoi pas encore parti, quel que soit son mode (aussi « Non envoyé »,
// décision BA) ; « Me le rappeler » arrivé à sa date et son heure : pastille orange « À envoyer ».
// SCRUM-174 : chaque groupe de destinataires (« Apprenants (3) ») est cliquable : `onDestinataires(envoi, categorie)`.
// SCRUM-208 : la pastille « Envoyé · 1 échec » ouvre tous les destinataires : `onDestinataires(envoi, null)`.
// Demande de la BA (onglet Questionnaires, `reponses`) : sur un envoi parti, chaque questionnaire a son compteur
// « 2 réponses sur 3 » et une pastille (« 1 en attente » / « Toutes les réponses reçues ») ; un clic sur l'un ou l'autre
// ouvre la fenêtre « Destinataires » de l'envoi. Sans `reponses` (onglet Documents) : rien ne change.
function QuestionnaireRepondu({ envoi, element, numero, onOuvrir, onDestinataires }) {
  const pastille = pastilleReponses(element)
  return (
    <li>
      <button type="button" className="fe-document" onClick={() => onOuvrir(envoi, numero)}>{element.nom}</button>
      {element.attendus > 0 && (
        <>
          {' · '}
          <button type="button" className="fe-destinataires" onClick={() => onDestinataires(envoi, null)}>{compteur(element)}</button>
          <button type="button" className={`app-pastille fe-pastille ${pastille.classe}`} onClick={() => onDestinataires(envoi, null)}>
            {pastille.texte}
          </button>
        </>
      )}
    </li>
  )
}

export function FriseEnvois({ envois, session, onModifier, onSupprimer, onOuvrir, onEnvoyer, onDestinataires, reponses = false }) {
  const maintenant = maintenantParis()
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
                  {partie.envois.map((e) => ({ e, etat: etatEnvoi(e) })).map(({ e, etat }) => (
                    <li key={e.id} className="fe-envoi">
                      <div className="fe-ligne">
                        <span className="fe-quand">{dateFr(e.date)} · {e.heure}</span>
                        <span className="fe-delai">{delaiEnvoi(e.date, session)}</span>
                        {aEnvoyer(e, maintenant) && <span className="fe-a-envoyer">À envoyer</span>}
                        {!etat.parti && <span className="fe-actions">
                          <button type="button" className="fe-envoyer" aria-label={`Envoyer l’envoi du ${dateFr(e.date)} à ${e.heure}`}
                                  onClick={() => onEnvoyer(e)}>
                            Envoyer
                          </button>
                          <button type="button" className="fe-icone" aria-label={`Modifier l’envoi du ${dateFr(e.date)} à ${e.heure}`}
                                  title="Modifier" onClick={() => onModifier(e)}>
                            <Icone nom="pen" taille={15} />
                          </button>
                          <button type="button" className="fe-icone fe-supprimer" aria-label={`Supprimer l’envoi du ${dateFr(e.date)} à ${e.heure}`}
                                  title="Supprimer" onClick={() => onSupprimer(e)}>
                            <Icone nom="trash" taille={15} />
                          </button>
                        </span>}
                      </div>
                      {reponses && etat.parti ? (
                        <ul className="fe-quoi fe-reponses" aria-label="Réponses aux questionnaires">
                          {e.elements.map((el, i) => (
                            <QuestionnaireRepondu key={`${el.type}-${el.reference}`} envoi={e} element={el} numero={i + 1}
                                                  onOuvrir={onOuvrir} onDestinataires={onDestinataires} />
                          ))}
                        </ul>
                      ) : (
                      <p className="fe-quoi">
                        {e.elements.map((el, i) => (
                          <span key={`${el.type}-${el.reference}`}>
                            {i > 0 && ' + '}
                            <button type="button" className="fe-document" onClick={() => onOuvrir(e, i + 1)}>{el.nom}</button>
                          </span>
                        ))}
                      </p>
                      )}
                      <div className="fe-ligne fe-detail">
                        <span>
                          {groupesDestinataires(e.destinataires).map((g, i) => (
                            <span key={g.valeur}>
                              {i > 0 && ' · '}
                              <button type="button" className="fe-destinataires" onClick={() => onDestinataires(e, g.valeur)}>{g.libelle}</button>
                            </span>
                          ))}
                        </span>
                        <span className={`fe-mode fe-mode-${e.mode.toLowerCase()}`}>{libelleMode(e.mode)}</span>
                      </div>
                      {etat.echecs > 0 && (
                        <button type="button" className="fe-statut fe-echec" onClick={() => onDestinataires(e, null)}>{etat.texte}</button>
                      )}
                      {etat.texte && !etat.echecs && (
                        <p className={`fe-statut ${etat.parti ? 'fe-envoye' : 'fe-non-envoye'}`}>{etat.texte}</p>
                      )}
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
