import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { BandeauSessionAnnulee, FenetreAnnulerSession, MenuSession } from './AnnulationSession'
import { ArriveesModification } from './ArriveesModification'
import { fenetreUtile } from './regleArrivee'
import { OngletApercu } from './OngletApercu'
import { OngletApprenants } from './OngletApprenants'
import { OngletEmargement } from '../emargement/OngletEmargement'
import { OngletDocuments } from './OngletDocuments'
import { FenetrePlanEnvoi } from './FenetrePlanEnvoi'
import { FenetrePlanType } from './FenetrePlanType'
import { FenetreDecalerEnvois } from './FenetreDecalerEnvois'
import { lignesDecalage, messageDecalage } from './regleDecalage'
import { maintenantParis } from './regleEnvoi'
import { messagePlanCree } from './reglePlanType'
import { OngletQuestionnaires } from './OngletQuestionnaires'
import { OngletSuivi } from './OngletSuivi'
import { OngletFacturation } from './facturation/OngletFacturation'
import { OngletEntreprises } from './OngletEntreprises'
import { OngletFormateurs } from './OngletFormateurs'
import { OngletPlanning } from './OngletPlanning'
import { PanneauModifierSession } from './PanneauModifierSession'
import { estAnnulee, messageAnnulation } from './regleAnnulation'
import { ONGLETS_FICHE, pastillesEnTete } from './regleFiche'
import { dateFr, envoisSession, ficheSession } from './serviceApi'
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
  // SCRUM-198 : dates de la session changées et envois non partis concernés -> fenêtre « Décaler les envois »
  const [decalage, setDecalage] = useState(null)
  // SCRUM-294 : apprenants ajoutés par « Modifier la session » : fenêtres « Que doit recevoir … ? » (SCRUM-199)
  const [arrivees, setArrivees] = useState([])
  async function sessionModifiee({ arrivees: ajoutes = [], ...fiche }) {
    const ancien = { debut: session.date_debut, fin: session.date_fin }
    const nouveau = { debut: fiche.date_debut, fin: fiche.date_fin }
    const message = `La session « ${fiche.formation_intitule} » du ${dateFr(fiche.date_debut)} a été modifiée.`
    setSession(fiche); setModification(false); setConfirmation(message)
    setAjouts((x) => x + 1) // onglets relus : formateurs et apprenants ont pu changer
    setArrivees(ajoutes.filter(fenetreUtile))
    if (ancien.debut === nouveau.debut && ancien.fin === nouveau.fin) return
    try {
      const { envois } = await envoisSession(id)
      const lignes = lignesDecalage(envois, ancien, nouveau, maintenantParis())
      if (lignes.length > 0) setDecalage({ ancien, nouveau, lignes, message })
    } catch {
      // envois illisibles : la session est enregistrée, pas de fenêtre de décalage
    }
  }
  // SCRUM-32 : menu « ⋯ » -> avertissement ; après l'annulation, la fiche renvoyée (statut « Annulée ») remplace
  // l'ancienne et les onglets Documents et Questionnaires sont relus (envois annulés)
  const [annulation, setAnnulation] = useState(false)
  function sessionAnnulee(resultat) {
    setAnnulation(false)
    setSession(resultat.session)
    setConfirmation(messageAnnulation(session, resultat))
    setAjouts((x) => x + 1)
  }
  const decalageTermine = (n) => {
    setConfirmation(`${decalage.message}${messageDecalage(n)}`)
    setDecalage(null)
    if (n > 0) setAjouts((x) => x + 1) // onglets Documents et Questionnaires relus avec les nouvelles dates
  }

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
  const annulee = estAnnulee(session)
  return (
    <div className="wrap fs-page">
      {/* Maquette L3 : en-tête clair (« ‹ Sessions » et petit titre « • SESSION », intitulé, pastilles d'information,
          actions à droite) */}
      <header className="fs-bandeau">
        <div className="fs-bandeau-texte">
          <div className="fs-bandeau-haut">
            <Link className="fs-bandeau-retour" to="/sessions"><Icone nom="gauche" taille={13} epaisseur={2.4} />Sessions</Link>
            <span className="fs-petit-titre">Session</span>
          </div>
          <h1>{session.formation_intitule}{annulee && <span className="pill fs-badge-annulee">Annulée</span>}</h1>
          <ul className="fs-infos" aria-label="Informations de la session">
            {pastillesEnTete(session).map((p) => (
              <li key={p.cle} className={`fs-info fs-info-${p.cle}`}>
                {p.nombre === undefined
                  ? <span className="fs-info-ic" aria-hidden="true"><Icone nom={p.icone} taille={11} epaisseur={2.6} /></span>
                  : <><span className="fs-info-n">{p.nombre}</span>{' '}</>}
                {p.texte}
              </li>
            ))}
          </ul>
        </div>
        {/* SCRUM-32 : session annulée en lecture seule : ni « Modifier la session », ni menu « ⋯ » */}
        {!annulee && (
          <span className="fs-tete-actions">
            <button type="button" className="fs-modifier" onClick={() => { setConfirmation(null); setModification(true) }}>
              <Icone nom="pen" taille={15} epaisseur={2.2} />Modifier la session
            </button>
            <MenuSession session={session} onAnnuler={() => { setConfirmation(null); setAnnulation(true) }} />
          </span>
        )}
      </header>
      {confirmation && (
        <div className="sp-bandeau ms-confirmation" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{confirmation}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setConfirmation(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      <div className="fs-onglets" role="tablist" aria-label="Session">
        {ONGLETS_FICHE.map(({ cle, titre }) => (
          <button type="button" role="tab" key={cle} id={`fs-onglet-${cle}`} aria-selected={onglet === cle}
                  aria-controls="fs-panneau" className={`fs-onglet${onglet === cle ? ' actif' : ''}`} onClick={() => { setOnglet(cle); setAjoutAOuvrir(false) }}>
            {titre}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="fs-panneau" aria-labelledby={`fs-onglet-${onglet}`}>
        {/* SCRUM-32 : bandeau de la session annulée (dans la carte des onglets Documents et Questionnaires) */}
        {annulee && !['documents', 'questionnaires', 'quiz', 'suivi-envois'].includes(onglet) && <BandeauSessionAnnulee session={session} />}
        {/* SCRUM-179 et 180 : après un ajout ou un retrait, l'en-tête et les nombres des onglets sont relus */}
        {onglet === 'apercu' && <OngletApercu session={session} />}
        {onglet === 'apprenants' && (
          <OngletApprenants key={`apprenants-${ajouts}`} sessionId={id} titreSession={session.formation_intitule} onModifie={relire} lectureSeule={annulee} />
        )}
        {onglet === 'formateurs' && <OngletFormateurs key={`formateurs-${ajouts}`} session={session} onModifie={relire} lectureSeule={annulee} />}
        {onglet === 'entreprises' && <OngletEntreprises key={`entreprises-${ajouts}`} session={session} lectureSeule={annulee} />}
        {onglet === 'planning' && <OngletPlanning session={session} />}
        {onglet === 'emargement' && <OngletEmargement session={session} />}
        {onglet === 'documents' && (
          <OngletDocuments key={`documents-${ajouts}`} session={session} ajoutOuvert={ajoutAOuvrir} onChoisirPlan={choisirPlan} />
        )}
        {onglet === 'questionnaires' && <OngletQuestionnaires key={`questionnaires-${ajouts}`} session={session} onChoisirPlan={choisirPlan} />}
        {/* SCRUM-278 : résultats des quiz */}
        {onglet === 'quiz' && <OngletQuestionnaires key={`quiz-${ajouts}`} session={session} onChoisirPlan={choisirPlan} quiz />}
        {/* SCRUM-285 : suivi de tous les envois, en consultation seule */}
        {onglet === 'suivi-envois' && <OngletSuivi key={`suivi-${ajouts}`} session={session} />}
        {onglet === 'facturation' && <OngletFacturation session={session} />}
      </div>
      {/* SCRUM-36 : la fiche renvoyée par l'enregistrement remplace l'ancienne : en-tête, nombre de jours de l'onglet
          Planning et planning à jour sans recharger la page */}
      {choixPlan && <FenetrePlanEnvoi session={session} onPartirDeZero={partirDeZero} onFermer={() => setChoixPlan(false)}
                                      onPartirDuPlanType={() => { setChoixPlan(false); setPlanType(true) }} />}
      {planType && <FenetrePlanType session={session} onFermer={() => setPlanType(false)} onCree={planCree}
                                    onRetour={() => { setPlanType(false); setChoixPlan(true) }} />}
      {modification && (
        <PanneauModifierSession session={session} onFermer={() => setModification(false)}
          onEnregistre={(fiche) => void sessionModifiee(fiche)} />
      )}
      {arrivees.length > 0 && (
        <ArriveesModification session={session} arrivees={arrivees}
          onTermine={(messages) => { setArrivees([]); if (messages.length) setConfirmation(messages.join(' ')) }} />
      )}
      {annulation && <FenetreAnnulerSession session={session} onRetour={() => setAnnulation(false)} onAnnulee={sessionAnnulee} />}
      {decalage && <FenetreDecalerEnvois session={session} ancien={decalage.ancien} nouveau={decalage.nouveau}
                                         lignesDepart={decalage.lignes} onTermine={decalageTermine} />}
    </div>
  )
}

// SCRUM-168 (maquettes SCRUM-168_01 à 04) : fiche d'une session, ouverte depuis la liste des sessions (SCRUM-167).
// Bandeau et 10 onglets (maquette H1) ; Quiz (SCRUM-278) et Suivi des envois (SCRUM-285) ajoutés ensuite. Changer d'onglet ne
// recharge pas la page. Remplace la page de la SCRUM-220 (SessionDetail, gardée pour le futur onglet Documents).
// `key` : une autre session repart de zéro (chargement, onglet « Aperçu »).
export function FicheSession() {
  const { id } = useParams()
  return <Fiche key={id} id={id} />
}
