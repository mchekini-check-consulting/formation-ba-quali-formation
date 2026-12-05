import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { StatutApprenant } from './SuiviApprenant'
import { INTERVALLE_SUIVI_MS } from './useSuiviDirect'

// SCRUM-270 (RG-E15 à RG-E18, RG-E29) : suivi en direct (toutes les 5 secondes, onglet visible, feuille en cours),
// pastilles Présent / Retard · arrivé à… / Parti à…, fenêtre « Départ », aucun bouton pour marquer présent.
// API et horloge simulées.
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const attente = (id, nom) => ({ id, nom, signature: null, sans_email: false, lien_envoye: false, statut: 'EN_ATTENTE',
  statut_libelle: 'En attente', depart: null, depart_libelle: '' })
const present = (id, nom, autres = {}) => ({ ...attente(id, nom), signature: 'data:image/png;base64,S', signe_a: '9h04',
  statut: 'PRESENT', statut_libelle: 'Présent', retard: false, heures_depart: ['09:15', '09:30', '12:15'], ...autres })
const FEUILLE = (apprenants, autres = {}) => ({
  id: 4, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30',
  lieu: 'En salle · Lyon', formateur: 'Nadia Benali', remplacant: false, statut: 'EN_COURS', statut_libelle: 'En cours',
  attendus: apprenants.length, signes: apprenants.filter((a) => a.signature).length, formation: 'Excel intermédiaire',
  date_libelle: '07/12/2026', session_id: 5, horaires_modifies: false, organisme: { nom: 'Centre', nda: '', adresse: '' },
  signature_formateur: null, modifications: [], modifiable: { apprenants: true }, apprenants, ...autres,
})
const suivi = (apprenants) => ({ id: 4, statut: 'EN_COURS', statut_libelle: 'En cours', attendus: apprenants.length,
  signes: apprenants.filter((a) => a.signature).length, apprenants })

