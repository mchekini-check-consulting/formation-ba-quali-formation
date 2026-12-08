import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { EnvoisQuestionnaires } from './EnvoisQuestionnaires'
import { BandeauSessionAnnulee } from './AnnulationSession'
import { EncartSansEnvoi } from './FenetrePlanEnvoi'
import { estAnnulee } from './regleAnnulation'
import { PanneauEnvoi } from './PanneauEnvoi'
import { messageAdresseCentre, messageProgramme } from './regleEnvoi'
import { envoisAvecQuestionnaires } from './regleQuestionnaires'
import { envoisSession, etatAdresseCentre } from './serviceApi'

// SCRUM-172 « Consulter les réponses aux questionnaires d'une session » (pas de maquette : style des onglets de la
// fiche). Demande de la BA : l'onglet ne contient plus que la frise « Envois programmés » des envois de questionnaires
// (EnvoisQuestionnaires : même principe que l'onglet Documents, limité aux questionnaires) ; sur un envoi parti, chaque
// questionnaire a son compteur de réponses et sa pastille, qui ouvrent la fenêtre « Destinataires » (« Répondu le … »
// y ouvre la réponse en lecture seule, SCRUM-174). Les compteurs sont relus à chaque ouverture de l'onglet.
// « + Ajouter un questionnaire » (en haut, comme « + Ajouter un document ») ouvre le panneau « Ajouter un envoi » de la
// SCRUM-170 orienté questionnaires ; après « Programmer », message de confirmation et l'envoi entre dans la frise.
// Adresse e-mail du centre non renseignée : même message que l'onglet Documents (SCRUM-206).
// SCRUM-169 : session sans aucun envoi (ni document ni questionnaire) -> encart « Choisir le plan d'envoi ».
// SCRUM-32 : session annulée : bandeau, ni ajout ni encart, frise en lecture seule.
export function OngletQuestionnaires({ session, onChoisirPlan }) {
  const lectureSeule = estAnnulee(session)
  const [envois, setEnvois] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [panneau, setPanneau] = useState(false)
  const [confirmation, setConfirmation] = useState(null)
  const [adresseCentre, setAdresseCentre] = useState(null)

  useEffect(() => { envoisSession(session.id).then((r) => setEnvois(r.envois)).catch(setErreurChargement) }, [session.id])
  useEffect(() => {
    let actif = true
    etatAdresseCentre().then((etat) => { if (actif) setAdresseCentre(messageAdresseCentre(etat)) }).catch(() => {})
    return () => { actif = false }
  }, [])

  let contenu
  if (envois === null) {
    contenu = erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des envois…</p>
  } else if (envois.length === 0) {
    contenu = lectureSeule ? <p className="oq-vide">Aucun envoi pour cette session.</p> : <EncartSansEnvoi onChoisirPlan={onChoisirPlan} />
  } else if (envoisAvecQuestionnaires(envois).length === 0) {
    contenu = <p className="oq-vide">Aucun questionnaire envoyé ni programmé pour cette session.</p>
  } else {
    contenu = <EnvoisQuestionnaires session={session} envois={envois} onChange={setEnvois} onMessage={setConfirmation} lectureSeule={lectureSeule} />
  }
  return (
    <section className="card oa-carte" aria-labelledby="oq-titre">
      <div className="oa-tete">
        <h2 id="oq-titre">Questionnaires</h2>
        {!lectureSeule && (
          <button type="button" className="btn od-bouton" onClick={() => { setConfirmation(null); setPanneau(true) }}>
            + Ajouter un questionnaire
          </button>
        )}
      </div>
      {lectureSeule && <BandeauSessionAnnulee session={session} />}
      {adresseCentre && !lectureSeule && <p className="od-adresse">{adresseCentre}</p>}
      {confirmation && (
        <div className="sp-bandeau od-bandeau" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{confirmation}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setConfirmation(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      {contenu}
      {panneau && (
        <PanneauEnvoi session={session} questionnaires onFermer={() => setPanneau(false)}
                      onProgramme={(envoi) => {
                        setPanneau(false)
                        setConfirmation(messageProgramme(envoi))
                        setEnvois((liste) => [...(liste || []), envoi])
                      }} />
      )}
    </section>
  )
}
