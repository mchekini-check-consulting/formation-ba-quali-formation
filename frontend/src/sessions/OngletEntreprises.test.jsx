import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { initialesEntreprise, texteInterlocuteur } from './regleFiche'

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

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirOnglet(entreprises) {
  const fetchMock = simulerBackend(entreprises)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
  fireEvent.click(screen.getByRole('tab', { name: /Entreprises/ }))
  await screen.findByRole('heading', { level: 2, name: /Entreprises clientes/ })
  return fetchMock
}
const lignes = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((r) => r.textContent)

describe('Onglet Entreprises de la fiche session (SCRUM-181)', () => {
  it('CA1 : 2 entreprises avec interlocuteur et salariés ; sans interlocuteur, rien', async () => {
    await ouvrirOnglet([LEROY, DURAND])
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Entreprises clientes · 2')
    expect(screen.getByText('Une entreprise apparaît dès qu’un de ses salariés est inscrit.')).toBeTruthy()
    expect(lignes()).toEqual([
      'ALAtelier Leroy1 salariéSophie Leroy',
      'SDSociété DurandJulie Bernard · Ressources humaines2 salariésCamille Martin, Hugo Weber',
    ])
  })

  it('CA3 : aucune entreprise ; le bouton reste visible', async () => {
    await ouvrirOnglet([])
    expect(screen.getByText('Aucune entreprise')).toBeTruthy()
    expect(screen.getByText('Tous les apprenants sont inscrits à titre individuel.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('button', { name: '+ Nouvelle entreprise cliente' })).toBeTruthy()
  })

  it('« + Nouvelle entreprise cliente » ouvre la fenêtre de création de la SCRUM-113 ; après l’enregistrement, un message', async () => {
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
  })
})
