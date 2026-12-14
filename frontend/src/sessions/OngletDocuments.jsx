import { useCallback, useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { ConfirmDialog } from '../components/Modal'
import { FenetreDestinataires } from './FenetreDestinataires'
import { FenetreDocumentEnvoi } from './FenetreDocumentEnvoi'
import { BandeauSessionAnnulee } from './AnnulationSession'
import { EncartSansEnvoi } from './FenetrePlanEnvoi'
import { estAnnulee } from './regleAnnulation'
import { PanneauEnvoi } from './PanneauEnvoi'
import { SignaturesSession } from './SignaturesSession'
import { TableauEnvois } from './TableauEnvois'
import {
  idLigneEnvoi, libelleElements, messageAdresseCentre, messageEnvoye, MESSAGE_SUPPRIME, messageModifie, messageProgramme, nombreEnvois,
  questionEnvoyer,
} from './regleEnvoi'
import { rappelsParApprenant } from './regleArrivee'
import { REPERES_QUALIOPI, reperesPresents } from './regleFiche'
import { bandeauDocuments } from './reglePlanType'
import { dateFr, envoisSession, envoyerEnvoi, etatAdresseCentre, supprimerEnvoi } from './serviceApi'

// SCRUM-178 : onglet Documents de la fiche session. Message « aucun document » et « Voir les repères Qualiopi », qui
// affiche à droite la colonne des 11 repères (choix de la BA : colonne dans l'onglet, pas de maquette). Colonne masquée
// par défaut. SCRUM-170 : « + Ajouter un document » ouvre le panneau « Ajouter un envoi » ; après « Programmer », message
// de confirmation. SCRUM-177 : dès qu'un envoi existe (GET /sessions/<id>/envois/, seulement ceux du centre), la frise
// « Envois programmés » remplace le message ; l'envoi programmé y est ajouté aussitôt, sans recharger la page.
// SCRUM-173 : stylo -> panneau « Modifier l'envoi » ; corbeille -> « Supprimer cet envoi ? ». Frise mise à jour aussitôt.
// SCRUM-169 : session sans aucun envoi -> encart « Choisir le plan d'envoi » (onChoisirPlan) ; ajoutOuvert : panneau
// « Ajouter un envoi » ouvert dès l'affichage (« Partir de zéro »).
// SCRUM-32 : session annulée : bandeau « Session annulée le … », ni ajout, ni encart, ni rappel, frise en lecture seule.
// Bandeaux discrets (XE6) : envois qui attendent leur document (SCRUM-202, « Voir l'envoi » fait défiler jusqu'à sa ligne)
// et documents à envoyer soi-même à une personne ajoutée en cours de route (SCRUM-199) ; chaque lien ouvre l'envoi
function BandeauxDiscrets({ bandeau, rappels, onOuvrir }) {
  if (!bandeau && rappels.length === 0) return null
  const voir = () => document.getElementById(idLigneEnvoi(bandeau.premier))?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  return (
    <div className="od-bandeaux">
      {bandeau && (
        <output className="od-ligne-bandeau">
          <span className="od-point" aria-hidden="true" /><b>{bandeau.titre}</b><span>{bandeau.texte}</span>
          <button type="button" className="od-lien" onClick={voir}>Voir l’envoi</button>
        </output>
      )}
      {rappels.map((g) => (
        <p key={g.cle} className="od-ligne-bandeau">
          <span className="od-point" aria-hidden="true" /><b>À envoyer vous-même</b>
          <span>
            · {g.nom} n’a pas reçu{' '}
            {g.lignes.map((l, i) => (
              <span key={l.destinataire}>
                {i > 0 && ', '}
                <button type="button" className="od-lien od-lien-texte" onClick={() => onOuvrir(l.envoi)}>{libelleElements(l.envoi.elements)}</button>
              </span>
            ))}
          </span>
        </p>
      ))}
    </div>
  )
}

export function OngletDocuments({ session, onChoisirPlan, ajoutOuvert = false }) {
  const lectureSeule = estAnnulee(session)
  const [reperes, setReperes] = useState(false)
  const [panneau, setPanneau] = useState(ajoutOuvert && !lectureSeule)
  const [confirmation, setConfirmation] = useState(null)
  const [envois, setEnvois] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [enModification, setEnModification] = useState(null)
  const [aSupprimer, setASupprimer] = useState(null)
  const [aEnvoyer, setAEnvoyer] = useState(null) // SCRUM-176 : « Envoyer maintenant à N destinataires ? »
  const [lecture, setLecture] = useState(null) // SCRUM-207 : { envoi, numero } du document ouvert
  const fermerLecture = useCallback(() => setLecture(null), [])
  const [destinataires, setDestinataires] = useState(null) // SCRUM-174 : { envoi, categorie } de la fenêtre ouverte
  // SCRUM-206 (critère 6) : message tant que l'adresse e-mail du centre n'est pas renseignée (relu à chaque ouverture de
  // l'onglet : il disparaît une fois l'adresse enregistrée dans Paramètres). Lecture impossible : pas de message.
  const [adresseCentre, setAdresseCentre] = useState(null)

  useEffect(() => { envoisSession(session.id).then((r) => setEnvois(r.envois)).catch(setErreurChargement) }, [session.id])
  useEffect(() => {
    let actif = true
    etatAdresseCentre().then((etat) => { if (actif) setAdresseCentre(messageAdresseCentre(etat)) }).catch(() => {})
    return () => { actif = false }
  }, [])

  async function supprimer() {
    const envoi = aSupprimer
    setASupprimer(null)
    try {
      await supprimerEnvoi(session.id, envoi.id)
      setEnvois((liste) => liste.filter((e) => e.id !== envoi.id))
      setConfirmation(MESSAGE_SUPPRIME)
    } catch (e) {
      setConfirmation(e.message)
    }
  }

  // SCRUM-176 : l'e-mail de la SCRUM-175 part tout de suite ; la frise affiche « Envoyé le … » (ou « Non envoyé : … »)
  async function envoyer() {
    const envoi = aEnvoyer
    setAEnvoyer(null)
    try {
      const parti = await envoyerEnvoi(session.id, envoi.id)
      setEnvois((liste) => liste.map((e) => (e.id === parti.id ? parti : e)))
      setConfirmation(messageEnvoye(parti))
    } catch (e) {
      setConfirmation(e.message)
    }
  }

  // Maquette XE6 : tous les envois, aussi ceux qui attendent leur questionnaire (« Questionnaire à choisir »)
  const affiches = envois
  const bandeau = affiches && !lectureSeule ? bandeauDocuments(affiches) : null
  const rappels = envois && !lectureSeule ? rappelsParApprenant(envois) : []
  const presents = reperesPresents(envois || [])
  let contenu
  if (envois === null) {
    contenu = erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des envois…</p>
  } else if (envois.length === 0) {
    contenu = lectureSeule ? <p className="te-aucun">Aucun envoi pour cette session.</p> : (
      <EncartSansEnvoi onChoisirPlan={onChoisirPlan} variante="od-sans-envoi"
                       texte="Aucun document envoyé ni programmé pour cette session." />
    )
  } else {
    contenu = (
      <TableauEnvois envois={affiches} session={session} lectureSeule={lectureSeule}
                   onRemplacer={(maj) => setEnvois((liste) => liste.map((e) => (e.id === maj.id ? maj : e)))}
                   onMessage={setConfirmation}
                   onModifier={(e) => { setConfirmation(null); setEnModification(e) }}
                   onSupprimer={(e) => { setConfirmation(null); setASupprimer(e) }}
                   onOuvrir={(e, numero) => setLecture({ envoi: e, numero })}
                   onEnvoyer={(e) => { setConfirmation(null); setAEnvoyer(e) }}
                   onDestinataires={(e, categorie) => setDestinataires({ envoi: e, categorie })} />
    )
  }
  return (
    <div className={`od-grille${reperes ? ' avec-reperes' : ''}`}>
      {/* Maquettes XE6 et XE7 : onglet à plat, « Voir les repères Qualiopi » puis « + Ajouter un document » à droite ; sans
          petit titre ni « Envois programmés · N envois » visibles (demande de la BA : le tableau remonte) */}
      <section className="od-onglet" aria-label="Documents de la session">
        <div className="od-tete">
          <div>
            {/* Demande de la BA : titre retiré de l'écran (trop de place) ; gardé pour les lecteurs d'écran */}
            <h2 className="ap-cache" id="od-titre">
              {lectureSeule ? 'Envois' : 'Envois programmés'}{affiches?.length > 0 && ` · ${nombreEnvois(affiches.length)}`}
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
            personne ajoutée en cours de route (SCRUM-199) ; chaque lien ouvre l'envoi comme avant */}
        <BandeauxDiscrets bandeau={bandeau} rappels={rappels} onOuvrir={(envoi) => setDestinataires({ envoi, categorie: null })} />
        {lectureSeule && <BandeauSessionAnnulee session={session} />}
        {adresseCentre && !lectureSeule && <p className="od-adresse">{adresseCentre}</p>}
        {confirmation && (
          <div className="sp-bandeau od-bandeau" role="status">
            <Icone nom="check" taille={18} epaisseur={2.4} /><span>{confirmation}</span>
            <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setConfirmation(null)}><Icone nom="x" taille={18} /></button>
          </div>
        )}
        {contenu}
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
      {enModification && (
        <PanneauEnvoi session={session} envoi={enModification} onFermer={() => setEnModification(null)}
                      onProgramme={(modifie) => {
                        setEnModification(null)
                        setConfirmation(messageModifie(modifie))
                        setEnvois((liste) => liste.map((e) => (e.id === modifie.id ? modifie : e)))
                      }} />
      )}
      {destinataires && (
        <FenetreDestinataires sessionId={session.id} envoi={destinataires.envoi} categorie={destinataires.categorie}
                              onFermer={() => setDestinataires(null)} lectureSeule={lectureSeule}
                              onModifie={(modifie) => setEnvois((liste) => liste.map((e) => (e.id === modifie.id ? modifie : e)))} />
      )}
      {lecture && <FenetreDocumentEnvoi sessionId={session.id} envoi={lecture.envoi} numero={lecture.numero} onFermer={fermerLecture} />}
      {aEnvoyer && (
        <ConfirmDialog titre={questionEnvoyer(aEnvoyer)} action="Envoyer" icone="check"
          fondIcone="var(--brand-soft)" couleurIcone="var(--brand)"
          texte={`${libelleElements(aEnvoyer.elements)} · prévu le ${dateFr(aEnvoyer.date)} à ${aEnvoyer.heure}`}
          onAnnuler={() => setAEnvoyer(null)} onOk={envoyer} />
      )}
      {aSupprimer && (
        <ConfirmDialog titre="Supprimer cet envoi ?" action="Supprimer" danger icone="trash"
          fondIcone="var(--danger-soft)" couleurIcone="var(--danger)"
          texte={`${libelleElements(aSupprimer.elements)} · ${dateFr(aSupprimer.date)} à ${aSupprimer.heure}`}
          onAnnuler={() => setASupprimer(null)} onOk={supprimer} />
      )}
    </div>
  )
}
