import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { OngletApprenants } from './OngletApprenants'
import { OngletEmargement } from '../emargement/OngletEmargement'
import { OngletDocuments } from './OngletDocuments'
import { FenetrePlanEnvoi } from './FenetrePlanEnvoi'
import { FenetrePlanType } from './FenetrePlanType'
import { messagePlanCree } from './reglePlanType'
import { OngletQuestionnaires } from './OngletQuestionnaires'
import { OngletEntreprises } from './OngletEntreprises'
import { OngletFormateurs } from './OngletFormateurs'
import { OngletPlanning } from './OngletPlanning'
import { PanneauModifierSession } from './PanneauModifierSession'
import { datesEtLieu, ONGLETS_FICHE, resumeParticipants } from './regleFiche'
import { dateFr, ficheSession } from './serviceApi'
import './sessions.css'

function Retour() {
  return <Link className="fs-retour" to="/sessions">‹ Sessions</Link>
}

function Fiche({ id }) {
  const [session, setSession] = useState(null)
  const [erreur, setErreur] = useState(null)
  // SCRUM-203 : une notification de la cloche ouvre directement l'onglet Documents (state.onglet)
  const location = useLocation()
  const [onglet, setOnglet] = useState(location.state?.onglet || 'apercu')
  // Déjà sur cette fiche : la nouvelle demande (nouvelle entrée d'historique) change l'onglet affiché
  const [entree, setEntree] = useState(location.key)
  // SCRUM-169 : juste après la création (state.choixPlan), fenêtre « Comment voulez-vous préparer les envois… » et
  // message de confirmation de la création ; « Partir de zéro » ouvre l'onglet Documents avec le panneau « Ajouter un
  // envoi » (ajouts : nouvel onglet Documents à chaque demande)
  const [choixPlan, setChoixPlan] = useState(Boolean(location.state?.choixPlan))
  const [ajouts, setAjouts] = useState(0)
  const [ajoutAOuvrir, setAjoutAOuvrir] = useState(false) // faux dès qu'on change d'onglet : pas de réouverture au retour
  if (entree !== location.key) {
    setEntree(location.key)
    if (location.state?.onglet) setOnglet(location.state.onglet)
  }
  // SCRUM-36 : panneau « Modifier la session » et message de confirmation après l'enregistrement
  const [modification, setModification] = useState(false)
  const [confirmation, setConfirmation] = useState(location.state?.message || null)
  // SCRUM-202 : fenêtre du plan type ; « ‹ Retour » revient au choix ; après la création, onglet Documents et message
  const [planType, setPlanType] = useState(false)
  const planCree = (envois) => {
    setPlanType(false); setOnglet('documents'); setAjouts((n) => n + 1); setAjoutAOuvrir(false)
    setConfirmation(messagePlanCree(envois.length))
  }
  const partirDeZero = () => { setChoixPlan(false); setOnglet('documents'); setAjouts((n) => n + 1); setAjoutAOuvrir(true) }
  const choisirPlan = () => setChoixPlan(true)

  useEffect(() => { ficheSession(id).then(setSession).catch(setErreur) }, [id])
  const relire = () => ficheSession(id).then(setSession).catch(() => {})

  if (erreur?.code === 'SESSION_INTROUVABLE') {
    return (
      <div className="wrap fs-page">
        <Retour />
        <div className="card fs-vide fs-introuvable"><p>Session introuvable</p></div>
      </div>
    )
  }
  if (!session) {
    return (
      <div className="wrap fs-page">
        <Retour />
        {erreur ? <ErreurChargement erreur={erreur} /> : <p className="chargement">Chargement de la session…</p>}
      </div>
    )
  }
  return (
    <div className="wrap fs-page">
      <Retour />
      <header className="fs-tete">
        <div className="ms-titre">
          <h1>{session.formation_intitule}</h1>
          <button type="button" className="btn btn-line ms-modifier" onClick={() => { setConfirmation(null); setModification(true) }}>
            Modifier la session
          </button>
        </div>
        <p className="fs-ligne">{datesEtLieu(session)}</p>
        <p className="fs-ligne fs-infos">
          {resumeParticipants(session).map((texte, i) => <span key={i}>{texte}</span>)}
        </p>
      </header>
      {confirmation && (
        <div className="sp-bandeau ms-confirmation" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{confirmation}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setConfirmation(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      <div className="fs-onglets" role="tablist" aria-label="Session">
        {ONGLETS_FICHE.map(({ cle, titre, nombre }) => (
          <button type="button" role="tab" key={cle} id={`fs-onglet-${cle}`} aria-selected={onglet === cle}
                  aria-controls="fs-panneau" className={`fs-onglet${onglet === cle ? ' actif' : ''}`} onClick={() => { setOnglet(cle); setAjoutAOuvrir(false) }}>
            {titre}{nombre && <span className="fs-nombre">{nombre(session)}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="fs-panneau" aria-labelledby={`fs-onglet-${onglet}`}>
        {/* SCRUM-179 et 180 : après un ajout ou un retrait, l'en-tête et les nombres des onglets sont relus */}
        {onglet === 'apprenants' && (
          <OngletApprenants sessionId={id} titreSession={session.formation_intitule} onModifie={relire} />
        )}
        {onglet === 'formateurs' && <OngletFormateurs session={session} onModifie={relire} />}
        {onglet === 'entreprises' && <OngletEntreprises session={session} />}
        {onglet === 'planning' && <OngletPlanning session={session} />}
        {onglet === 'emargement' && <OngletEmargement session={session} />}
        {onglet === 'documents' && (
          <OngletDocuments key={`documents-${ajouts}`} session={session} ajoutOuvert={ajoutAOuvrir} onChoisirPlan={choisirPlan} />
        )}
        {onglet === 'questionnaires' && <OngletQuestionnaires session={session} onChoisirPlan={choisirPlan} />}
        {!['apprenants', 'formateurs', 'entreprises', 'planning', 'emargement', 'documents', 'questionnaires'].includes(onglet) && <div className="card fs-vide"><p>Bientôt disponible</p></div>}
      </div>
      {/* SCRUM-36 : la fiche renvoyée par l'enregistrement remplace l'ancienne : en-tête, nombre de jours de l'onglet
          Planning et planning à jour sans recharger la page */}
      {choixPlan && <FenetrePlanEnvoi session={session} onPartirDeZero={partirDeZero} onFermer={() => setChoixPlan(false)}
                                      onPartirDuPlanType={() => { setChoixPlan(false); setPlanType(true) }} />}
      {planType && <FenetrePlanType session={session} onFermer={() => setPlanType(false)} onCree={planCree}
                                    onRetour={() => { setPlanType(false); setChoixPlan(true) }} />}
      {modification && (
        <PanneauModifierSession session={session} onFermer={() => setModification(false)}
          onEnregistre={(fiche) => { setSession(fiche); setModification(false); setConfirmation(`La session « ${fiche.formation_intitule} » du ${dateFr(fiche.date_debut)} a été modifiée.`) }} />
      )}
    </div>
  )
}

// SCRUM-168 (maquettes SCRUM-168_01 à 04) : fiche d'une session, ouverte depuis la liste des sessions (SCRUM-167).
// En-tête et 9 onglets ; chaque onglet affiche « Bientôt disponible » (contenu : US suivantes). Changer d'onglet ne
// recharge pas la page. Remplace la page de la SCRUM-220 (SessionDetail, gardée pour le futur onglet Documents).
// `key` : une autre session repart de zéro (chargement, onglet « Aperçu »).
export function FicheSession() {
  const { id } = useParams()
  return <Fiche key={id} id={id} />
}
