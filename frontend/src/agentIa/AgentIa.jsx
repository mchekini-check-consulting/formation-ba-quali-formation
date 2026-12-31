import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { PageEnChargement } from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { useToast } from '../components/toastContext'
import { compteConnecte } from '../compte/serviceCompte'
import '../formations/formationIa.css'
import './agentIa.css'
import { FenetreAccepter, FenetreEcarter } from './Decisions'
import {
  analyserReponses, annoncerCompteur, COULEURS_CONSTAT, detailQuestionnaire, ETAPES_ANALYSE, evolution, ICONES_TYPE,
  lireAgentIa, MESSAGE_DECISION_ECHEC, MESSAGE_DEJA_DECIDEE, nombreReponses, quand, resumeAnalyse, texteEnCours,
  texteEnCoursPlan, virgule,
} from './serviceAgentIa'

// SCRUM-313 « Page Agent IA : analyser les questionnaires et les réclamations » (indicateurs 30 à 32) : questionnaires
// prêts à analyser, analyse par l'IA (note de satisfaction, constats) et actions proposées (décisions : SCRUM-314).
// Réservée au gestionnaire (RG9).

const aujourdhuiIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })

// Statut à droite de l'en-tête : « ● N nouveaux questionnaires » ou « ● Analysé aujourd'hui / le jj/mm »
function Statut({ donnees, aujourdhui }) {
  const n = donnees.prets.length
  if (n) return <span className="aia-statut nouveau"><i aria-hidden="true" />{n} nouveau{n > 1 ? 'x' : ''} questionnaire{n > 1 ? 's' : ''}</span>
  if (!donnees.derniere_analyse) return null
  const jour = quand(donnees.derniere_analyse.date, aujourdhui)
  return <span className="aia-statut analyse"><i aria-hidden="true" />Analysé {jour}</span>
}

function LigneQuestionnaire({ q }) {
  return (
    <li className="aia-ligne">
      <span className="aia-ligne-ic" aria-hidden="true"><Icone nom={ICONES_TYPE[q.type] || 'questionnaire'} taille={16} /></span>
      <span className="aia-ligne-t"><b>{q.formation}</b><small>{detailQuestionnaire(q)}</small></span>
      <span className="aia-ligne-n">{nombreReponses(q)}</span>
    </li>
  )
}

function LigneEnCours({ q }) {
  return (
    <li className="aia-ligne en-cours">
      <span className="aia-ligne-ic" aria-hidden="true"><Icone nom={ICONES_TYPE[q.type] || 'questionnaire'} taille={16} /></span>
      <span className="aia-ligne-t"><b>{q.formation}</b><small>{q.type} · {texteEnCours(q)}</small></span>
      <span className="aia-ligne-n">Pas encore</span>
    </li>
  )
}

// RG4 : jauge ronde de la note (sur 5), niveau et évolution sur 3 mois
function Jauge({ analyse }) {
  if (analyse.note === null || analyse.note === undefined) return <p className="aia-sans-note">Pas encore de note de satisfaction</p>
  const pourcentage = Math.max(0, Math.min(100, (Number(analyse.note) / 5) * 100))
  const evo = evolution(analyse.evolution)
  return (
    <div className="aia-note">
      <div className="aia-jauge" style={{ '--aia-pct': `${pourcentage}%` }} role="img" aria-label={`Note de satisfaction : ${virgule(analyse.note)} sur 5`}>
        <span><b>{virgule(analyse.note)}</b><small>sur 5</small></span>
      </div>
      <div className="aia-note-t">
        <b>{analyse.niveau}</b>
        {evo && <span className={`aia-evo ${evo.hausse ? 'hausse' : 'baisse'}`}>{evo.texte}</span>}
        <small>Satisfaction à chaud · 3 derniers mois</small>
      </div>
    </div>
  )
}

function Constats({ constats }) {
  return (
    <ul className="aia-constats">
      {constats.map((c) => {
        const [couleur, libelle] = COULEURS_CONSTAT[c.couleur] || ['gris', '']
        return (
          <li key={`${c.couleur}-${c.texte}`} className="aia-constat">
            <i className={`aia-point ${couleur}`} aria-hidden="true" /><span className="sr-only">{libelle} : </span>
            <span className="aia-ligne-t"><b>{c.texte}</b><small>{c.source}</small></span>
          </li>
        )
      })}
    </ul>
  )
}

