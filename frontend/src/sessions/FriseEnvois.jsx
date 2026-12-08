import { useState } from 'react'
import Icone from '../components/Icone'
import { BoutonFichier } from './ChoixFichier'
import { useBloquerOuvertureFichier, useDepotFichier } from './depotFichier'
import { importerUnFichier } from './fichierEnvoi'
import { FenetreDateEnvoi } from './FenetreDateEnvoi'
import {
  aEnvoyer, dateHeurePassee, delaiEnvoi, etatEnvoi, groupesDestinataires, maintenantParis, libelleMode, nombreEnvois, partiesFrise,
} from './regleEnvoi'
import { aussiEnvoye } from './regleArrivee'
import {
  bandeauAttente, categoriesVides, conseilleeDepassee, enAttente, estBloque, lendemain, libelleAttente, libelleBlocage,
} from './reglePlanType'
import { compteur, pastilleReponses } from './regleQuestionnaires'
import { ajouterElementEnvoi, dateFr } from './serviceApi'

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
// SCRUM-199 : envoi parti puis envoyé à un apprenant ajouté en cours de route : « Aussi envoyé à … le JJ/MM ».
// SCRUM-202 : carte d'un envoi. `depot` : envoi « Document à ajouter » : un fichier glissé sur la carte est mis en
// évidence puis ajouté comme avec « Importer un fichier » (`onFichier`) ; sinon curseur « interdit »
function CarteEnvoi({ className, depot, nom, onFichier, children }) {
  const { survol, gestionnaires } = useDepotFichier(depot, onFichier)
  return (
    <li className={`${className}${survol ? ' pt-survol' : ''}`} aria-label={nom ? `Envoi « ${nom} »` : undefined} {...gestionnaires}>
      {children}
    </li>
  )
}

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