function simuler(routes) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    for (const [motif, reponse] of routes) if (motif.test(url)) return reponse(url, options)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const appels = (fetchMock, motif) => fetchMock.mock.calls.filter(([u]) => motif.test(u))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function afficher(adresse) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}
const attendre = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const visibilite = (etat) => {
  Object.defineProperty(document, 'visibilityState', { value: etat, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('Suivi en direct (SCRUM-270, RG-E29)', () => {
  it('CA1 : sur l’écran du formateur, « x/y signés » et statuts changent sans recharger la page', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    let reponse = suivi([attente(1, 'Paul Garnier'), attente(2, 'Inès Moreau')])
    const fetchMock = simuler([
      [/\/suivi$/, () => ok(reponse)],
      [/\/qr$/, () => ok({ jeton: 'qr', renouveler_dans: 5, fin: '12h30', signature_possible: true })],
      [/\/feuilles\/4\/$/, () => ok(FEUILLE([attente(1, 'Paul Garnier'), attente(2, 'Inès Moreau')]))],
    ])
    await afficher('/emargement/formateur/lien-f/4')
    expect(screen.getByText('0/2')).toBeTruthy()
    reponse = suivi([present(1, 'Paul Garnier'), attente(2, 'Inès Moreau', {})])
    await attendre(INTERVALLE_SUIVI_MS)
    expect(screen.getByText('1/2')).toBeTruthy()
    expect(screen.getByText('Présent · 9 h 04')).toBeTruthy()
    expect(appels(fetchMock, /\/emargement\/formateur\/lien-f\/feuilles\/4\/suivi$/)).toHaveLength(1)
  })

  it('arrêt quand l’onglet est caché, reprise quand il revient ; rien si la feuille n’est pas en cours', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const fetchMock = simuler([
      [/\/suivi$/, () => ok(suivi([attente(1, 'Paul Garnier')]))],
      [/\/emargement\/4\/$/, () => ok(FEUILLE([attente(1, 'Paul Garnier')]))],
    ])
    await afficher('/sessions/5/emargement/4')
    await attendre(INTERVALLE_SUIVI_MS)
    expect(appels(fetchMock, /\/sessions\/5\/emargement\/4\/suivi$/)).toHaveLength(1)
    visibilite('hidden')
    await attendre(INTERVALLE_SUIVI_MS * 3)
    expect(appels(fetchMock, /\/suivi$/)).toHaveLength(1)
    visibilite('visible') // rafraîchi aussitôt, puis toutes les 5 secondes
    await attendre(0)
    expect(appels(fetchMock, /\/suivi$/)).toHaveLength(2)
    cleanup()
    const autre = simuler([[/\/emargement\/4\/$/, () => ok(FEUILLE([attente(1, 'Paul Garnier')], { statut: 'CLOTUREE' }))]])
    await afficher('/sessions/5/emargement/4')
    await attendre(INTERVALLE_SUIVI_MS * 2)
    expect(appels(autre, /\/suivi$/)).toHaveLength(0)
  })
})

describe('Statuts et départ (SCRUM-270)', () => {
  it('CA2 : pastilles Présent, Retard · arrivé à…, Parti à…, En attente', () => {
    render(<>
      <StatutApprenant apprenant={present(1, 'Paul')} />
      <StatutApprenant apprenant={present(2, 'Inès', { statut: 'RETARD', statut_libelle: 'Retard · arrivé à 10 h 12', retard: true })} />
      <StatutApprenant apprenant={present(3, 'Léa', { statut: 'PARTI', depart: '11h30', depart_libelle: 'Parti à 11 h 30' })} />
      <StatutApprenant apprenant={attente(4, 'Tom')} />
    </>)
    expect(screen.getAllByText('Présent · 9 h 04')[0].className).toContain('em-p-ok')
    expect(screen.getByText('Retard · arrivé à 10 h 12').className).toContain('em-p-attention')
    expect(screen.getByText('Parti à 11 h 30').className).toContain('em-p-info')
    expect(screen.getAllByText('Présent · 9 h 04')).toHaveLength(2) // Léa : arrivée à l'heure, puis partie
    expect(screen.getByText('En attente').className).toContain('em-p-gris')
  })

  it('CA3 : « Départ » seulement pour qui a signé ; quarts d’heure proposés ; l’heure part au serveur', async () => {
    let envoye
    const fetchMock = simuler([
      [/\/apprenants\/1\/depart$/, (u, o) => {
        envoye = JSON.parse(o.body)
        return ok({ ...FEUILLE([present(1, 'Paul Garnier', { statut: 'PARTI', depart: '9h30', depart_libelle: 'Parti à 9 h 30' }),
          attente(2, 'Inès Moreau')]), message: 'Paul Garnier : parti à 9 h 30.' })
      }],
      [/\/suivi$/, () => ok(suivi([]))],
      [/\/emargement\/4\/$/, () => ok(FEUILLE([present(1, 'Paul Garnier'), attente(2, 'Inès Moreau')]))],
    ])
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5/emargement/4'] })} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Départ de Paul Garnier' }))
    expect(screen.queryByRole('button', { name: 'Départ de Inès Moreau' })).toBeNull()
    const fenetre = screen.getByRole('dialog', { name: 'Départ de Paul Garnier' })
    const choix = within(fenetre).getByLabelText('Heure de départ')
    expect([...choix.options].map((o) => o.textContent)).toEqual(['9 h 15', '9 h 30', '12 h 15'])
    fireEvent.change(choix, { target: { value: '09:30' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Paul Garnier : parti à 9 h 30.')).toBeTruthy()
    expect(envoye).toEqual({ heure: '09:30' })
    expect(screen.getByText('Parti à 9 h 30')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Modifier le départ de Paul Garnier' })).toBeTruthy()
    expect(appels(fetchMock, /\/depart$/)[0][1].method).toBe('PUT')
  })

  it('CA3 : « Retirer le départ » envoie null ; un refus du serveur reste dans la fenêtre', async () => {
    const bodies = []
    simuler([
      [/\/apprenants\/1\/depart$/, (u, o) => {
        bodies.push(JSON.parse(o.body))
        return bodies.length === 1
          ? ok({ code: 'HEURE_INVALIDE', detail: 'L’heure de départ doit être après son arrivée (9 h 04) et avant la fin (12 h 30).' }, 400)
          : ok({ ...FEUILLE([present(1, 'Paul Garnier')]), message: 'Départ de Paul Garnier retiré.' })
      }],
      [/\/suivi$/, () => ok(suivi([]))],
      [/\/emargement\/4\/$/, () => ok(FEUILLE([present(1, 'Paul Garnier', { statut: 'PARTI', depart: '9h30', depart_libelle: 'Parti à 9 h 30' })]))],
    ])
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5/emargement/4'] })} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le départ de Paul Garnier' }))
    const fenetre = screen.getByRole('dialog', { name: 'Départ de Paul Garnier' })
    expect(within(fenetre).getByLabelText('Heure de départ').value).toBe('09:30')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toMatch(/après son arrivée/)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Retirer le départ' }))
    expect(await screen.findByText('Départ de Paul Garnier retiré.')).toBeTruthy()
    expect(bodies).toEqual([{ heure: '09:30' }, { heure: null }])
  })

  it('CA4 : aucun bouton pour marquer un apprenant présent ni signer pour lui', async () => {
    simuler([
      [/\/suivi$/, () => ok(suivi([]))],
      [/\/qr$/, () => ok({ jeton: 'qr', renouveler_dans: 5, fin: '12h30', signature_possible: true })],
      [/\/emargement\/4\/$/, () => ok(FEUILLE([attente(1, 'Paul Garnier'), present(2, 'Inès Moreau')]))],
      [/\/feuilles\/4\/$/, () => ok(FEUILLE([attente(1, 'Paul Garnier'), present(2, 'Inès Moreau')]))],
    ])
    for (const adresse of ['/sessions/5/emargement/4', '/emargement/formateur/lien-f/4']) {
      render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
      await screen.findAllByText('Paul Garnier')
      const libelles = screen.getAllByRole('button').map((b) => `${b.textContent} ${b.getAttribute('aria-label') || ''}`)
      expect(libelles.filter((l) => /présent|signer pour|marquer/i.test(l))).toEqual([])
      cleanup()
    }
  })
})
