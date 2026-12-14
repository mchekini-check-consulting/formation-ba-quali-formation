import Icone from '../components/Icone'
import { BoutonFichier } from './ChoixFichier'
import { useAjoutElement } from './ajoutElement'
import { CarteEnvoi } from './FriseEnvois'
import { importerUnFichier } from './fichierEnvoi'
import {
  aEnvoyer, groupesDestinataires, heureFr, idLigneEnvoi, libelleModeTableau, maintenantParis, nombreEnvois, partiesFrise, pastilleEnvoi,
} from './regleEnvoi'
import { aussiEnvoye } from './regleArrivee'
import { categoriesVides, conseilleeDepassee, enAttente, estBloque } from './reglePlanType'
import { dateFr } from './serviceApi'

// « Envoyer » (envoi programmé), stylo et corbeille d'un envoi pas encore parti ; « Document à ajouter » et « Bloqué » :
// pas d'« Envoyer » (SCRUM-202). Mêmes fenêtres qu'avant (SCRUM-173, 176).
function ActionsLigne({ envoi, envoyable, onEnvoyer, onModifier, onSupprimer }) {
  const quand = `${dateFr(envoi.date)} à ${envoi.heure}`
  return (
    <>
      {envoyable && (
        <button type="button" className="te-envoyer" aria-label={`Envoyer l’envoi du ${quand}`} onClick={() => onEnvoyer(envoi)}>
          <Icone nom="envoi" taille={15} />Envoyer
        </button>
      )}
      <button type="button" className="te-icone" aria-label={`Modifier l’envoi du ${quand}`} title="Modifier l’envoi" onClick={() => onModifier(envoi)}>
        <Icone nom="pen" taille={16} />
      </button>
      <button type="button" className="te-icone te-supprimer" aria-label={`Supprimer l’envoi du ${quand}`} title="Supprimer l’envoi"
              onClick={() => onSupprimer(envoi)}>
        <Icone nom="trash" taille={16} />
      </button>
    </>
  )
}

// Colonne « Documents » : noms cliquables reliés par « + » (SCRUM-207) ; « Document à ajouter » : nom de l'envoi et
// « + Ajouter le document » (SCRUM-202) ; envoi sans élément : son nom ; envoi annulé (SCRUM-32) : nom barré
function Documents({ envoi, incomplet, session, onOuvrir, onMessage, onChoisi }) {
  if (incomplet) {
    return (
      <span className="te-noms">
        <span className="te-nom">{envoi.nom_plan}</span>
        <BoutonFichier session={session} attente={envoi.attente} nomEnvoi={envoi.nom_plan} onErreur={onMessage} onChoisi={onChoisi}
                       classe="te-ajouter" />
      </span>
    )
  }
  const barre = envoi.statut === 'ANNULE' ? ' te-barre' : ''
  if (envoi.elements.length === 0) return <span className={`te-noms${barre}`}><span className="te-nom">{envoi.nom_plan || 'Envoi'}</span></span>
  return (
    <span className={`te-noms${barre}`}>
      {envoi.elements.map((el, i) => (
        <span key={`${el.type}-${el.reference}`}>
          {i > 0 && <span className="te-plus"> + </span>}
          <button type="button" className="te-document" onClick={() => onOuvrir(envoi, i + 1)}>{el.nom}</button>
        </span>
      ))}
    </span>
  )
}

// Colonne « État » : pastille grise ; point orange si l'envoi demande une action ; envoi parti : « Envoyé » et un ⓘ dont
// l'infobulle (date et heure réelles de départ) n'apparaît qu'au survol ou au focus ; « Envoyé · 1 échec » : ouvre les
// destinataires (SCRUM-208)
function Pastille({ envoi, pastille, onDestinataires }) {
  const classe = `te-etat${pastille.action ? ' te-action' : ''}`
  if (pastille.echecs) {
    return <button type="button" className={`${classe} te-etat-lien`} aria-haspopup="dialog" onClick={() => onDestinataires(envoi, null)}>{pastille.texte}</button>
  }
  if (!pastille.info) return <span className={classe}>{pastille.texte}</span>
  return (
    <span className={`${classe} te-etat-info`}>
      {pastille.texte}
      <button type="button" className="te-info" aria-label={pastille.info}><Icone nom="info" taille={14} /></button>
      <span className="te-bulle" role="tooltip">{pastille.info}</span>
    </span>
  )
}