// Carte gauche « Ce que disent vos stagiaires et clients » (RG3, RG4)
function CarteAvis({ donnees, aujourdhui, enCours, onAnalyser }) {
  const { prets, en_cours: attente, derniere_analyse: analyse } = donnees
  let sousTitre = 'Pas encore de réponses à analyser'
  if (prets.length) sousTitre = `${prets.length} questionnaire${prets.length > 1 ? 's' : ''} prêt${prets.length > 1 ? 's' : ''} à analyser`
  else if (analyse) sousTitre = resumeAnalyse(analyse, aujourdhui)
  return (
    <section className="aia-carte" aria-labelledby="aia-avis-titre">
      <div className="aia-carte-tete">
        <span className="aia-carte-ic" aria-hidden="true"><Icone nom="questionnaire" taille={18} /></span>
        <div><h2 id="aia-avis-titre">Ce que disent vos stagiaires et clients</h2><p>{sousTitre}</p></div>
      </div>
      {prets.length > 0 && (
        <>
          <ul className="aia-liste">
            {prets.map((q) => <LigneQuestionnaire key={q.id} q={q} />)}
            {attente.map((q) => <LigneEnCours key={`${q.formation}-${q.type}`} q={q} />)}
          </ul>
          <button type="button" className="btn btn-ia aia-analyser" disabled={enCours} onClick={onAnalyser}>
            <Icone nom="etincelles" taille={16} />Analyser les réponses
          </button>
        </>
      )}
      {!prets.length && analyse && <><Jauge analyse={analyse} /><Constats constats={analyse.constats} /></>}
      {!prets.length && !analyse && (
        <>
          {attente.length > 0 && <ul className="aia-liste">{attente.map((q) => <LigneEnCours key={`${q.formation}-${q.type}`} q={q} />)}</ul>}
          <p className="aia-vide">Pas encore de réponses à analyser. Les questionnaires apparaîtront ici dès que les réponses seront reçues.</p>
        </>
      )}
    </section>
  )
}

// SCRUM-314 : l'écran du plan d'amélioration est une prochaine US ; bouton prêt mais masqué
const PLAN_DISPONIBLE = false

// SCRUM-314 : tout est décidé
function PlanAJour({ enCours }) {
  return (
    <div className="aia-a-jour">
      <span className="aia-a-jour-rond" aria-hidden="true"><Icone nom="check" taille={22} epaisseur={3} /></span>
      <b>Votre plan d’amélioration est à jour</b>
      {texteEnCoursPlan(enCours) && <small>{texteEnCoursPlan(enCours)}</small>}
      {PLAN_DISPONIBLE && <button type="button" className="btn btn-line btn-sm">Voir le plan →</button>}
    </div>
  )
}

function ActionProposee({ action, numero, onAccepter, onEcarter }) {
  return (
    <li>
      <span className="aia-num">{String(numero).padStart(2, '0')}</span>
      <span className="aia-ligne-t"><b>{action.texte}</b><small>{[action.origine, action.formation].filter(Boolean).join(' · ')}</small></span>
      <span className="aia-decider">
        <button type="button" className="btn btn-line btn-sm" onClick={() => onAccepter(action)}>✓ Accepter</button>
        <button type="button" className="btn btn-line btn-sm aia-ecarter" aria-label="Écarter cette proposition" onClick={() => onEcarter(action)}>✕</button>
      </span>
    </li>
  )
}

function sousTitrePropositions(analysee, n) {
  if (!analysee) return 'Disponible après l’analyse'
  return n ? `${n} action${n > 1 ? 's' : ''} d’amélioration à valider` : 'Plan d’amélioration à jour'
}

// Carte droite « Ce que je vous propose » : « ✓ Accepter » et « ✕ » sur chaque action (SCRUM-314)
function CartePropositions({ donnees, onAccepter, onEcarter }) {
  const actions = donnees.actions_proposees
  const analysee = Boolean(donnees.derniere_analyse)
  const sousTitre = sousTitrePropositions(analysee, actions.length)
  return (
    <section className="aia-carte" aria-labelledby="aia-propose-titre">
      <div className="aia-carte-tete">
        <span className="aia-carte-ic" aria-hidden="true"><Icone nom="etincelles" taille={18} /></span>
        <div><h2 id="aia-propose-titre">Ce que je vous propose</h2><p>{sousTitre}</p></div>
      </div>
      {!analysee && !actions.length && (
        <>
          <div className="aia-attente" aria-hidden="true"><span /><span /><span /></div>
          <p className="aia-vide">Les actions d’amélioration apparaîtront ici.</p>
        </>
      )}
      {actions.length > 0 && (
        <ol className="aia-actions">
          {actions.map((a, i) => <ActionProposee key={a.id} action={a} numero={i + 1} onAccepter={onAccepter} onEcarter={onEcarter} />)}
        </ol>
      )}
      {analysee && !actions.length && <PlanAJour enCours={donnees.plan?.en_cours} />}
    </section>
  )
}

