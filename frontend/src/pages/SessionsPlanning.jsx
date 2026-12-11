import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { EnTetePage } from '../components/EnTetePage'
import ErreurChargement from '../components/ErreurChargement'
import { messageFichiersNonEnregistres } from '../formateurs/formateurs'
import '../formateurs/formateurs.css'
import Icone from '../components/Icone'
import { MenuPartiesPrenantes, PanneauPartiePrenante } from '../sessions/PartiesPrenantes'
import { messageCreation } from '../sessions/typesPersonnes'
import { BarreRechercheSessions, EffacerFiltres } from '../sessions/RechercheSessions'
import { CRITERES_VIDES, filtreActif, periodeInvalide } from '../sessions/regleRecherche'
import { rechercherSessions } from '../sessions/serviceApi'
import {
  aujourdhuiParis, avancement, classeAvancement, couleurAvancement, datesCourtes, formateurs, lieu, LEGENDE_AVANCEMENT,
  nombresOnglets, ONGLETS, remplissage, sessionsOnglet,
} from '../sessions/listeSessions'
import '../sessions/sessions.css'

const DELAI_RECHERCHE = 250 // ms (SCRUM-196) : la liste se met à jour quand on arrête de taper

// Carte d'une session (maquette E3, contenu SCRUM-167) : dates et avancement, formation, lieu, formateur(s), inscrits et
// barre de remplissage, colorés selon l'avancement. Toute la carte ouvre la fiche de la session (SCRUM-168) : le lien
// de la formation la couvre entière (sessions.css) et reste seul dans l'ordre du clavier ; un clic ailleurs sur la
// carte l'ouvre aussi.
function CarteSession({ session: s, aujourdhui, nouvelle }) {
  const navigate = useNavigate()
  const places = s.nombre_places
  return (
    <article className={`sp-carte${nouvelle ? ' nouvelle' : ''}`} data-av={couleurAvancement(s, aujourdhui)}
             onClick={(e) => { if (!e.target.closest('a')) void navigate(`/sessions/${s.id}`) }}>
      <div className="sp-carte-haut">
        <span className="sp-dates">
          <span className="sp-dates-ic" aria-hidden="true"><Icone nom="sessions" taille={12} epaisseur={2.6} /></span>
          {datesCourtes(s)}
        </span>
        <span className={classeAvancement(s, aujourdhui)}>{avancement(s, aujourdhui)}</span>
      </div>
      <Link className="sp-formation" to={`/sessions/${s.id}`}>{s.formation_intitule}</Link>
      <div className="sp-meta">
        <div><small>Lieu</small><span title={lieu(s)}>{lieu(s)}</span></div>
        <div><small>Formateur</small><span title={formateurs(s)}>{formateurs(s)}</span></div>
      </div>
      <div className="sp-pied">
        <span className="sp-inscrits"><b>{s.nombre_apprenants}</b>{places ? ` / ${places}` : ''} inscrits</span>
        {places > 0 && (
          <span className="sp-barre" role="img" aria-label={`${s.nombre_apprenants} inscrits sur ${places} places`}>
            <span style={{ width: `${remplissage(s)}%` }} />
          </span>
        )}
      </div>
    </article>
  )
}

// Page Sessions et planning (SCRUM-25, liste par onglets : SCRUM-167, cartes : maquette E3) : sessions du centre par
// onglet (Toutes, En cours, À venir, Passées, avec leur nombre), « + Nouvelle session » et « Parties prenantes »
// (apprenant, formateur, entreprise cliente, dans un panneau latéral). Après une création, le formulaire revient ici avec
// le message de confirmation (state.message) et la session créée mise en évidence (state.sessionId).
function SessionsPlanning() {
  const navigate = useNavigate()
  const location = useLocation()
  const [sessions, setSessions] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [message, setMessage] = useState(location.state?.message || null)
  const [alerte, setAlerte] = useState(null) // SCRUM-119 : fichiers du formateur créé qui n'ont pas pu être enregistrés
  const nouvelleId = location.state?.sessionId
  const [panneau, setPanneau] = useState(null) // 'apprenant', 'formateur', 'entreprise' ou null
  const [onglet, setOnglet] = useState('toutes')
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

  const nombres = sessions ? nombresOnglets(sessions, aujourdhui) : null
  const cartes = sessions ? sessionsOnglet(sessions, onglet, aujourdhui) : []

  // Onglets en pilules (SCRUM-167), sur la même ligne que la recherche et « Filtrer » (SCRUM-196)
  const onglets = sessions && (
    <div className="sp-onglets" role="tablist" aria-label="Sessions">
      {ONGLETS.map(({ cle, titre }) => (
        <button type="button" role="tab" key={cle} id={`onglet-${cle}`} aria-selected={onglet === cle} aria-controls="sessions-onglet"
                className={`sp-onglet${onglet === cle ? ' actif' : ''}`} onClick={() => setOnglet(cle)}>
          {titre}<span className="sp-onglet-nombre">{nombres[cle]}</span>
        </button>
      ))}
    </div>
  )

  return (
    <div className="wrap sp-page">
      {/* Titre et boutons dans la carte d'en-tête de la coque (maquette E3) */}
      <EnTetePage titre="Sessions">
        <div className="sp-actions">
          <MenuPartiesPrenantes onChoisir={setPanneau} />
          <button type="button" className="btn btn-primary" onClick={() => navigate('/sessions/nouvelle')}><Icone nom="plus" taille={14} epaisseur={2.6} />Nouvelle session</button>
        </div>
      </EnTetePage>
      {message && (
        <div className="sp-bandeau" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{message}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setMessage(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      {alerte && (
        <div className="app-bandeau-alerte" role="alert">
          <span>{alerte}</span>
          <button type="button" aria-label="Fermer l’alerte" onClick={() => setAlerte(null)}><Icone nom="x" taille={16} /></button>
        </div>
      )}
      {panneau && (
        <PanneauPartiePrenante type={panneau} key={panneau} onFermer={() => setPanneau(null)}
          onCree={(p, nonEnregistres = []) => {
            setMessage(messageCreation(panneau, p))
            setAlerte(nonEnregistres.length ? messageFichiersNonEnregistres(p, nonEnregistres) : null)
            setPanneau(null)
          }} />
      )}

      {sessions === null && (erreur ? <ErreurChargement erreur={erreur} /> : <p className="chargement">Chargement des sessions…</p>)}
      {sessions && (
        <>
          <BarreRechercheSessions criteres={criteres} onChanger={setCriteres} avant={onglets} />
          {erreur && <ErreurChargement erreur={erreur} />}
          <ul className="sp-legende" aria-label="Légende de l’avancement">
            {LEGENDE_AVANCEMENT.map(({ cle, titre }) => <li key={cle} data-av={cle}>{titre}</li>)}
          </ul>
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
        </>
      )}
    </div>
  )
}

export default SessionsPlanning
