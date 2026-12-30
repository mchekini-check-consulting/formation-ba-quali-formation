import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom'
import { initialesCompte, PAGE_PREMIERE_CONNEXION } from '../compte/centre'
import { compteConnecte } from '../compte/serviceCompte'
import { life } from '../formations/catalogue'
import { listerFormations } from '../formations/donnees'
import { aujourdhuiParis, sessionsOnglet } from '../sessions/listeSessions'
import { listerSessions } from '../sessions/serviceApi'
import BarreHaut from './BarreHaut'
import { EmplacementEnTete } from './emplacementEnTete'
import { EVENEMENT_COMPTEUR, lireAgentIa } from '../agentIa/serviceAgentIa'
import Icone from './Icone'
import { ToastProvider } from './Toast'
import { lienBientot, PAGE_AIDE, SECTIONS_MENU } from '../pages/fonctionnalites'

// Menu réduit en icônes (Prototype-menu-lateral) : choix gardé dans le navigateur ; sans stockage, menu ouvert
const CLE_MENU_REDUIT = 'quali-formation.menu-reduit'
function lireMenuReduit() {
  try { return window.localStorage.getItem(CLE_MENU_REDUIT) === 'oui' } catch { return false }
}
function garderMenuReduit(reduit) {
  try { window.localStorage.setItem(CLE_MENU_REDUIT, reduit ? 'oui' : 'non') } catch { /* stockage indisponible */ }
}

// Compteurs du menu : nombre de formations (hors archivées, comme « Toutes ») et de sessions en cours ; une liste qui
// ne se charge pas : pas de compteur
async function lireCompteurs(gestionnaire) {
  const [formations, sessions, agentIa] = await Promise.allSettled([listerFormations(), listerSessions(),
    gestionnaire ? lireAgentIa() : Promise.resolve(null)])
  const liste = (r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : null)
  const f = liste(formations)
  const s = liste(sessions)
  return {
    formations: f ? f.filter((x) => life(x) !== 'archivee').length : null,
    sessions: s ? sessionsOnglet(s, 'en-cours', aujourdhuiParis()).length : null,
    // SCRUM-313 : questionnaires prêts à analyser et actions à décider
    agentIa: agentIa.status === 'fulfilled' ? agentIa.value?.compteur ?? null : null,
  }
}

// Pastille à droite d'une entrée (décorative : le lecteur d'écran lit le nom de l'entrée) ; rien si zéro ou inconnu
function Compteur({ type, compteurs }) {
  const n = compteurs?.[type]
  if (!n) return null
  if (type === 'sessions') return <span className="nav-compteur nav-compteur-encours" aria-hidden="true">{n} en cours</span>
  if (type === 'agentIa') return <span className="nav-compteur nav-compteur-ia" aria-hidden="true">{n}</span>
  return <span className="nav-compteur" aria-hidden="true">{n}</span>
}

// Entrée du menu : lien vers sa page, mis en évidence sur la page en cours (CA3) ; « Bientôt » : grisée, non cliquable
// (CA2). Carré de l'icône teinté de la couleur de la section ; nom en bulle au survol quand le menu est réduit
function EntreeMenu({ entree, compteurs, gestionnaire, onClick }) {
  const icone = <span className="nav-ico" aria-hidden="true"><Icone nom={entree.icone} taille={16} /></span>
  // SCRUM-313 (RG9) : l'Agent IA reste « Bientôt » pour un compte qui n'est pas gestionnaire
  if (entree.bientot || (entree.gestionnaire && !gestionnaire)) {
    return (
      <span className={`nav-a nav-bientot${entree.ia ? ' nav-ia' : ''}`} aria-disabled="true" data-bulle={entree.titre}>
        {icone}<span className="nav-libelle">{entree.titre}</span><span className="nav-badge">Bientôt</span>
      </span>
    )
  }
  return (
    <NavLink to={entree.lien} end={entree.code === 'tableau-de-bord'} onClick={onClick} data-bulle={entree.titre} className={entree.ia ? 'nav-ia' : undefined}>
      {icone}<span className="nav-libelle">{entree.titre}</span>
      {entree.compteur && <Compteur type={entree.compteur} compteurs={compteurs} />}
    </NavLink>
  )
}

// Nom du compte connecté (« Prénom Nom »), vide s'il n'est pas encore renseigné ; rôle en clair
const nomCompte = (compte) => [compte.prenom, compte.nom].filter(Boolean).join(' ')
const ROLES = { GESTIONNAIRE: 'Gestionnaire' }
const roleCompte = (compte) => ROLES[compte.role] || 'Gestionnaire'

