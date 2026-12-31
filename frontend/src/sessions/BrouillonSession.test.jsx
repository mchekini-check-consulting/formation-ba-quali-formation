import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { APPRENANTS, FORMATEURS, FORMATIONS } from './fauxBackend'

// SCRUM-294 « Brouillon de session » et « Nouvelle session » sans case FSE+ : backend simulé
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const BROUILLON = {
  id: 9, formation: 2, formation_intitule: 'Management d’équipe — les fondamentaux', date_debut: null, date_fin: null,
  duree_heures: '21.00', modalite: 'PRESENTIEL', lieu: 'Lyon', lien_classe_virtuelle: '', nombre_places: 2, statut: 'BROUILLON',
  formateurs: [1], apprenants: [1], nombre_apprenants: 1, formateurs_noms: [], etape_brouillon: 3,
}

function simuler({ brouillons = [BROUILLON], reponseCreer = null } = {}) {
  let liste = [...brouillons]
  const fetchMock = vi.fn(async (url, options = {}) => {
    const chemin = url.replace(/^\/api/, '')
    const corps = options.body ? JSON.parse(options.body) : null
    if (chemin.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', organisme: { id: 1 } })
    if (chemin === '/sessions/brouillons/' && options.method === 'POST') {
      const formation = FORMATIONS.find((f) => f.id === corps.formation)
      return ok({ ...BROUILLON, ...corps, id: 10, formation_intitule: formation.intitule }, 201)
    }
    if (chemin === '/sessions/brouillons/') return ok(liste)
    if (chemin === '/sessions/brouillons/9/creer') return reponseCreer ? reponseCreer(corps) : ok({ ...BROUILLON, id: 9, statut: 'PREVUE', date_debut: corps.date_debut }, 201)
    if (chemin === '/sessions/brouillons/9/' && options.method === 'DELETE') { liste = []; return { ok: true, status: 204, json: async () => { throw new Error('vide') } } }
    if (chemin === '/sessions/brouillons/9/' && options.method === 'PUT') return ok({ ...BROUILLON, ...corps })
    if (chemin === '/sessions/brouillons/9/') return ok(BROUILLON)
    if (chemin.startsWith('/sessions/?') || chemin === '/sessions/') return ok([])
    if (chemin === '/formations/') return ok(FORMATIONS)
    if (chemin === '/formateurs/') return ok(FORMATEURS)
    if (chemin === '/apprenants/') return ok(APPRENANTS)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const appels = (fetchMock, chemin, methode) => fetchMock.mock.calls
  .filter(([u, o]) => u.replace(/^\/api/, '') === chemin && (o?.method || (o?.body ? 'POST' : 'GET')) === methode)
const corpsDe = (appel) => JSON.parse(appel[1].body)

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const fenetre = () => screen.findByRole('dialog', { name: 'Nouvelle session' })
const bouton = (zone, nom) => within(zone).getByRole('button', { name: nom })

describe('Nouvelle session : brouillon et case FSE+ (SCRUM-294)', () => {
  it('CA1 : plus de case FSE+ dans « Nouvelle session »', async () => {
    simuler()
    afficher('/sessions/nouvelle')
    const f = await fenetre()
    await within(f).findByLabelText(/Formation concernée/)
    expect(within(f).queryByLabelText(/FSE\+/)).toBeNull()
  })

  it('CA2 : « Enregistrer le brouillon » avec seulement la formation -> liste, onglet « Brouillons », message', async () => {
    const fetchMock = simuler()
    const router = afficher('/sessions/nouvelle')
    const f = await fenetre()
    // Sans formation : refus, message sous le champ
    fireEvent.click(await within(f).findByRole('button', { name: 'Enregistrer le brouillon' }))
    expect(within(f).getByText('Choisissez la formation pour enregistrer le brouillon.')).toBeTruthy()
    fireEvent.change(within(f).getByLabelText(/Formation concernée/), { target: { value: '2' } })
    fireEvent.click(bouton(f, 'Enregistrer le brouillon'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions'))
    expect(corpsDe(appels(fetchMock, '/sessions/brouillons/', 'POST')[0])).toMatchObject({
      formation: 2, date_debut: null, date_fin: null, duree_heures: '21', nombre_places: null, etape_brouillon: 1, formateurs: [], apprenants: [],
    })
    expect((await screen.findByRole('status')).textContent).toContain('Brouillon de la session « Management d’équipe — les fondamentaux » enregistré.')
    expect((await screen.findByRole('tab', { name: /Brouillons/ })).getAttribute('aria-selected')).toBe('true')
  })

  it('CA2 : onglet « Brouillons » : étiquette, étape ; un clic rouvre le brouillon à son étape, saisies remises', async () => {
    simuler()
    const router = afficher('/sessions')
    fireEvent.click(await screen.findByRole('tab', { name: 'Brouillons1' }))
    const carte = screen.getByText('Management d’équipe — les fondamentaux').closest('article')
    expect(within(carte).getByText('Brouillon')).toBeTruthy()
    expect(within(carte).getByText('Dates à définir')).toBeTruthy()
    expect(within(carte).getByText('Arrêté à l’étape 3 sur 3 · Apprenants')).toBeTruthy()
    fireEvent.click(carte)
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/brouillons/9'))
    const f = await fenetre()
    expect(await within(f).findByText(/1 \/ 2 places/)).toBeTruthy()
    expect(within(f).getByRole('checkbox', { name: /Camille Martin/ }).checked).toBe(true)
    fireEvent.click(bouton(f, 'Précédent'))
    expect(within(f).getByRole('checkbox', { name: /Sarah Dubois/ }).checked).toBe(true)
    fireEvent.click(bouton(f, 'Précédent'))
    expect(within(f).getByLabelText(/Lieu/).value).toBe('Lyon')
  })

  it('CA3 : « Créer la session » depuis le brouillon : contrôles habituels, puis la fiche de la session « Prévue »', async () => {
    const fetchMock = simuler()
    const router = afficher('/sessions/brouillons/9')
    const f = await fenetre()
    await within(f).findByText(/1 \/ 2 places/)
    // Dates vides : retour à l'étape Informations, rien n'est envoyé
    fireEvent.click(bouton(f, 'Créer la session'))
    expect(within(f).getAllByText('Ce champ est obligatoire.').length).toBeGreaterThan(0)
    expect(appels(fetchMock, '/sessions/brouillons/9/creer', 'POST')).toHaveLength(0)
    fireEvent.change(within(f).getByLabelText(/Date de début/), { target: { value: '2027-01-25' } })
    fireEvent.change(within(f).getByLabelText(/Date de fin/), { target: { value: '2027-01-26' } })
    fireEvent.click(bouton(f, 'Suivant'))
    fireEvent.click(bouton(f, 'Suivant'))
    fireEvent.click(bouton(f, 'Créer la session'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/9'))
    expect(corpsDe(appels(fetchMock, '/sessions/brouillons/9/creer', 'POST')[0]))
      .toMatchObject({ formation: 2, date_debut: '2027-01-25', formateurs: [1], apprenants: [1] })
  })

  it('le brouillon rouvert est remplacé à l’enregistrement, avec l’étape en cours', async () => {
    const fetchMock = simuler()
    afficher('/sessions/brouillons/9')
    const f = await fenetre()
    await within(f).findByText(/1 \/ 2 places/)
    fireEvent.click(bouton(f, 'Précédent'))
    fireEvent.click(bouton(f, 'Enregistrer le brouillon'))
    await waitFor(() => expect(appels(fetchMock, '/sessions/brouillons/9/', 'PUT')).toHaveLength(1))
    expect(corpsDe(appels(fetchMock, '/sessions/brouillons/9/', 'PUT')[0])).toMatchObject({ etape_brouillon: 2, formateurs: [1] })
  })

  it('CA4 : supprimer un brouillon depuis la fenêtre ou la liste, avec confirmation', async () => {
    const fetchMock = simuler()
    const router = afficher('/sessions/brouillons/9')
    const f = await fenetre()
    await within(f).findByText(/1 \/ 2 places/)
    fireEvent.click(bouton(f, 'Supprimer le brouillon'))
    const confirmation = await screen.findByRole('dialog', { name: 'Supprimer ce brouillon ?' })
    fireEvent.click(bouton(confirmation, 'Annuler'))
    expect(appels(fetchMock, '/sessions/brouillons/9/', 'DELETE')).toHaveLength(0)
    fireEvent.click(bouton(f, 'Supprimer le brouillon'))
    fireEvent.click(bouton(await screen.findByRole('dialog', { name: 'Supprimer ce brouillon ?' }), 'Supprimer'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions'))
    expect(appels(fetchMock, '/sessions/brouillons/9/', 'DELETE')).toHaveLength(1)
    expect((await screen.findByRole('status')).textContent).toContain('Brouillon supprimé.')
  })

  it('CA4 : corbeille de la liste : le brouillon disparaît', async () => {
    const fetchMock = simuler()
    afficher('/sessions')
    fireEvent.click(await screen.findByRole('tab', { name: 'Brouillons1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer le brouillon « Management d’équipe — les fondamentaux »' }))
    fireEvent.click(bouton(await screen.findByRole('dialog', { name: 'Supprimer ce brouillon ?' }), 'Supprimer'))
    expect(await screen.findByText('Aucun brouillon')).toBeTruthy()
    expect(appels(fetchMock, '/sessions/brouillons/9/', 'DELETE')).toHaveLength(1)
    expect(screen.getByRole('tab', { name: 'Brouillons0' })).toBeTruthy()
  })

  it('refus du serveur à la suppression : message dans la confirmation', async () => {
    const fetchMock = vi.fn(async (url, options = {}) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', organisme: { id: 1 } })
      if (url.endsWith('/sessions/brouillons/') && !options.method) return ok([BROUILLON])
      if (options.method === 'DELETE') return ok({ code: 'BROUILLON_INTROUVABLE', detail: 'Brouillon introuvable' }, 404)
      return ok([])
    })
    vi.stubGlobal('fetch', fetchMock)
    afficher('/sessions')
    fireEvent.click(await screen.findByRole('tab', { name: 'Brouillons1' }))
    fireEvent.click(screen.getByRole('button', { name: /Supprimer le brouillon/ }))
    const confirmation = await screen.findByRole('dialog', { name: 'Supprimer ce brouillon ?' })
    fireEvent.click(bouton(confirmation, 'Supprimer'))
    expect((await within(confirmation).findByRole('alert')).textContent).toBe('Brouillon introuvable')
  })
})
