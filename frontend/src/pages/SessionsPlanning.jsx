import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { EnTetePage } from '../components/EnTetePage'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { CarteBrouillon, ConfirmerSuppressionBrouillon } from '../sessions/BrouillonSession'
import { BarreRechercheSessions, EffacerFiltres } from '../sessions/RechercheSessions'
import { CRITERES_VIDES, filtreActif, periodeInvalide } from '../sessions/regleRecherche'
import { listerBrouillons, rechercherSessions } from '../sessions/serviceApi'
import {
  aujourdhuiParis, avancement, calendrierCarte, classeAvancement, complete, couleurAvancement, datesCourtes, degradeFormation,
  formateurs, lieu, LEGENDE_AVANCEMENT, nombresOnglets, ONGLETS, remplissage, sessionsOnglet, statutCarte,
} from '../sessions/listeSessions'
import '../sessions/sessions.css'

const DELAI_RECHERCHE = 250 // ms (SCRUM-196) : la liste se met à jour quand on arrête de taper

// Carte d'une session (maquette P2, contenu SCRUM-167) : petit calendrier (mois et jour du début, bande colorée selon la
// formation), dates et avancement, pastille de statut (couleurs de la légende), formation, lieu, formateur(s), inscrits et
// barre de remplissage (orange et « Complet » quand la session est pleine). Toute la carte ouvre la fiche de la session
// (SCRUM-168) : le lien de la formation la couvre entière (sessions.css) et reste seul dans l'ordre du clavier ; un clic
// ailleurs sur la carte l'ouvre aussi.
function CarteSession({ session: s, aujourdhui, nouvelle }) {
  const navigate = useNavigate()
  const places = s.nombre_places
  const cal = calendrierCarte(s)
  const plein = complete(s)
  const distanciel = s.modalite === 'DISTANCIEL'
  return (
    <article className={`sp-carte${nouvelle ? ' nouvelle' : ''}`} data-av={couleurAvancement(s, aujourdhui)}
             onClick={(e) => { if (!e.target.closest('a')) void navigate(`/sessions/${s.id}`) }}>
      <div className="sp-date">
        <span className="sp-cal" aria-hidden="true">
          <small className={`sp-cal-deg${degradeFormation(s)}`}>{cal.mois}</small><b>{cal.jour}</b>
        </span>
        <span className="sp-date-textes">
          <span className="sp-dates">{datesCourtes(s)}</span>
          <span className={classeAvancement(s, aujourdhui)}>{avancement(s, aujourdhui)}</span>
        </span>
      </div>
      <span className="sp-statut">{statutCarte(s, aujourdhui)}</span>
      <h3 className="sp-titre"><Link className="sp-formation" to={`/sessions/${s.id}`}>{s.formation_intitule}</Link></h3>
      <div className="sp-meta">
        <span title={lieu(s)}><Icone nom={distanciel ? 'moyens' : 'organisation'} taille={15} /><span>{lieu(s)}</span></span>
        <span title={formateurs(s)}><Icone nom="personne" taille={15} /><span>{formateurs(s)}</span></span>
      </div>
      <div className="sp-pied">
        <span className="sp-inscrits">
          <span><b>{s.nombre_apprenants}</b>{places ? ` / ${places}` : ''} inscrits</span>
          {plein && <span className="sp-complet">Complet</span>}
        </span>
        {places > 0 && (
          <span className={`sp-barre${plein ? ' pleine' : ''}`} role="img" aria-label={`${s.nombre_apprenants} inscrits sur ${places} places`}>
            <span style={{ width: `${remplissage(s)}%` }} />
          </span>
        )}
      </div>
    </article>
  )
}

// Page Sessions et planning (SCRUM-25, liste par onglets : SCRUM-167, présentation : maquette P2) : bandeau de titre à
// plat, puis recherche, « Filtrer » et « + Nouvelle session » sur une ligne, les onglets (Toutes, En cours, À venir,
// Passées, avec leur nombre), la légende des couleurs (gardée, choix BA du 13/12/2026) et la grille de cartes. Pas de
// bouton « Parties prenantes » (demande BA du 11/12/2026 : la page reste dans le menu de gauche). Après une création, le formulaire revient ici avec
// le message de confirmation (state.message) et la session créée mise en évidence (state.sessionId).
// SCRUM-294 : onglet « Brouillons » à la suite des autres : brouillons du centre (les derniers en premier), non filtrés par
// la recherche ; un clic rouvre le brouillon, la corbeille le supprime (avec confirmation)
const BROUILLONS = { cle: 'brouillons', titre: 'Brouillons' }

