import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-178 « Afficher l'onglet Documents et les repères Qualiopi d'une session » : front uniquement
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 3, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirOngletDocuments() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  return screen.getByRole('tabpanel')
}
const boutonReperes = (nom) => screen.getByRole('button', { name: nom })

describe('Onglet Documents de la fiche session (SCRUM-178)', () => {
  it('CA1 : message « aucun document », deux boutons, repères masqués, sans appel serveur', async () => {
    const panneau = await ouvrirOngletDocuments()
    const appels = fetch.mock.calls.length
    expect(within(panneau).getByText('Aucun document envoyé ni programmé pour cette session.')).toBeTruthy()
    // Pas de titre « Documents » ; « + Ajouter un document » tout à droite, « Voir les repères Qualiopi » à sa gauche
    expect(within(panneau).queryByRole('heading')).toBeNull()
    expect(within(panneau).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Voir les repères Qualiopi', '+ Ajouter un document'])
    expect(boutonReperes('Voir les repères Qualiopi').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('heading', { name: 'Repères Qualiopi' })).toBeNull()
    expect(fetch.mock.calls.length).toBe(appels)
  })

  it('CA2 : « Voir les repères Qualiopi » affiche les 11 repères avec leur référence et devient « Masquer… »', async () => {
    await ouvrirOngletDocuments()
    fireEvent.click(boutonReperes('Voir les repères Qualiopi'))
    const colonne = screen.getByRole('complementary', { name: 'Repères Qualiopi' })
    const lignes = within(colonne).getAllByRole('listitem')
    expect(lignes).toHaveLength(11)
    expect(lignes.map((l) => [l.querySelector('.od-nom').textContent, l.querySelector('.od-ref').textContent])).toEqual([
      ['Analyse du besoin', 'indicateur 4'],
      ['Devis', 'financeur'],
      ['Programme', 'Code du travail'],
      ['Convention ou contrat', 'Code du travail'],
      ['Règlement intérieur', 'Code du travail'],
      ['Convocation', 'indicateur 9'],
      ['Test de positionnement', 'indicateur 8'],
      ['Évaluation des acquis', 'indicateur 11'],
      ['Satisfaction à chaud', 'indicateur 30'],
      ['Attestation de fin de formation', 'Code du travail'],
      ['Satisfaction à froid', 'indicateur 30'],
    ])
    expect(boutonReperes('Masquer les repères Qualiopi').getAttribute('aria-expanded')).toBe('true')
  })

  it('CA3 : « Masquer les repères Qualiopi » masque la colonne', async () => {
    await ouvrirOngletDocuments()
    fireEvent.click(boutonReperes('Voir les repères Qualiopi'))
    fireEvent.click(boutonReperes('Masquer les repères Qualiopi'))
    expect(screen.queryByRole('complementary', { name: 'Repères Qualiopi' })).toBeNull()
    expect(boutonReperes('Voir les repères Qualiopi')).toBeTruthy()
  })

  it('CA4 : « + Ajouter un document » est désactivé et sans effet au clic', async () => {
    const panneau = await ouvrirOngletDocuments()
    const avant = panneau.innerHTML
    const ajouter = screen.getByRole('button', { name: '+ Ajouter un document' })
    expect(ajouter.disabled).toBe(true)
    fireEvent.click(ajouter)
    expect(screen.getByRole('tabpanel').innerHTML).toBe(avant)
  })
})
