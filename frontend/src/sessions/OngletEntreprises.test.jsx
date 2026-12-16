import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { initialesEntreprise, salariesInscrits, texteInterlocuteur } from './regleFiche'

// Maquette Q2 : plus de bouton « + Nouvelle entreprise cliente » dans la fiche ; la fenêtre est gardée pour resservir
// ailleurs. Les tests de la fenêtre l'utilisent avec l'option qui réaffiche le bouton.
const avecAjout = { actif: false }
vi.mock('./OngletEntreprises', async (importOriginal) => {
  const original = await importOriginal()
  return { ...original, OngletEntreprises: (props) => <original.OngletEntreprises {...props} ajoutPossible={avecAjout.actif} /> }
})

// SCRUM-181 « Consulter les entreprises de la session » : GET /sessions/5/, /sessions/5/entreprises/,
// /sessions/5/apprenants/ (panneau de la SCRUM-179), /apprenants/ et POST /sessions/5/apprenants/ simulés
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const LEROY = { id: 1, raison_sociale: 'Atelier Leroy', interlocuteur: null, apprenants: [{ id: 1, prenom: 'Sophie', nom: 'Leroy' }] }
const DURAND = {
  id: 2, raison_sociale: 'Société Durand', interlocuteur: { prenom: 'Julie', nom: 'Bernard', fonction: 'Ressources humaines' },
  apprenants: [{ id: 2, prenom: 'Camille', nom: 'Martin' }, { id: 3, prenom: 'Hugo', nom: 'Weber' }],
}

function simulerBackend(depart) {
  const entreprises = depart
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) {
      return ok({ id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
        lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: entreprises.map((e) => e.raison_sociale),
        nombre_apprenants: 1, nombre_formateurs: 0, nombre_entreprises: entreprises.length, nombre_jours: 3 })
    }
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); avecAjout.actif = false })

async function ouvrirOnglet(entreprises) {
  const fetchMock = simulerBackend(entreprises)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
  fireEvent.click(screen.getByRole('tab', { name: /Entreprises/ }))
  await screen.findByRole('region', { name: /^Entreprises clientes/ })
  return fetchMock
}
const lignes = () => within(screen.getByRole('list', { name: 'Entreprises clientes de la session' })).getAllByRole('listitem')
  .filter((li) => li.className === 'oe-ligne').map((li) => li.textContent)

describe('Onglet Entreprises de la fiche session (SCRUM-181)', () => {
  it('CA1 (maquette Q2, sans titre ni phrase d’aide depuis le 14/12/2026) : interlocuteur (« — » sans), une pastille par salarié', async () => {
    await ouvrirOnglet([LEROY, DURAND])
    // Plus de « • ENTREPRISES », de titre ni de phrase d'aide : le nombre reste lu par les lecteurs d'écran
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(screen.getByRole('region', { name: 'Entreprises clientes · 2' })).toBeTruthy()
    expect(screen.queryByText('Une entreprise apparaît dès qu’un de ses salariés est inscrit.')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: /Nouvelle entreprise cliente/ })).toBeNull()
    expect(lignes()).toEqual([
      'ALAtelier LeroyInterlocuteur : —1 salarié inscritSLSophie Leroy',
      'SDSociété DurandInterlocuteur : Julie Bernard · Ressources humaines2 salariés inscritsCMCamille MartinHWHugo Weber',
    ])
    // Initiales sur les dégradés de l'onglet Apprenants, à partir de l'identifiant (entreprise 2 : ap-deg2 ; Camille, id 2)
    const durand = document.querySelectorAll('.oe-ligne')[1]
    expect(durand.querySelector('.oe-initiales').className).toBe('ap-initiales oe-initiales ap-deg2')
    expect(within(durand).getByRole('list', { name: 'Salariés de Société Durand inscrits' }).querySelector('.oe-mini').className)
      .toBe('ap-initiales oe-mini ap-deg2')
  })

  it('CA3 : aucune entreprise ; plus de bouton « + Nouvelle entreprise cliente » (maquette Q2)', async () => {
    await ouvrirOnglet([])
    expect(screen.getByRole('region', { name: 'Entreprises clientes · 0' })).toBeTruthy()
    expect(screen.getByText('Aucune entreprise')).toBeTruthy()
    expect(screen.getByText('Tous les apprenants sont inscrits à titre individuel.')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Entreprises clientes de la session' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Nouvelle entreprise cliente/ })).toBeNull()
  })

  it('fenêtre gardée : « + Nouvelle entreprise cliente » (avec l’option) ouvre la fenêtre de création de la SCRUM-113', async () => {
    avecAjout.actif = true
    const fetchMock = await ouvrirOnglet([])
    fireEvent.click(screen.getByRole('button', { name: '+ Nouvelle entreprise cliente' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Nouvelle entreprise cliente' })
    expect(within(fenetre).getByRole('button', { name: 'Annuler' })).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
  })
})

describe('Textes de l’onglet Entreprises', () => {
  it('initiales et interlocuteur', () => {
    expect(initialesEntreprise('Société Durand')).toBe('SD')
    expect(initialesEntreprise('Acme')).toBe('A')
    expect(texteInterlocuteur({ prenom: 'Julie', nom: 'Bernard', fonction: '' })).toBe('Julie Bernard')
    expect(texteInterlocuteur(null)).toBe('')
    expect([salariesInscrits(1), salariesInscrits(2)]).toEqual(['1 salarié inscrit', '2 salariés inscrits'])
  })
})
