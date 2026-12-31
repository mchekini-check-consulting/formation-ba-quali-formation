import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { routes } from '../App'
import { life } from '../formations/catalogue'
import { listerFormations } from '../formations/donnees'
import { aujourdhuiParis } from '../sessions/listeSessions'

const lireCss = () => readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8')
const regleCss = (css, selecteur) => {
  const debut = css.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : css.slice(css.indexOf('{', debut) + 1, css.indexOf('}', debut))
}

// SCRUM-209 : menu latéral rangé par sections (évolution de SCRUM-19) et page « Bientôt disponible »
// GET /auth/moi : compte connecté ou personne (401) ; autres appels : listes vides
let connecte = false
beforeEach(() => {
  connecte = false
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (!url.endsWith('/auth/moi')) return { ok: true, status: 200, json: async () => [] }
    return connecte
      ? { ok: true, status: 200, json: async () => ({ id: 1, email: 'marie.arnaud@hitech.fr', prenom: 'Marie', nom: 'Arnaud',
        role: 'GESTIONNAIRE', organisme: { id: 1, raison_sociale: 'HiTech Formation' } }) }
      : { ok: false, status: 401, json: async () => ({ code: 'NON_CONNECTE' }) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse = '/tableau-de-bord') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const menu = () => screen.getByRole('navigation', { name: 'Menu principal' })
const textes = (elements) => [...elements].map((e) => e.textContent)

describe('Menu latéral (SCRUM-209)', () => {
  // Nouveau menu flottant (Prototype-menu-lateral) : sections Formations, Contacts, Documents, Qualité, une couleur
  // par section ; Agent IA en « Bientôt » ; plus de « Signature électronique »
  it('CA1 : sections et entrées du nouveau menu, dans l’ordre, avec Agent IA en « Bientôt »', () => {
    afficher()
    expect(textes(menu().querySelectorAll('.nav-titre'))).toEqual(['Formations', 'Contacts', 'Documents', 'Qualité'])
    expect(textes(menu().querySelectorAll('a, .nav-bientot'))).toEqual([
      'Tableau de bord', 'Agent IABientôt', 'Formations', 'Sessions', 'Parties prenantes', 'Bibliothèque', 'QualiopiBientôt',
      'E-learningBientôt',
    ]) // SCRUM-294 : « Paramètres » passe dans le menu du profil
    expect([...menu().querySelectorAll('.nav-section')].map((e) => e.style.getPropertyValue('--c')))
      .toEqual(['#0F766E', '#0F766E', '#7C3AED', '#2563EB', '#059669', '#64748B']) // Formations : vert de la maquette O6
    const ia = within(menu()).getByText('Agent IA').closest('.nav-bientot')
    expect(ia.className).toBe('nav-a nav-bientot nav-ia')
    expect(ia.querySelector('.nav-ico svg')).toBeTruthy()
    // Retirés du menu
    for (const retire of ['Signature électronique', 'Documents', 'Émargement', 'Évaluations et satisfaction', 'Agenda']) {
      expect(within(menu()).queryByRole('link', { name: retire })).toBeNull()
    }
    expect(within(menu()).queryByText('Signature électronique')).toBeNull()
    expect(within(menu()).queryByText('Agenda')).toBeNull()
    expect(within(menu()).queryByRole('searchbox')).toBeNull() // pas de barre de recherche
  })

  it('CA1 : en bas, le compte : initiales, nom et « Gestionnaire », sans raison sociale ni e-mail ; plus de « Besoin d’aide ? » (SCRUM-294)', async () => {
    connecte = true
    afficher()
    const bas = document.querySelector('.nav-bas')
    expect(await within(bas).findByText('MA')).toBeTruthy()
    expect(within(bas).getByText('Marie Arnaud')).toBeTruthy()
    expect(within(bas).getByText('Gestionnaire')).toBeTruthy()
    expect(bas.textContent).not.toContain('HiTech Formation')
    expect(bas.textContent).not.toContain('marie.arnaud@hitech.fr')
    expect(document.querySelector('.logo').textContent).toBe('Quali-formation') // pas de nom d'organisme sous le logo
    expect(within(bas).queryByText(/Besoin d’aide/)).toBeNull()
    expect(within(bas).queryByText('Guides et tutoriels')).toBeNull()
  })

  it('CA1 : personne n’est connecté, pas de compte en bas du menu', () => {
    afficher()
    expect(document.querySelector('.nav-compte')).toBeNull()
  })

  it('CA2 : une entrée « Bientôt » est grisée et un clic n’ouvre aucune page', () => {
    const router = afficher()
    for (const titre of ['Agent IA', 'E-learning', 'Qualiopi']) {
      const entree = within(menu()).getByText(titre).closest('.nav-bientot')
      expect(entree.closest('a')).toBeNull()
      expect(entree.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(entree)
      expect(router.state.location.pathname).toBe('/tableau-de-bord')
    }
  })

  it('CA3 : un élément développé ouvre sa page, mise en évidence dans le menu', async () => {
    const router = afficher()
    fireEvent.click(screen.getByRole('link', { name: 'Sessions' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sessions' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/sessions')
    expect(screen.getByRole('link', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Tableau de bord' }).getAttribute('aria-current')).toBeNull()
  })

  it('CA3 : sur une sous-page (nouvelle formation), son entrée reste mise en évidence', () => {
    afficher('/formations/nouvelle')
    expect(screen.getByRole('link', { name: 'Formations' }).getAttribute('aria-current')).toBe('page')
  })

  it('SCRUM-294 (CA5) : plus de « Paramètres » dans le menu ; le menu du profil ouvre la même page', async () => {
    connecte = true
    const router = afficher()
    expect(within(menu()).queryByRole('link', { name: 'Paramètres' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Profil' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Profil' })).getByRole('menuitem', { name: 'Paramètres' }))
    expect(router.state.location.pathname).toBe('/parametres')
    expect(await screen.findByRole('heading', { level: 1, name: 'Paramètres' })).toBeTruthy()
  })

  it('« Retour à Sessions » quitte la page « Bientôt disponible »', async () => {
    const router = afficher('/bientot-disponible/qualiopi')
    expect(screen.getByRole('heading', { level: 1, name: 'Qualiopi' })).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: 'Retour à Sessions' }))
    expect(router.state.location.pathname).toBe('/sessions')
  })

  it('adresse inconnue : titre générique', () => {
    afficher('/bientot-disponible/inconnue')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bientôt disponible')
  })
})

// Nouveau menu flottant (Prototype-menu-lateral) : entrée active en gris clair, compteurs, menu réduit en icônes
describe('Menu latéral flottant', () => {
  const lien = (nom) => within(menu()).getByRole('link', { name: nom })

  it('l’entrée de la page ouverte est mise en évidence : fond gris clair, texte en gras, sans couleur', () => {
    afficher('/parties-prenantes')
    expect(lien('Parties prenantes').getAttribute('aria-current')).toBe('page')
    expect(lien('Formations').getAttribute('aria-current')).toBeNull()
    const css = lireCss()
    expect(regleCss(css, '.nav a[aria-current="page"]')).toBe('background:#F1F5F9;color:#0F172A;font-weight:700')
    expect(css).not.toContain('.nav a[aria-current="page"] .nav-ico') // le carré d'icône garde son fond clair
    expect(css).not.toContain('.nav a[aria-current="page"]::before') // pas de barre verticale
  })

  it('compteurs : nombre de formations et « x en cours » ; le nom lu reste celui de l’entrée', async () => {
    connecte = true
    const aujourdhui = aujourdhuiParis() // même date que le menu (heure de Paris), juste aussi entre minuit et 1 h
    vi.mocked(fetch).mockImplementation(async (url) => {
      const ok = (json) => ({ ok: true, status: 200, json: async () => json })
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'marie.arnaud@hitech.fr', prenom: 'Marie', nom: 'Arnaud', role: 'GESTIONNAIRE', organisme: { id: 1, raison_sociale: 'HiTech Formation' } })
      if (url.endsWith('/sessions/')) return ok([{ id: 5, date_debut: aujourdhui, date_fin: aujourdhui, statut: 'PLANIFIEE' }])
      return ok([])
    })
    afficher()
    // Formations : le nombre de la liste des formations (hors archivées, comme « Toutes »)
    const attendu = (await listerFormations()).filter((f) => life(f) !== 'archivee').length
    expect((await within(lien('Formations')).findByText(String(attendu))).className).toBe('nav-compteur')
    expect(within(lien('Sessions')).getByText('1 en cours').className).toBe('nav-compteur nav-compteur-encours')
    expect(lien('Sessions').querySelector('.nav-compteur').getAttribute('aria-hidden')).toBe('true')
  })

  it('le bouton réduit le menu en icônes puis le rouvre ; le choix est gardé dans le navigateur', () => {
    window.localStorage.removeItem('quali-formation.menu-reduit')
    afficher()
    const barre = document.querySelector('.sidebar')
    expect(barre.className).toBe('sidebar')
    fireEvent.click(screen.getByRole('button', { name: 'Réduire le menu latéral' }))
    expect(barre.className).toBe('sidebar reduite')
    expect(window.localStorage.getItem('quali-formation.menu-reduit')).toBe('oui')
    expect(lien('Sessions').getAttribute('data-bulle')).toBe('Sessions') // nom en bulle au survol
    expect(lien('Sessions')).toBeTruthy() // le nom reste lu par le lecteur d'écran
    cleanup()
    afficher()
    expect(document.querySelector('.sidebar').className).toBe('sidebar reduite')
    fireEvent.click(screen.getByRole('button', { name: 'Déplier le menu latéral' }))
    expect(document.querySelector('.sidebar').className).toBe('sidebar')
    expect(window.localStorage.getItem('quali-formation.menu-reduit')).toBe('non')
  })

  it('menu réduit : « Agent IA » reste sous « Tableau de bord », grisé et non cliquable, nom en bulle comme Qualiopi et E-learning', () => {
    window.localStorage.removeItem('quali-formation.menu-reduit')
    const router = afficher()
    fireEvent.click(screen.getByRole('button', { name: 'Réduire le menu latéral' }))
    expect(document.querySelector('.sidebar').className).toBe('sidebar reduite')
    const entrees = [...menu().querySelectorAll('a, .nav-bientot')].map((e) => e.getAttribute('data-bulle'))
    expect(entrees.slice(0, 2)).toEqual(['Tableau de bord', 'Agent IA'])
    for (const titre of ['Agent IA', 'E-learning', 'Qualiopi']) {
      const entree = menu().querySelector(`.nav-bientot[data-bulle="${titre}"]`)
      expect(entree.getAttribute('aria-disabled')).toBe('true')
      expect(entree.querySelector('.nav-badge').textContent).toBe('Bientôt')
      fireEvent.click(entree)
      expect(router.state.location.pathname).toBe('/tableau-de-bord')
    }
    expect(menu().querySelector('.nav-bientot[data-bulle="Agent IA"]').className).toBe('nav-a nav-bientot nav-ia')
    fireEvent.click(screen.getByRole('button', { name: 'Déplier le menu latéral' }))
    window.localStorage.removeItem('quali-formation.menu-reduit')
  })
})
