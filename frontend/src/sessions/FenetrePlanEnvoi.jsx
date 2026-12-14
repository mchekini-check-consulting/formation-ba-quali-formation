import { Modal } from '../components/Modal'
import Icone from '../components/Icone'
import { dateFr } from './serviceApi'

// SCRUM-169 (maquette docs/maquettes/SCRUM-169/fenetre-choix-plan-envoi.png) : « Comment voulez-vous préparer les
// envois de cette session ? », ouverte juste après la création de la session et par « Choisir le plan d'envoi ».
// SCRUM-202 : « Partir du plan type » ouvre la fenêtre « Quels envois voulez-vous garder ? » (onPartirDuPlanType).
// « Partir de zéro » : onPartirDeZero. La croix, Échap ou un clic sur le fond ferment sans rien créer.
export function FenetrePlanEnvoi({ session, onPartirDuPlanType, onPartirDeZero, onFermer }) {
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog pe-plan" aria-modal="true" aria-labelledby="pe-plan-titre">
        <div className="pe-plan-tete">
          <div>
            <p className="pe-plan-session">{session.formation_intitule} · {dateFr(session.date_debut)}</p>
            <h2 id="pe-plan-titre">Comment voulez-vous préparer les envois de cette session ?</h2>
          </div>
          <button type="button" className="pe-plan-fermer" aria-label="Fermer" onClick={onFermer}>
            <Icone nom="x" taille={20} />
          </button>
        </div>
        <div className="pe-plan-choix">
          <button type="button" className="pe-plan-carte" onClick={onPartirDuPlanType} aria-describedby="pe-plan-type-texte">
            <span className="pe-plan-nom">Partir du plan type</span>
            <span id="pe-plan-type-texte" className="pe-plan-texte">
              Une liste de 12 envois habituels (analyse du besoin, devis, convention, convocation, questionnaires…) avec
              des dates calculées à partir de la session.
            </span>
            <span className="pe-plan-note">Vous choisissez ceux que vous gardez.</span>
          </button>
          <button type="button" className="pe-plan-carte" onClick={onPartirDeZero} aria-describedby="pe-plan-zero-texte">
            <span className="pe-plan-nom">Partir de zéro</span>
            <span id="pe-plan-zero-texte" className="pe-plan-texte">
              Vous ajoutez vous-même chaque document ou questionnaire, ses destinataires, sa date et son heure.
            </span>
            <span className="pe-plan-note">Les repères Qualiopi restent consultables à la demande.</span>
          </button>
        </div>
      </dialog>
    </Modal>
  )
}

// SCRUM-169 (maquette docs/maquettes/SCRUM-169/session-sans-envoi-onglet-documents.png) : encart des onglets Documents et
// Questionnaires d'une session sans aucun envoi ; le bouton rouvre la fenêtre de choix. Maquette XE7 (onglet Documents) :
// `texte` et `variante` (classe de style : encart en pointillés gris, icône en dégradé vert canard).
const TEXTE_SANS_ENVOI = 'Choisissez un plan d’envoi : partez du plan type de la formation, ou construisez le vôtre envoi par envoi.'
export function EncartSansEnvoi({ onChoisirPlan, texte = TEXTE_SANS_ENVOI, variante = '' }) {
  return (
    <div className={`pe-sans-envoi ${variante}`.trim()}>
      <span className="pe-sans-envoi-icone"><Icone nom="envoi" taille={variante ? 30 : 24} /></span>
      <h3>Aucun envoi n’est prévu pour cette session</h3>
      <p>{texte}</p>
      <button type="button" className="btn btn-primary" onClick={onChoisirPlan}>Choisir le plan d’envoi</button>
    </div>
  )
}
