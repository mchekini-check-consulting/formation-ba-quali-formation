import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { creerSession, modifierSession } from '../sessions/serviceApi'
import { OngletEmargement } from './OngletEmargement'

// SCRUM-271 (2/2, RG-E23 à RG-E25) : « Voir la feuille » (PDF figé) et « Preuves » sur une feuille clôturée de l'onglet
// Émargement, présences sur la fiche de l'apprenant, case « Cofinancée FSE+ » de la session. API simulée.
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const pdf = () => ({ ok: true, status: 200, blob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) })
const feuille = (id, statut, autres = {}) => ({
  id, date: '2026-12-07', periode: id % 2 ? 'MATIN' : 'APRES_MIDI', periode_libelle: id % 2 ? 'Matin' : 'Après-midi',
  heure_debut: '9h00', heure_fin: '12h30', statut, statut_libelle: statut, attendus: 2, signes: 1, formateur: 'Nadia Benali',
  ...autres,
})

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:feuille')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function simuler(routes) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    for (const [motif, reponse] of routes) if (motif.test(url)) return reponse(url, options)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
function onglet() {
  render(<MemoryRouter><OngletEmargement session={{ id: 5 }} /></MemoryRouter>)
}

describe('Feuille clôturée : PDF et preuves (SCRUM-271 2/2)', () => {
  it('CA6, RG-E25 : « Voir la feuille » affiche le PDF figé dans une fenêtre', async () => {
    const fetchMock = simuler([
      [/\/feuille\.pdf$/, () => pdf()],
      [/\/emargement\/$/, () => ok({ aujourd_hui: '2026-12-08', feuilles: [feuille(1, 'CLOTUREE')] })],
    ])
    onglet()
    fireEvent.click(await screen.findByRole('tab', { name: /Passées/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Voir la feuille' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Feuille d’émargement · 07/12/2026 Matin' })
    const cadre = await within(fenetre).findByTitle('Feuille d’émargement · 07/12/2026 Matin')
    expect(cadre.getAttribute('src')).toBe('blob:feuille')
    const [url, options] = fetchMock.mock.calls.find(([u]) => u.endsWith('feuille.pdf'))
    expect((url.match(/\/sessions\/5\/emargement\/1\/feuille\.pdf$/) || []).length).toBe(1)
    expect(options.credentials).toBe('include')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('CA8 : « Preuves » télécharge le fichier de preuves ; un refus affiche son message', async () => {
    let reponse = pdf()
    const fetchMock = simuler([
      [/\/preuves\.pdf$/, () => reponse],
      [/\/emargement\/$/, () => ok({ aujourd_hui: '2026-12-08', feuilles: [feuille(1, 'CLOTUREE')] })],
    ])
    const clics = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    onglet()
    fireEvent.click(await screen.findByRole('tab', { name: /Passées/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Preuves' }))
    await waitFor(() => expect(clics).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/sessions/5/emargement/1/preuves.pdf'))).toBe(true)
    reponse = ok({ code: 'PDF_IMPOSSIBLE', detail: 'Le fichier n’a pas pu être produit. Réessayez dans une minute.' }, 503)
    fireEvent.click(screen.getByRole('button', { name: 'Preuves' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Le fichier n’a pas pu être produit. Réessayez dans une minute.')
    clics.mockRestore()
  })

  it('pas de PDF ni de preuves sur une feuille en cours ou non émargée ; « Détail » garde la feuille', async () => {
    simuler([[/\/emargement\/$/, () => ok({ aujourd_hui: '2026-12-07', feuilles: [
      feuille(1, 'EN_COURS'), feuille(2, 'CLOTUREE'), feuille(3, 'NON_EMARGEE', { date: '2026-12-04' })] })]])
    onglet()
    const matin = await screen.findByRole('article', { name: /^Matin/ })
    // En cours : la feuille en consultation et le QR code, comme avant ; pas encore de preuves
    expect(within(matin).getAllByRole('button').map((b) => b.textContent)).toEqual(['Voir la feuille', 'QR code'])
    const apresMidi = screen.getByRole('article', { name: /^Après-midi/ })
    expect(within(apresMidi).getAllByRole('button').map((b) => b.textContent)).toEqual(['Voir la feuille', 'Preuves', 'Détail'])
  })
})

describe('Présences sur la fiche de l’apprenant (SCRUM-271 2/2, CA9)', () => {
  it('« Présences » ouvre ses demi-journées avec leur statut', async () => {
    const fetchMock = simuler([
      [/\/apprenants\/7\/presences$/, () => ok({ apprenant: { id: 7, nom: 'Camille Martin' }, presences: [
        { feuille_id: 2, date: '2026-12-07', periode_libelle: 'Après-midi', formation: 'Excel', statut: 'NON_EMARGEE', statut_libelle: 'Non émargée' },
        { feuille_id: 1, date: '2026-12-07', periode_libelle: 'Matin', formation: 'Excel', statut: 'PARTI', statut_libelle: 'Présent',
          retard: false, signe_a: '9h04', depart_libelle: 'Parti à 11 h 30' },
      ] })],
      [/\/apprenants\/$/, () => ok([{ id: 7, prenom: 'Camille', nom: 'Martin', email: 'c@exemple.fr', telephone: '', statut: 'PARTICULIER',
        entreprise: '', poste: '', nombre_sessions: 1 }])],
      [/\/formateurs\/$/, () => ok([])],
    ])
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parties-prenantes'] })} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Présences de Camille Martin' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Présences de Camille Martin' })
    const lignes = await within(fenetre).findAllByRole('row')
    expect(lignes.slice(1).map((l) => l.textContent)).toEqual([
      '07/12/2026 · Après-midiExcelNon émargée', '07/12/2026 · MatinExcelPrésent · 9 h 04Parti à 11 h 30'])
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/apprenants/7/presences'))).toBe(true)
  })
})

describe('Case « Cofinancée FSE+ » de la session (SCRUM-271 2/2)', () => {
  it('envoyée à la création et à la modification', async () => {
    const fetchMock = simuler([[/\/sessions\//, () => ok({ id: 5 })]])
    const s = { formation: '2', debut: '2026-12-07', fin: '2026-12-08', duree: '14', modalite: 'PRESENTIEL', lieu: 'Lyon', lien: '',
      places: '8', fse: true }
    await creerSession(s, [1], [2])
    await modifierSession(5, { ...s, fse: false })
    const corps = fetchMock.mock.calls.filter(([, o]) => o?.body).map(([, o]) => JSON.parse(o.body).cofinancee_fse)
    expect(corps).toEqual([true, false])
  })
})
