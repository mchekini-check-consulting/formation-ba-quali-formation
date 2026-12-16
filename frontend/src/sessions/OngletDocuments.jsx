import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { FenetreDestinataires } from './FenetreDestinataires'
import { BandeauSessionAnnulee } from './AnnulationSession'
import { EncartSansEnvoi } from './FenetrePlanEnvoi'
import { estAnnulee } from './regleAnnulation'
import { PanneauEnvoi } from './PanneauEnvoi'
import { SignaturesSession } from './SignaturesSession'
import { EnvoisQuestionnaires } from './EnvoisQuestionnaires'
import { BandeauxDiscrets } from './BandeauxDiscrets'
import { messageAdresseCentre, messageProgramme, nombreEnvois } from './regleEnvoi'
import { rappelsParApprenant } from './regleArrivee'
import { REPERES_QUALIOPI, reperesPresents } from './regleFiche'
import { envoisDeDocuments } from './regleQuestionnaires'
import { bandeauDocuments } from './reglePlanType'
import { envoisSession, etatAdresseCentre } from './serviceApi'

// SCRUM-178 : onglet Documents de la fiche session. Message « aucun document » et « Voir les repères Qualiopi », qui
// affiche à droite la colonne des 11 repères (choix de la BA : colonne dans l'onglet, pas de maquette). Colonne masquée
// par défaut. SCRUM-170 : « + Ajouter un document » ouvre le panneau « Ajouter un envoi » ; après « Programmer », message
// de confirmation. SCRUM-177 : dès qu'un envoi existe (GET /sessions/<id>/envois/, seulement ceux du centre), la frise
// « Envois programmés » remplace le message ; l'envoi programmé y est ajouté aussitôt, sans recharger la page.
// SCRUM-173 : stylo -> panneau « Modifier l'envoi » ; corbeille -> « Supprimer cet envoi ? ». Frise mise à jour aussitôt.
// SCRUM-169 : session sans aucun envoi -> encart « Choisir le plan d'envoi » (onChoisirPlan) ; ajoutOuvert : panneau
// « Ajouter un envoi » ouvert dès l'affichage (« Partir de zéro »).
// SCRUM-32 : session annulée : bandeau « Session annulée le … », ni ajout, ni encart, ni rappel, frise en lecture seule.
// SCRUM-284 : l'onglet n'envoie et n'affiche que des documents (documents types, documents de la formation, fichiers
// importés) : envoi mixte existant réduit à ses documents (la corbeille ne retire que ses documents), tableau, compteurs et
// bandeaux limités aux documents ; tableau commun aux trois onglets (EnvoisQuestionnaires, type « documents »).

// Contenu sous l'en-tête : chargement ou erreur, encart sans envoi (SCRUM-169), « Aucun document … », sinon le tableau
function Contenu({ envois, affiches, erreurChargement, lectureSeule, onChoisirPlan, ...tableau }) {
  if (envois === null) return erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des envois…</p>
  // Aucun envoi de documents (même s'il existe des questionnaires ou des quiz) : encart « Choisir le plan d'envoi »
  if (affiches.length === 0) {
    if (!lectureSeule) {
      return <EncartSansEnvoi onChoisirPlan={onChoisirPlan} variante="od-sans-envoi" texte="Aucun document envoyé ni programmé pour cette session." />
    }
    return <p className="te-aucun">{envois.length === 0 ? 'Aucun envoi pour cette session.' : 'Aucun document envoyé ni programmé pour cette session.'}</p>
  }
  return <EnvoisQuestionnaires envois={envois} lectureSeule={lectureSeule} type="documents" {...tableau} />
}