// Fenêtre « ✨ J'analyse vos questionnaires » : les étapes avancent pendant l'appel
function AttenteAnalyse() {
  const [etape, setEtape] = useState(0)
  useEffect(() => {
    const minuterie = setInterval(() => setEtape((e) => Math.min(e + 1, ETAPES_ANALYSE.length - 1)), 1500)
    return () => clearInterval(minuterie)
  }, [])
  return (
    <Modal onFermer={() => {}}>
      <dialog open className="dialog ia-fenetre" aria-modal="true" aria-labelledby="aia-attente-titre">
        <h2 id="aia-attente-titre">✨ J’analyse vos questionnaires</h2>
        <ol className="ia-etapes" aria-live="polite">
          {ETAPES_ANALYSE.map((texte, i) => (
            <li key={texte} className={i < etape ? 'faite' : (i === etape && 'en-cours') || ''}>
              {i < etape && <Icone nom="check" taille={16} epaisseur={3} />}
              {i === etape && <span className="ia-tourne" aria-hidden="true"></span>}
              {i > etape && <span className="ia-rond" aria-hidden="true"></span>}
              <span>{texte}</span>
            </li>
          ))}
        </ol>
      </dialog>
    </Modal>
  )
}

function useAgentIa(toast) {
  const [donnees, setDonneesBrutes] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [enCours, setEnCours] = useState(false)
  // Le compteur du menu suit la page (SCRUM-314)
  const setDonnees = useCallback((d) => { setDonneesBrutes(d); annoncerCompteur(d.compteur) }, [])
  const recharger = useCallback(() => lireAgentIa().then(setDonnees).catch(setErreur), [setDonnees])
  useEffect(() => { void recharger() }, [recharger])
  const actif = useRef(true)
  useEffect(() => () => { actif.current = false }, [])
  const analyser = useCallback(async () => {
    setEnCours(true)
    try {
      const resultat = await analyserReponses()
      if (actif.current) setDonnees(resultat)
    } catch (e) {
      toast(e.message)
    } finally {
      if (actif.current) setEnCours(false)
    }
  }, [toast, setDonnees])
  return { donnees, erreur, enCours, analyser, setDonnees, recharger }
}

// SCRUM-314 : fenêtre de décision ouverte ({ type, action }) et suite d'une décision
function useDecision({ toast, setDonnees, recharger }) {
  const [decision, setDecision] = useState(null)
  const fermer = () => setDecision(null)
  const fait = (message) => (resultat) => { fermer(); setDonnees(resultat); toast(message) }
  const echec = (e) => {
    fermer()
    if (e.statut === 409) {
      toast(MESSAGE_DEJA_DECIDEE)
      void recharger()
    } else toast(MESSAGE_DECISION_ECHEC)
  }
  const fenetre = decision && (decision.type === 'accepter'
    ? <FenetreAccepter action={decision.action} onFait={fait('Ajoutée au plan d’amélioration')} onErreur={echec} onFermer={fermer} />
    : <FenetreEcarter action={decision.action} onFait={fait('Proposition écartée')} onErreur={echec} onFermer={fermer} />)
  return {
    fenetre,
    accepter: (action) => setDecision({ type: 'accepter', action }),
    ecarter: (action) => setDecision({ type: 'ecarter', action }),
  }
}

function PageAgentIa() {
  const toast = useToast()
  const { donnees, erreur, enCours, analyser, setDonnees, recharger } = useAgentIa(toast)
  const decision = useDecision({ toast, setDonnees, recharger })
  if (!donnees) return <PageEnChargement erreur={erreur} texte="Chargement de l’Agent IA…" />
  const aujourdhui = aujourdhuiIso()
  return (
    <div className="wrap aia">
      <header className="aia-tete">
        <span className="aia-ico" aria-hidden="true"><Icone nom="etincelles" taille={24} /></span>
        <div className="aia-tete-t">
          <span className="aia-surtitre">Amélioration continue</span>
          <h1>Agent IA</h1>
          <p>J’analyse les avis de vos stagiaires et vous propose des améliorations.</p>
        </div>
        <Statut donnees={donnees} aujourdhui={aujourdhui} />
      </header>
      <div className="aia-cartes">
        <CarteAvis donnees={donnees} aujourdhui={aujourdhui} enCours={enCours} onAnalyser={() => { void analyser() }} />
        <CartePropositions donnees={donnees} onAccepter={decision.accepter} onEcarter={decision.ecarter} />
      </div>
      <p className="aia-pied">
        <span><Icone nom="cadenas" taille={14} />Données hébergées en Europe</span>
        <span><Icone nom="check" taille={14} />Vous validez chaque action</span>
        <span><Icone nom="doc" taille={14} />Plan prêt pour l’audit Qualiopi</span>
      </p>
      {enCours && <AttenteAnalyse />}
      {decision.fenetre}
    </div>
  )
}

// RG9 : réservée au gestionnaire ; sinon retour au tableau de bord
export default function AgentIa() {
  const [compte, setCompte] = useState(undefined)
  useEffect(() => {
    compteConnecte().then(setCompte).catch(() => setCompte(null))
  }, [])
  if (compte === undefined) return <PageEnChargement texte="Chargement de l’Agent IA…" />
  if (compte?.role !== 'GESTIONNAIRE') return <Navigate to="/tableau-de-bord" replace />
  return <PageAgentIa />
}