// Barre latérale + barre du haut, communes à toutes les pages
function Layout() {
  const [menuOuvert, setMenuOuvert] = useState(false)
  const [menuReduit, setMenuReduit] = useState(lireMenuReduit)
  const sidebarRef = useRef(null)
  const { pathname } = useLocation()
  // Un clic sur un lien du menu referme le menu (téléphone)
  const fermerMenu = () => setMenuOuvert(false)
  const menuBtnRef = useRef(null)
  // Compte connecté (GET /auth/moi) : profil du haut de page ; null si personne n'est connecté
  const [compte, setCompte] = useState(null)
  const [compteurs, setCompteurs] = useState(null)
  // Maquette E3 : emplacement du titre et des boutons de la page, dans la carte d'en-tête (EnTetePage)
  const [emplacementEnTete, setEmplacementEnTete] = useState(null)

  useEffect(() => {
    let actif = true
    compteConnecte().then((c) => { if (actif) setCompte(c) })
    return () => { actif = false }
  }, [])

  // Compteurs du menu, relus à chaque changement de page (une formation ou une session a pu être créée)
  const connecte = Boolean(compte?.organisme)
  const gestionnaire = compte?.role === 'GESTIONNAIRE'
  useEffect(() => {
    if (!connecte) return undefined
    let actif = true
    lireCompteurs(gestionnaire).then((c) => { if (actif) setCompteurs(c) }).catch(() => { /* pas de compteur */ })
    return () => { actif = false }
  }, [connecte, gestionnaire, pathname])
  // SCRUM-314 : la page Agent IA annonce son compteur après chaque décision (sans recharger la page)
  useEffect(() => {
    const maj = (e) => setCompteurs((c) => ({ ...c, agentIa: e.detail }))
    window.addEventListener(EVENEMENT_COMPTEUR, maj)
    return () => window.removeEventListener(EVENEMENT_COMPTEUR, maj)
  }, [])

  // Menu dépliable sur téléphone : un clic en dehors le referme
  useEffect(() => {
    const fermer = (e) => {
      if (window.innerWidth <= 760 && !sidebarRef.current.contains(e.target) && !menuBtnRef.current.contains(e.target)) {
        setMenuOuvert(false)
      }
    }
    document.addEventListener('click', fermer)
    return () => document.removeEventListener('click', fermer)
  }, [])

  const basculerReduit = () => setMenuReduit((r) => { garderMenuReduit(!r); return !r })

  // SCRUM-221 (critère 2) : tant que le centre n'est pas enregistré, toute page ramène au formulaire de première connexion
  if (compte && compte.organisme === null) return <Navigate to={PAGE_PREMIERE_CONNEXION} replace />

  return (
    <ToastProvider>
      <div className="app">

        {/* ================= BARRE LATÉRALE (menu flottant, Prototype-menu-lateral) ================= */}
        <aside className={`sidebar${menuOuvert ? ' ouverte' : ''}${menuReduit ? ' reduite' : ''}`} ref={sidebarRef}>
          {/* Petit bouton rond sur le bord : réduit le menu en icônes, puis le rouvre */}
          <button type="button" className="sb-plier" onClick={basculerReduit} aria-expanded={!menuReduit}
                  aria-label={menuReduit ? 'Déplier le menu latéral' : 'Réduire le menu latéral'}>
            <Icone nom="back" taille={14} />
          </button>
          {/* Le logo ramène à la landing page */}
          <Link className="logo" to="/" onClick={fermerMenu}>
            <div className="logo-badge"><Icone nom="qualiopi" taille={18} epaisseur={2.2} /></div>
            <span className="logo-nom">Quali-formation</span>
          </Link>

          {/* SCRUM-209 : menu rangé par sections ; une couleur par section */}
          <nav className="nav" aria-label="Menu principal">
            {SECTIONS_MENU.map((section) => (
              <div className="nav-section" key={section.entrees[0].code} style={{ '--c': section.couleur, '--c-fond': section.fond, '--c-encre': section.encre, '--c-pastille': section.pastille }}>
                {section.titre && <p className="nav-titre"><i aria-hidden="true" />{section.titre}</p>}
                {section.entrees.map((e) => <EntreeMenu entree={e} compteurs={compteurs} gestionnaire={gestionnaire} onClick={fermerMenu} key={e.code} />)}
              </div>
            ))}
          </nav>

          {/* En bas : « Besoin d'aide ? », puis le compte connecté (SCRUM-221, critère 6) : avatar avec les initiales, nom
              et rôle ; l'e-mail reste dans le profil (SCRUM-19) */}
          <div className="nav-bas">
            <Link className="nav-aide" to={lienBientot(PAGE_AIDE.code)} onClick={fermerMenu} data-bulle="Besoin d’aide ?">
              <span className="nav-aide-ic" aria-hidden="true"><Icone nom={PAGE_AIDE.icone} taille={16} /></span>
              <span className="nav-aide-textes"><b>Besoin d’aide ?</b><span>Guides et tutoriels</span></span>
            </Link>
            {compte?.organisme && (
              <div className="nav-compte">
                <span className="avatar" aria-hidden="true">{initialesCompte(compte)}</span>
                <span className="nav-compte-textes">
                  {nomCompte(compte) && <span className="nav-compte-personne" title={nomCompte(compte)}>{nomCompte(compte)}</span>}
                  <span className="nav-compte-role">{roleCompte(compte)}</span>
                </span>
              </div>
            )}
          </div>
        </aside>

        {/* ================= CONTENU ================= */}
        <main className="contenu">
          <div className="topbar">
            <button className="menu-btn" ref={menuBtnRef} aria-label="Ouvrir le menu" onClick={() => setMenuOuvert((o) => !o)}>
              <Icone nom="menu" taille={18} />
            </button>
            <div className="topbar-page" ref={setEmplacementEnTete} />
            <span className="topbar-sep" aria-hidden="true" />
            <BarreHaut compte={compte} />
          </div>

          <EmplacementEnTete.Provider value={emplacementEnTete}>
            <Outlet />
          </EmplacementEnTete.Provider>
        </main>
      </div>
    </ToastProvider>
  )
}

export default Layout
