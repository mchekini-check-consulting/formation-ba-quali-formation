import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { quandArrivee, RAFRAICHISSEMENT_MS } from './serviceNotifications'

// SCRUM-203 « Être prévenu avant un envoi « Me le rappeler » » : cloche, pastille, liste, clic -> onglet Documents.
// GET /notifications/ et POST /notifications/<id>/lue simulés (création des rappels et critères 1-3, 5-7 :
// test_notifications.py côté backend)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 0, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const VEILLE = { id: 1, texte: 'Convocation à envoyer demain à 09 h 00 · Excel avancé', date: '2026-12-01T09:00:00+01:00', lue: false, session: 5 }
const HEURE = { id: 2, texte: 'Convocation à envoyer dans 1 heure · Excel avancé', date: '2026-12-02T08:00:00+01:00', lue: false, session: 5 }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

let cloche
let lues
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-12-02T08:05:00+01:00') })
  cloche = { non_lues: 1, notifications: [VEILLE] }
  lues = []
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/notifications/')) return typeof cloche === 'function' ? cloche() : ok(cloche)
    const lue = url.match(/\/notifications\/(\d+)\/lue$/)
    if (lue && options?.method === 'POST') { lues.push(Number(lue[1])); return ok(null, 204) }
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [] })
    // SCRUM-273 : la feuille ouverte depuis l'alerte (seule la cloche est vérifiée ici) : refus, la page affiche son message
    if (/\/sessions\/5\/emargement\/12\/?$/.test(url)) return ok({ code: 'FEUILLE_INTROUVABLE', detail: 'Feuille introuvable' }, 404)
    return ok([])
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function afficher(adresse = '/sessions') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('button', { name: 'Profil' })
  return router
}
const boutonCloche = () => screen.getByRole('button', { name: /^Notifications/ })
const pastille = () => screen.queryByTestId('pastille-notifications')?.textContent ?? null

describe('Règles de la cloche (SCRUM-203)', () => {
  it('heure d’arrivée : aujourd’hui, hier, sinon la date', () => {
    const maintenant = '2026-12-02T08:05'
    expect(quandArrivee('2026-12-02T08:00:00+01:00', maintenant)).toBe('aujourd’hui à 08 h 00')
    expect(quandArrivee('2026-12-01T09:00:00+01:00', maintenant)).toBe('hier à 09 h 00')
    expect(quandArrivee('2026-11-28T17:30:00+01:00', maintenant)).toBe('le 28/11 à 17 h 30')
    expect(quandArrivee('2026-12-31T09:00:00+01:00', '2027-01-01T08:00')).toBe('hier à 09 h 00')
  })
})

describe('Cloche de notifications (SCRUM-203)', () => {
  it('critères 1 et 2 : pastille du nombre de non lues, mise à jour chaque minute ; liste récente d’abord', async () => {
    await afficher()
    await waitFor(() => expect(pastille()).toBe('1'))
    cloche = { non_lues: 2, notifications: [HEURE, VEILLE] }
    await act(async () => { vi.advanceTimersByTime(RAFRAICHISSEMENT_MS) })
    await waitFor(() => expect(pastille()).toBe('2'))
    fireEvent.click(boutonCloche())
    const liste = within(screen.getByRole('region', { name: 'Notifications' }))
    expect(liste.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Convocation à envoyer dans 1 heure · Excel avancéaujourd’hui à 08 h 00',
      'Convocation à envoyer demain à 09 h 00 · Excel avancéhier à 09 h 00'])
    expect(liste.getAllByLabelText('Non lue')).toHaveLength(2)
  })

  it('critère 4 : clic -> marquée lue, onglet Documents de la session, pastille -1', async () => {
    cloche = { non_lues: 2, notifications: [HEURE, VEILLE] }
    const router = await afficher()
    await waitFor(() => expect(pastille()).toBe('2'))
    fireEvent.click(boutonCloche())
    fireEvent.click(screen.getByRole('button', { name: /dans 1 heure/ }))
    expect(await screen.findByRole('tab', { name: 'Documents', selected: true })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/sessions/5')
    expect(lues).toEqual([2])
    expect(pastille()).toBe('1')
    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull()
    // Déjà sur la fiche, sur un autre onglet : une notification ramène à Documents
    fireEvent.click(screen.getByRole('tab', { name: /Aperçu/ }))
    fireEvent.click(boutonCloche())
    fireEvent.click(screen.getByRole('button', { name: /demain à 09 h 00/ }))
    expect(await screen.findByRole('tab', { name: 'Documents', selected: true })).toBeTruthy()
    expect(pastille()).toBeNull()
  })

  it('SCRUM-273 : une alerte d’émargement s’affiche dans la cloche et ouvre sa feuille', async () => {
    const ALERTE = { id: 9, texte: 'Clôture automatique · 07/12 matin · Excel avancé · 1 absent', date: '2026-12-02T08:00:00+01:00',
      lue: false, session: 5, lien: '/sessions/5/emargement/12' }
    cloche = { non_lues: 2, notifications: [ALERTE, VEILLE] }
    const router = await afficher()
    await waitFor(() => expect(pastille()).toBe('2'))
    fireEvent.click(boutonCloche())
    fireEvent.click(screen.getByRole('button', { name: /Clôture automatique/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/5/emargement/12'))
    expect(lues).toEqual([9])
    // la page de la feuille a fini de se charger (son message), puis la pastille, mise à jour après la réponse du
    // serveur : on les attend, sinon le test dépend de la vitesse du poste
    expect(await screen.findByText('Feuille introuvable')).toBeTruthy()
    await waitFor(() => expect(pastille()).toBe('1'))
  })

  it('notification déjà lue : pas de point, rien à marquer ; aucune notification : message', async () => {
    cloche = { non_lues: 0, notifications: [{ ...VEILLE, lue: true }] }
    await afficher()
    fireEvent.click(boutonCloche())
    const ligne = await screen.findByRole('button', { name: /demain à 09 h 00/ })
    expect(within(ligne).queryByLabelText('Non lue')).toBeNull()
    expect(pastille()).toBeNull()
    fireEvent.click(ligne)
    expect(await screen.findByRole('tab', { name: 'Documents', selected: true })).toBeTruthy()
    expect(lues).toEqual([])
  })

  it('serveur indisponible : la cloche garde les dernières notifications ; plus de 99 : « 99+ »', async () => {
    cloche = { non_lues: 120, notifications: [VEILLE] }
    await afficher()
    await waitFor(() => expect(pastille()).toBe('99+'))
    cloche = () => ok({ code: 'ERREUR' }, 500)
    await act(async () => { vi.advanceTimersByTime(RAFRAICHISSEMENT_MS) })
    expect(pastille()).toBe('99+')
  })
})