// Maquette XE6 : envois de l'onglet Documents en tableau épuré (DOCUMENTS · DESTINATAIRES · MODE · DATE · ÉTAT), en trois
// parties toujours affichées (avant, pendant, après la formation), triées par date (SCRUM-177). Pas de délai (décision
// produit). Les clics ouvrent les mêmes fenêtres que la frise (SCRUM-170 à 176, 202, 207, 208). `lectureSeule`
// (SCRUM-32, session annulée) : aucune action.
export function TableauEnvois({ envois, session, onModifier, onSupprimer, onOuvrir, onEnvoyer, onDestinataires,
  onRemplacer = () => {}, onMessage = () => {}, lectureSeule = false }) {
  const maintenant = maintenantParis()
  const { choisi, fenetreDate } = useAjoutElement(session, maintenant, onRemplacer, onMessage)
  return (
    <section className="te-tableau" aria-labelledby="od-titre">
      <div className="te-colonnes" aria-hidden="true">
        <span>Documents</span><span>Destinataires</span><span>Mode</span><span>Date</span><span>État</span><span />
      </div>
      {partiesFrise(envois, session).map((partie) => (
        <section key={partie.cle} className="te-partie" aria-labelledby={`te-${partie.cle}`}>
          <div className="te-partie-tete">
            <h3 id={`te-${partie.cle}`} className="te-titre">
              <span className={`te-titre-${partie.cle}`}>{partie.titre.split(' · ')[0]}</span>
              {partie.periode && <>{' '}<span className="te-periode">· {partie.periode}</span></>}
            </h3>
            <span className="te-compte">{nombreEnvois(partie.envois.length)}</span>
          </div>
          {partie.envois.length === 0
            ? <p className="te-aucun">Aucun envoi prévu.</p>
            : (
              <ul className="te-lignes" aria-labelledby={`te-${partie.cle}`}>
                {partie.envois.map((e) => {
                  const annule = e.statut === 'ANNULE'
                  const parti = e.statut === 'ENVOYE'
                  const incomplet = enAttente(e) && !annule && !parti
                  const bloque = estBloque(e) && !annule && !parti
                  const pastille = pastilleEnvoi(e, { incomplet, bloque, aEnvoyerMaintenant: !lectureSeule && aEnvoyer(e, maintenant) })
                  const notes = [
                    bloque && e.motif_blocage,
                    e.statut === 'NON_ENVOYE' && e.motif_non_envoi,
                    conseilleeDepassee(e),
                    ...aussiEnvoye(e),
                  ].filter(Boolean)
                  return (
                    <CarteEnvoi key={e.id} id={idLigneEnvoi(e)} className={`te-ligne${bloque ? ' te-attenuee' : ''}`}
                                depot={incomplet && e.attente === 'DOCUMENT'} nom={e.nom_plan}
                                onFichier={(fichier) => importerUnFichier(session, fichier).then((element) => choisi(e, element), (err) => onMessage(err.message))}>
                      <div className="te-docs">
                        <span className={`te-vignette te-vignette-${partie.cle}`} aria-hidden="true"><Icone nom="doc" taille={16} /></span>
                        <Documents envoi={e} incomplet={incomplet} session={session} onOuvrir={onOuvrir} onMessage={onMessage}
                                   onChoisi={(element) => choisi(e, element)} />
                      </div>
                      <div className="te-dest">
                        <span>
                          {bloque && e.destinataires.length === 0 && <span className="te-gris">{categoriesVides(e)}</span>}
                          {groupesDestinataires(e.destinataires).map((g, i) => (
                            <span key={g.valeur}>
                              {i > 0 && <span className="te-virgule">, </span>}
                              <button type="button" className="te-groupe" onClick={() => onDestinataires(e, g.valeur)}>{g.libelle}</button>
                            </span>
                          ))}
                        </span>
                        {notes.map((texte) => <span key={texte} className="te-note">{texte}</span>)}
                      </div>
                      <div className="te-mode">{libelleModeTableau(e.mode)}</div>
                      <div className="te-date"><span className="te-jour">{dateFr(e.date)}</span> <span className="te-heure">à {heureFr(e.heure)}</span></div>
                      <div className="te-statut"><Pastille envoi={e} pastille={pastille} onDestinataires={onDestinataires} /></div>
                      <div className="te-actions">
                        {!parti && !annule && !lectureSeule && (
                          <ActionsLigne envoi={e} envoyable={!incomplet && !bloque} onEnvoyer={onEnvoyer} onModifier={onModifier}
                                        onSupprimer={onSupprimer} />
                        )}
                      </div>
                    </CarteEnvoi>
                  )
                })}
              </ul>
            )}
        </section>
      ))}
      {fenetreDate}
    </section>
  )
}