export function OngletDocuments({ session, onChoisirPlan, ajoutOuvert = false }) {
  const lectureSeule = estAnnulee(session)
  const [reperes, setReperes] = useState(false)
  const [panneau, setPanneau] = useState(ajoutOuvert && !lectureSeule)
  const [confirmation, setConfirmation] = useState(null)
  const [envois, setEnvois] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [destinataires, setDestinataires] = useState(null) // SCRUM-199 : envoi ouvert depuis le bandeau « À envoyer vous-même »
  // SCRUM-206 (critère 6) : message tant que l'adresse e-mail du centre n'est pas renseignée (relu à chaque ouverture de
  // l'onglet : il disparaît une fois l'adresse enregistrée dans Paramètres). Lecture impossible : pas de message.
  const [adresseCentre, setAdresseCentre] = useState(null)

  useEffect(() => { envoisSession(session.id).then((r) => setEnvois(r.envois)).catch(setErreurChargement) }, [session.id])
  useEffect(() => {
    let actif = true
    etatAdresseCentre().then((etat) => { if (actif) setAdresseCentre(messageAdresseCentre(etat)) }).catch(() => {})
    return () => { actif = false }
  }, [])

  // Maquette XE6 : envois de documents, aussi ceux qui attendent leur document (« Document à ajouter »)
  const affiches = envoisDeDocuments(envois)
  const bandeau = lectureSeule ? null : bandeauDocuments(affiches)
  const rappels = lectureSeule ? [] : rappelsParApprenant(affiches)
  const presents = reperesPresents(envois || [])
  const remplacer = (modifie) => setEnvois((liste) => liste.map((e) => (e.id === modifie.id ? modifie : e)))
  return (
    <div className={`od-grille${reperes ? ' avec-reperes' : ''}`}>
      {/* Maquettes XE6 et XE7 : onglet à plat, « Voir les repères Qualiopi » puis « + Ajouter un document » à droite ; sans
          petit titre ni « Envois programmés · N envois » visibles (demande de la BA : le tableau remonte) */}
      <section className="od-onglet" aria-label="Documents de la session">
        <div className="od-tete">
          <div>
            {/* Demande de la BA : titre retiré de l'écran (trop de place) ; gardé pour les lecteurs d'écran */}
            <h2 className="ap-cache" id="od-titre">
              {lectureSeule ? 'Envois' : 'Envois programmés'}{affiches.length > 0 && ` · ${nombreEnvois(affiches.length)}`}
            </h2>
          </div>
          <div className="od-actions">
            <button type="button" className="btn od-bouton" aria-expanded={reperes} aria-controls="od-reperes"
                    onClick={() => setReperes(!reperes)}>
              <Icone nom="qualiopi" taille={16} />{reperes ? 'Masquer les repères Qualiopi' : 'Voir les repères Qualiopi'}
            </button>
            {!lectureSeule && (
              <button type="button" className="btn od-bouton od-principal" onClick={() => { setConfirmation(null); setPanneau(true) }}>
                + Ajouter un document
              </button>
            )}
          </div>
        </div>
        {/* Bandeaux discrets (XE6) : envois qui attendent leur document (SCRUM-202) et documents à envoyer soi-même à une
            personne ajoutée en cours de route (SCRUM-199) ; chaque lien ouvre l'envoi comme avant (envoi complet) */}
        <BandeauxDiscrets bandeau={bandeau} rappels={rappels}
                          onOuvrir={(envoi) => setDestinataires(envois.find((e) => e.id === envoi.id))} />
        {lectureSeule && <BandeauSessionAnnulee session={session} />}
        {adresseCentre && !lectureSeule && <p className="od-adresse">{adresseCentre}</p>}
        {confirmation && (
          <div className="sp-bandeau od-bandeau" role="status">
            <Icone nom="check" taille={18} epaisseur={2.4} /><span>{confirmation}</span>
            <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setConfirmation(null)}><Icone nom="x" taille={18} /></button>
          </div>
        )}
        <Contenu envois={envois} affiches={affiches} erreurChargement={erreurChargement} lectureSeule={lectureSeule}
                 onChoisirPlan={onChoisirPlan} session={session} onChange={setEnvois} onMessage={setConfirmation} />
        <SignaturesSession sessionId={session.id} />
      </section>
      {/* Colonne des repères à droite du tableau (comme avant) ; demande de la BA (14/12/2026) : repère présent dans les envois coché */}
      {reperes && (
        <aside className="card od-reperes" id="od-reperes" aria-labelledby="od-reperes-titre">
          <h2 id="od-reperes-titre">Repères Qualiopi</h2>
          <ul>
            {REPERES_QUALIOPI.map(({ nom, reference }) => (
              <li key={nom} className={presents.has(nom) ? 'od-present' : undefined}>
                <span className="od-coche" aria-hidden="true">{presents.has(nom) && <Icone nom="check" taille={12} epaisseur={3} />}</span>
                <span className="od-textes"><span className="od-nom">{nom}</span> <span className="od-ref">{reference}</span></span>
                {presents.has(nom) && <span className="ap-cache"> (présent dans les envois)</span>}
              </li>
            ))}
          </ul>
        </aside>
      )}
      {panneau && (
        <PanneauEnvoi session={session} onFermer={() => setPanneau(false)}
                      onProgramme={(envoi) => {
                        setPanneau(false)
                        setConfirmation(messageProgramme(envoi))
                        setEnvois((liste) => [...(liste || []), envoi])
                      }} />
      )}
      {destinataires && (
        <FenetreDestinataires sessionId={session.id} envoi={destinataires} categorie={null}
                              onFermer={() => setDestinataires(null)} lectureSeule={lectureSeule} onModifie={remplacer} />
      )}
    </div>
  )
}