function SessionsPlanning({ ongletInitial = null }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [sessions, setSessions] = useState(null)
  const [brouillons, setBrouillons] = useState([])
  const [aSupprimer, setASupprimer] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [message, setMessage] = useState(location.state?.message || null)
  const nouvelleId = location.state?.sessionId
  const [onglet, setOnglet] = useState(ongletInitial || location.state?.onglet || 'toutes')
  const chargerBrouillons = () => listerBrouillons().then((b) => setBrouillons(Array.isArray(b) ? b : [])).catch(() => {})
  useEffect(() => { void chargerBrouillons() }, [])
  const aujourdhui = aujourdhuiParis()
  // SCRUM-196 : recherche et filtres (cumulés avec l'onglet ; les nombres des onglets en tiennent compte)
  const [criteres, setCriteres] = useState(CRITERES_VIDES)
  const derniere = useRef(0) // ignore les réponses d'une recherche déjà remplacée

  useEffect(() => {
    if (periodeInvalide(criteres)) return undefined // message dans la barre ; la liste affichée reste celle d'avant
    const n = ++derniere.current
    const charger = () => rechercherSessions(criteres)
      .then((liste) => { if (n === derniere.current) { setSessions(liste); setErreur(null) } })
      .catch((e) => { if (n === derniere.current) setErreur(e) })
    if (!criteres.recherche.trim()) { void charger(); return undefined } // listes et ouverture : tout de suite
    const minuteur = setTimeout(charger, DELAI_RECHERCHE)
    return () => clearTimeout(minuteur)
  }, [criteres])
  const actif = filtreActif(criteres)

  const nombres = sessions ? { ...nombresOnglets(sessions, aujourdhui), brouillons: brouillons.length } : null
  const enBrouillons = onglet === BROUILLONS.cle
  const cartes = sessions && !enBrouillons ? sessionsOnglet(sessions, onglet, aujourdhui) : []

  // Onglets en boutons (SCRUM-167, maquette P2), sous la recherche et « Filtrer » (SCRUM-196)
  const onglets = sessions && (
    <div className="sp-onglets" role="tablist" aria-label="Sessions">
      {[...ONGLETS, BROUILLONS].map(({ cle, titre }) => (
        <button type="button" role="tab" key={cle} id={`onglet-${cle}`} aria-selected={onglet === cle} aria-controls="sessions-onglet"
                className={`sp-onglet${onglet === cle ? ' actif' : ''}`} onClick={() => setOnglet(cle)}>
          {titre}<span className="sp-onglet-nombre">{nombres[cle]}</span>
        </button>
      ))}
    </div>
  )

  return (
    <div className="wrap sp-page">
      {/* Maquette P2 : titre « Sessions » dans la barre du haut ; pas de bandeau de titre (demande BA du 14/12/2026 : plus de
          « • FORMATIONS », de second titre ni de sous-titre, le reste de la page remonte) */}
      <EnTetePage titre="Sessions" />
      {message && (
        <div className="sp-bandeau" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{message}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setMessage(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}

      {sessions === null && (erreur ? <ErreurChargement erreur={erreur} /> : <p className="chargement">Chargement des sessions…</p>)}
      {sessions && (
        <>
          <BarreRechercheSessions criteres={criteres} onChanger={setCriteres} apres={(
            <button type="button" className="btn btn-primary sp-nouvelle" onClick={() => navigate('/sessions/nouvelle')}>
              <Icone nom="plus" taille={14} epaisseur={2.6} />Nouvelle session
            </button>
          )} />
          {onglets}
          {erreur && <ErreurChargement erreur={erreur} />}
          {!enBrouillons && (
            <ul className="sp-legende" aria-label="Légende de l’avancement">
              {LEGENDE_AVANCEMENT.map(({ cle, titre }) => <li key={cle} data-av={cle}>{titre}</li>)}
            </ul>
          )}
          {enBrouillons && (
            <div role="tabpanel" id="sessions-onglet" aria-labelledby="onglet-brouillons">
              {brouillons.length === 0
                ? <div className="sp-vide"><p className="sp-aucune">Aucun brouillon</p></div>
                : <div className="sp-grille">{brouillons.map((b) => <CarteBrouillon key={b.id} brouillon={b} onSupprimer={setASupprimer} />)}</div>}
            </div>
          )}
          {aSupprimer && (
            <ConfirmerSuppressionBrouillon brouillon={aSupprimer} onAnnuler={() => setASupprimer(null)}
                                           onSupprime={() => { setASupprimer(null); setMessage('Brouillon supprimé.'); void chargerBrouillons() }} />
          )}
          {!enBrouillons && (
          <div role="tabpanel" id="sessions-onglet" aria-labelledby={`onglet-${onglet}`}>
            {cartes.length === 0 && actif && (
              <div className="sp-vide sr-aucune">
                <p className="sp-aucune">Aucune session ne correspond</p>
                <EffacerFiltres onEffacer={() => setCriteres(CRITERES_VIDES)} />
              </div>
            )}
            {cartes.length === 0 && !actif && <div className="sp-vide"><p className="sp-aucune">Aucune session</p></div>}
            {cartes.length > 0 && (
              <div className="sp-grille">
                {cartes.map((s) => <CarteSession key={s.id} session={s} aujourdhui={aujourdhui} nouvelle={s.id === nouvelleId} />)}
              </div>
            )}
          </div>
          )}
        </>
      )}
    </div>
  )
}

export default SessionsPlanning
