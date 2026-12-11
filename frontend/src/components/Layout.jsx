import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet } from 'react-router-dom'
import { initialesCompte, PAGE_PREMIERE_CONNEXION } from '../compte/centre'
import { compteConnecte } from '../compte/serviceCompte'
import BarreHaut from './BarreHaut'
import { EmplacementEnTete } from './emplacementEnTete'
import Icone from './Icone'
import { ToastProvider } from './Toast'
import { SECTIONS_MENU } from '../pages/fonctionnalites'

// Entrée du menu : lien vers sa page, mis en évidence sur la page en cours (CA3) ;
// « Bientôt » : grisée, non cliquable (CA2)
function EntreeMenu({ entree, onClick }) {
  if (entree.bientot) {
    return (
      <span className="nav-a nav-bientot" aria-disabled="true">
        <Icone nom={entree.icone} taille={16} /><span className="nav-libelle">{entree.titre}</span><span className="nav-badge">Bientôt</span>
      </span>
    )
  }
  return (
    <NavLink to={entree.lien} end={entree.code === 'tableau-de-bord'} onClick={onClick}>
      <Icone nom={entree.icone} taille={16} />{entree.titre}
    </NavLink>
  )
}

// Nom du compte connecté (« Prénom Nom »), vide s'il n'est pas encore renseigné
const nomCompte = (compte) => [compte.prenom, compte.nom].filter(Boolean).join(' ')

// Barre latérale + barre du haut, communes à toutes les pages
function Layout() {
  const [menuOuvert, setMenuOuvert] = useState(false)
  const sidebarRef = useRef(null)
  // Un clic sur un lien du menu referme le menu (téléphone)
  const fermerMenu = () => setMenuOuvert(false)
  const menuBtnRef = useRef(null)
  // Compte connecté (GET /auth/moi) : profil du haut de page ; null si personne n'est connecté
  const [compte, setCompte] = useState(null)
  // Maquette E3 : emplacement du titre et des boutons de la page, dans la carte d'en-tête (EnTetePage)
  const [emplacementEnTete, setEmplacementEnTete] = useState(null)

  useEffect(() => {
    let actif = true
    compteConnecte().then((c) => { if (actif) setCompte(c) })
    return () => { actif = false }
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

  // SCRUM-221 (critère 2) : tant que le centre n'est pas enregistré, toute page ramène au formulaire de première connexion
  if (compte && compte.organisme === null) return <Navigate to={PAGE_PREMIERE_CONNEXION} replace />

  return (
    <ToastProvider>
      <div className="app">

        {/* ================= BARRE LATÉRALE ================= */}
        <aside className={`sidebar${menuOuvert ? ' ouverte' : ''}`} ref={sidebarRef}>
          {/* Le logo ramène à la landing page */}
          <Link className="logo" to="/" onClick={fermerMenu}><div className="logo-badge"><Icone nom="qualiopi" taille={15} epaisseur={2.2} /></div>Quali-formation</Link>

          {/* SCRUM-209 : menu rangé par sections (maquette) */}
          <nav className="nav" aria-label="Menu principal">
            {SECTIONS_MENU.map((section) => (
              <div className="nav-section" key={section.titre || 'accueil'}>
                {section.titre && <p className="nav-titre">{section.titre}</p>}
                {section.entrees.map((e) => <EntreeMenu entree={e} onClick={fermerMenu} key={e.code} />)}
              </div>
            ))}
          </nav>

          {/* En bas : Paramètres, puis le compte connecté (SCRUM-221, critère 6) : bulle avec les initiales de l'utilisateur,
              puis sur deux lignes (maquette E3) son nom et la raison sociale du centre, tels qu'enregistrés dans Paramètres,
              coupés avec « … » s'ils sont trop longs ; l'e-mail reste dans le profil (SCRUM-19) */}
          <div className="nav nav-bas">
            <NavLink to="/parametres" onClick={fermerMenu}><Icone nom="parametres" taille={16} />Paramètres</NavLink>
            {compte?.organisme && (
              <div className="nav-compte">
                <span className="avatar" aria-hidden="true">{initialesCompte(compte)}</span>
                <span className="nav-compte-textes">
                  {nomCompte(compte) && <span className="nav-compte-personne" title={nomCompte(compte)}>{nomCompte(compte)}</span>}
                  <span className="nav-compte-nom" title={compte.organisme.raison_sociale}>{compte.organisme.raison_sociale}</span>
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
