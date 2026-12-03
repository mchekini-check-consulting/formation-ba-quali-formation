import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { MESSAGE_ADRESSE_AUTRE_COMPTE, MESSAGE_ADRESSE_GESTIONNAIRE, messageAdresseCentre } from './regleEnvoi'

// SCRUM-206 critère 6 : onglet Documents, message tant que l'adresse e-mail du centre n'est pas renseignée ;
// GET /organisme/emails/etat/ simulé
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [],
  nombre_apprenants: 0, nombre_formateurs: 0, nombre_entreprises: 0, nombre_jours: 3,
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirOngletDocuments(etat) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [] })
    if (url.endsWith('/organisme/emails/etat/')) return typeof etat === 'function' ? etat() : ok(etat)
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  await screen.findByText('Aucun document envoyé ni programmé pour cette session.')
}
const appelsEtat = () => fetch.mock.calls.filter(([url]) => url.endsWith('/organisme/emails/etat/'))

describe('Onglet Documents : adresse e-mail du centre (SCRUM-206, critère 6)', () => {
  it('gestionnaire, adresse non renseignée : « Renseignez l’adresse e-mail du centre dans Paramètres… »', async () => {
    await ouvrirOngletDocuments({ adresse_renseignee: false, gestionnaire: true })
    expect(await screen.findByText('Renseignez l’adresse e-mail du centre dans Paramètres pour que vos envois partent.')).toBeTruthy()
    expect(appelsEtat()).toHaveLength(1)
  })

  it('autre compte du centre, adresse non renseignée : il est invité à le demander au gestionnaire', async () => {
    await ouvrirOngletDocuments({ adresse_renseignee: false, gestionnaire: false })
    expect(await screen.findByText(MESSAGE_ADRESSE_AUTRE_COMPTE)).toBeTruthy()
    expect(screen.queryByText(MESSAGE_ADRESSE_GESTIONNAIRE)).toBeNull()
  })

  it('adresse enregistrée : plus de message', async () => {
    await ouvrirOngletDocuments({ adresse_renseignee: true, gestionnaire: true })
    await vi.waitFor(() => expect(appelsEtat()).toHaveLength(1))
    expect(screen.queryByText(MESSAGE_ADRESSE_GESTIONNAIRE)).toBeNull()
    expect(screen.queryByText(MESSAGE_ADRESSE_AUTRE_COMPTE)).toBeNull()
  })

  it('état illisible (serveur en erreur) : pas de message, l’onglet reste utilisable', async () => {
    await ouvrirOngletDocuments(() => ok({ code: 'ERREUR', detail: 'Erreur' }, 500))
    await vi.waitFor(() => expect(appelsEtat()).toHaveLength(1))
    expect(screen.queryByText(MESSAGE_ADRESSE_GESTIONNAIRE)).toBeNull()
    expect(screen.getByRole('button', { name: '+ Ajouter un document' })).toBeTruthy()
  })
})

describe('messageAdresseCentre', () => {
  it('message selon l’état', () => {
    expect(messageAdresseCentre({ adresse_renseignee: false, gestionnaire: true })).toBe(MESSAGE_ADRESSE_GESTIONNAIRE)
    expect(messageAdresseCentre({ adresse_renseignee: false, gestionnaire: false })).toBe(MESSAGE_ADRESSE_AUTRE_COMPTE)
    expect(messageAdresseCentre({ adresse_renseignee: true, gestionnaire: false })).toBeNull()
    expect(messageAdresseCentre(null)).toBeNull()
    expect(messageAdresseCentre([])).toBeNull()
  })
})
