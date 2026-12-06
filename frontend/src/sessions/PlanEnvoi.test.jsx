import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-169 « Choisir comment préparer le plan d'envoi » (maquettes docs/maquettes/SCRUM-169/). « Partir du plan type »
// reste désactivé tant que la SCRUM-202 n'existe pas (critère 3 non applicable sur cette branche, choix de la BA).
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2027-01-18', date_fin: '2027-01-20', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 3, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const CONVOCATION = {
  id: 3, date: '2027-01-11', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'PROGRAMME', depart: null, echecs: 0,
  destinataires: [{ categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: '11@exemple.fr' }],
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }],
}
const ok = (json) => ({ ok: true, status: 200, json: async () => json })
const CREEE = 'La session « Excel avancé » du 18/01/2027 a été créée avec le statut « Prévue ».'

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

// apresCreation : arrivée sur la fiche depuis « Créer la session » (state.choixPlan)
function ouvrirFiche({ envois = [], apresCreation = true } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/organisme/emails/etat/')) return ok({ adresse_renseignee: true, gestionnaire: true })
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    return ok([])
  }))
  const entree = apresCreation ? { pathname: '/sessions/5', state: { choixPlan: true, message: CREEE } } : '/sessions/5'
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [entree] })} />)
}
const fenetre = () => screen.findByRole('dialog', { name: 'Comment voulez-vous préparer les envois de cette session ?' })
const fenetreFermee = () => screen.queryByRole('dialog', { name: /Comment voulez-vous/ })
const ongletActif = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true').textContent
const encart = () => screen.findByText('Aucun envoi n’est prévu pour cette session')

describe('Choisir comment préparer le plan d’envoi (SCRUM-169)', () => {
  it('CA1 : après la création, la fiche s’ouvre avec la fenêtre de choix et le message de création', async () => {
    ouvrirFiche()
    const choix = await fenetre()
    expect(within(choix).getByText('Excel avancé · 18/01/2027')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain(CREEE)
    // « Partir du plan type » visible mais désactivé (SCRUM-202 pas encore développée)
    const planType = within(choix).getByRole('button', { name: /Partir du plan type/ })
    expect(planType.disabled).toBe(true)
    expect(within(planType).getByText('Bientôt disponible')).toBeTruthy()
    expect(within(choix).getByRole('button', { name: /Partir de zéro/ }).disabled).toBe(false)
  })

  it('pas de fenêtre en ouvrant la fiche autrement qu’après une création', async () => {
    ouvrirFiche({ apresCreation: false })
    await screen.findByRole('tab', { name: 'Documents' })
    expect(fenetreFermee()).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('CA2 : « Partir de zéro » ouvre l’onglet Documents avec le panneau « Ajouter un envoi » ; pas de réouverture au retour sur l’onglet', async () => {
    ouvrirFiche()
    fireEvent.click(within(await fenetre()).getByRole('button', { name: /Partir de zéro/ }))
    expect(fenetreFermee()).toBeNull()
    expect(ongletActif()).toBe('Documents')
    expect(await screen.findByRole('dialog', { name: 'Ajouter un envoi' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Questionnaires' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }))
    await encart()
    expect(screen.queryByRole('dialog', { name: 'Ajouter un envoi' })).toBeNull()
  })

  it('CA4 : fermer sans choisir -> encart et « Choisir le plan d’envoi » dans Documents et Questionnaires (sans envoi créé)', async () => {
    ouvrirFiche()
    fireEvent.click(within(await fenetre()).getByRole('button', { name: 'Fermer' }))
    expect(fenetreFermee()).toBeNull()
    expect(fetch.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }))
    await encart()
    expect(screen.getByRole('button', { name: 'Choisir le plan d’envoi' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Questionnaires' }))
    await encart()
    expect(screen.getByRole('button', { name: 'Choisir le plan d’envoi' })).toBeTruthy()
  })

  it('Échap ferme aussi la fenêtre sans rien créer', async () => {
    ouvrirFiche()
    await fenetre()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(fenetreFermee()).toBeNull())
  })

  it('CA5 : « Choisir le plan d’envoi » rouvre la fenêtre ; depuis Questionnaires, « Partir de zéro » mène à Documents', async () => {
    ouvrirFiche({ apresCreation: false })
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
    await encart()
    fireEvent.click(screen.getByRole('button', { name: 'Choisir le plan d’envoi' }))
    fireEvent.click(within(await fenetre()).getByRole('button', { name: 'Fermer' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Questionnaires' }))
    await encart()
    fireEvent.click(screen.getByRole('button', { name: 'Choisir le plan d’envoi' }))
    fireEvent.click(within(await fenetre()).getByRole('button', { name: /Partir de zéro/ }))
    expect(ongletActif()).toBe('Documents')
    expect(await screen.findByRole('dialog', { name: 'Ajouter un envoi' })).toBeTruthy()
  })

  it('CA6 : la session a au moins un envoi -> ni encart ni bouton dans Documents et Questionnaires', async () => {
    ouvrirFiche({ envois: [CONVOCATION], apresCreation: false })
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
    await screen.findByRole('region', { name: /Envois programmés/ })
    expect(screen.queryByText('Aucun envoi n’est prévu pour cette session')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Choisir le plan d’envoi' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Questionnaires' }))
    await screen.findByText('Aucun questionnaire envoyé ni programmé pour cette session.')
    expect(screen.queryByRole('button', { name: 'Choisir le plan d’envoi' })).toBeNull()
  })
})