// SCRUM-202 : envoi du plan type sans fichier : nom de l'envoi, pastille « Document à ajouter » (« Questionnaire à
// choisir ») et « + Ajouter le document » ; il ne part pas (pas de bouton « Envoyer ») ; bandeau « N envois attendent
// leur document » en haut (`attente` : DOCUMENT dans l'onglet Documents, QUESTIONNAIRE dans l'onglet Questionnaires).
// Date passée au moment de l'ajout : petite fenêtre « Date d'envoi » préremplie avec demain 09:00 ; « Annuler » : rien
// n'est ajouté (décision BA). Envoi bloqué (aucun destinataire de sa catégorie) : pastille « Bloquée · … », pas
// d'« Envoyer ». `onRemplacer(envoi)` : envoi mis à jour ; `onMessage(texte)` : erreur à afficher.
// SCRUM-32 : `lectureSeule` (session annulée) : titre « Envois », ni bandeau ni action ; envoi annulé : nom barré et
// « Annulé » ; e-mail d'annulation : « Annulation de la session » avec son état (envoyé, échecs).
export function FriseEnvois({ envois, session, onModifier, onSupprimer, onOuvrir, onEnvoyer, onDestinataires, reponses = false,
  attente = 'DOCUMENT', onRemplacer = () => {}, onMessage = () => {}, lectureSeule = false }) {
  const maintenant = maintenantParis()
  const [dateDemandee, setDateDemandee] = useState(null) // { envoi, element }
  useBloquerOuvertureFichier() // fichier lâché à côté d'une carte : pas ouvert par le navigateur
  const bandeau = lectureSeule ? null : bandeauAttente(envois, attente)

  async function ajouter(envoi, element, date = null) {
    try {
      const corps = { type: element.type, reference: element.reference, ...(date ? { date: date.date, heure: date.heure } : {}) }
      onRemplacer(await ajouterElementEnvoi(session.id, envoi.id, corps))
    } catch (e) {
      onMessage(e.message)
    }
  }
  function choisi(envoi, element) {
    if (dateHeurePassee(envoi.date, envoi.heure, maintenant)) setDateDemandee({ envoi, element })
    else void ajouter(envoi, element)
  }
  return (
    <section className="fe-carte" aria-labelledby="fe-titre">
      <h2 id="fe-titre">{lectureSeule ? 'Envois' : 'Envois programmés'} <span className="fe-nombre">· {nombreEnvois(envois.length)}</span></h2>
      {bandeau && (
        <div className="fe-bandeau-attente" role="status">
          <Icone nom="alert" taille={18} /><span><b>{bandeau.titre}</b> {bandeau.texte}</span>
        </div>
      )}
      <ol className="fe-frise">
        {partiesFrise(envois, session).map((partie) => (
          <li key={partie.cle} className="fe-partie">
            <h3 id={`fe-${partie.cle}`}>{partie.titre}</h3>
            {partie.envois.length === 0
              ? <p className="fe-aucun">Aucun envoi prévu.</p>
              : (
                <ul className="fe-envois" aria-labelledby={`fe-${partie.cle}`}>
                  {partie.envois.map((e) => ({ e, etat: etatEnvoi(e), incomplet: enAttente(e) && e.statut !== 'ANNULE', bloque: estBloque(e) && e.statut !== 'ANNULE' })).map(({ e, etat, incomplet, bloque }) => (
                    <CarteEnvoi key={e.id} className={`fe-envoi${incomplet ? ' fe-incomplet' : ''}`}
                                depot={incomplet && e.attente === 'DOCUMENT' && !etat.parti} nom={e.nom_plan}
                                onFichier={(fichier) => importerUnFichier(session, fichier).then((element) => choisi(e, element), (err) => onMessage(err.message))}>
                      <div className="fe-ligne">
                        <span className="fe-quand">{dateFr(e.date)} · {e.heure}</span>
                        <span className="fe-delai">{delaiEnvoi(e.date, session)}</span>
                        {incomplet && <span className="fe-attente">{libelleAttente(e)}</span>}
                        {bloque && <span className="fe-bloquee"><Icone nom="cadenas" taille={12} /> {libelleBlocage(e)}</span>}
                        {!incomplet && !bloque && !lectureSeule && aEnvoyer(e, maintenant) && <span className="fe-a-envoyer">À envoyer</span>}
                        {!etat.parti && !lectureSeule && <span className="fe-actions">
                          {!incomplet && !bloque && (
                            <button type="button" className="fe-envoyer" aria-label={`Envoyer l’envoi du ${dateFr(e.date)} à ${e.heure}`}
                                    onClick={() => onEnvoyer(e)}>
                              Envoyer
                            </button>
                          )}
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
                      {conseilleeDepassee(e) && <p className="fe-conseillee"><Icone nom="alert" taille={12} /> {conseilleeDepassee(e)}</p>}
                      {reponses && etat.parti ? (
                        <ul className="fe-quoi fe-reponses" aria-label="Réponses aux questionnaires">
                          {e.elements.map((el, i) => (
                            <QuestionnaireRepondu key={`${el.type}-${el.reference}`} envoi={e} element={el} numero={i + 1}
                                                  onOuvrir={onOuvrir} onDestinataires={onDestinataires} />
                          ))}
                        </ul>
                      ) : e.elements.length === 0 && !incomplet ? (
                        <p className={`fe-quoi${etat.annule ? ' fe-barre' : ''}`}><b>{e.nom_plan || 'Envoi'}</b></p>
                      ) : incomplet ? (
                        <p className="fe-quoi fe-quoi-attente">
                          <b>{e.nom_plan}</b>
                          <BoutonFichier session={session} attente={e.attente} nomEnvoi={e.nom_plan} onErreur={onMessage}
                                         onChoisi={(element) => choisi(e, element)} />
                        </p>
                      ) : (
                      <p className={`fe-quoi${etat.annule ? ' fe-barre' : ''}`}>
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
                          {bloque && e.destinataires.length === 0 && <span className="fe-vides">{categoriesVides(e)}</span>}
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
                        <p className={`fe-statut ${etat.parti ? 'fe-envoye' : etat.annule ? 'fe-annule' : 'fe-non-envoye'}`}>{etat.texte}</p>
                      )}
                      {aussiEnvoye(e).map((texte) => <p key={texte} className="fe-statut fe-aussi">{texte}</p>)}
                    </CarteEnvoi>
                  ))}
                </ul>
              )}
          </li>
        ))}
      </ol>
      {dateDemandee && (
        <FenetreDateEnvoi nomEnvoi={dateDemandee.envoi.nom_plan || dateDemandee.element.nom} {...lendemain(maintenant)}
                          proposee={lendemain(maintenant)} onAnnuler={() => setDateDemandee(null)}
                          onValider={(date, heure) => {
                            const { envoi, element } = dateDemandee
                            setDateDemandee(null)
                            void ajouter(envoi, element, { date, heure })
                          }} />
      )}
    </section>
  )
}
