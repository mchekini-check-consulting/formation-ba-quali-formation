import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { creerSession, modifierSession } from '../sessions/serviceApi'
import { OngletEmargement } from './OngletEmargement'

// SCRUM-271 (2/2, RG-E23 à RG-E25) : « Feuille PDF » et « Preuves » sur une feuille clôturée de l'onglet Émargement :
// fenêtre plein écran à deux onglets (Feuille, Preuves) et « Télécharger » ; présences sur la fiche de l'apprenant, case « Cofinancée FSE+ » de la session. API simulée.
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
  render(<MemoryRouter><OngletEmargement session={{ id: 5, formation_intitule: 'Excel intermédiaire' }} /></MemoryRouter>)
}

describe('Feuille clôturée : PDF et preuves (SCRUM-271 2/2)', () => {
  const PREUVES = { signatures: 2, lignes: [
    { signataire: 'Nadia Benali', role: 'Formateur · ouverture', heure: '9 h 00', date: '07/12/2026', mode: 'Écran formateur',
      appareil: '—', adresse_ip: '—', formateur: true },
    { signataire: 'Inès Moreau', role: 'Apprenant · retard', heure: '10 h 12', date: '07/12/2026', mode: 'Lien personnel',
      appareil: 'iOS 17 · Safari', adresse_ip: '91.168.•••.12', formateur: false },
  ] }
  const routesFeuille = (autres = []) => [
    ...autres,
    [/\/feuille\.pdf$/, () => pdf()],
    [/\/preuves\.pdf$/, () => pdf()],
    [/\/preuves$/, () => ok(PREUVES)],
    [/\/emargement\/$/, () => ok({ aujourd_hui: '2026-12-08', feuilles: [feuille(1, 'CLOTUREE')] })],
  ]
  async function ouvrir(bouton) {
    onglet()
    fireEvent.click(await screen.findByRole('tab', { name: /Passées/ }))
    fireEvent.click(screen.getByRole('button', { name: bouton }))
    return screen.findByRole('dialog', { name: 'Excel intermédiaire · 07/12/2026 · matin' })
  }

  it('CA6, RG-E25 : « Feuille PDF » ouvre la fenêtre plein écran sur l’onglet Feuille (le PDF figé, page blanche)', async () => {
    const fetchMock = simuler(routesFeuille())
    const fenetre = await ouvrir('Feuille PDF')
    expect(fenetre.className).toBe('fv')
    expect(within(fenetre).getByRole('tab', { name: 'Feuille' }).getAttribute('aria-selected')).toBe('true')
    expect(within(fenetre).getByRole('tab', { name: 'Preuves' }).getAttribute('aria-selected')).toBe('false')
    const cadre = await within(fenetre).findByTitle('Excel intermédiaire · 07/12/2026 · matin')
    expect(cadre.getAttribute('src')).toBe('blob:feuille#toolbar=0&view=FitH')
    expect(cadre.parentElement.className).toBe('fv-page fv-page-pdf')
    const [url, options] = fetchMock.mock.calls.find(([u]) => u.endsWith('feuille.pdf'))
    expect(url).toMatch(/\/sessions\/5\/emargement\/1\/feuille\.pdf$/)
    expect(options.credentials).toBe('include')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('« Preuves » ouvre directement l’onglet Preuves : nombre, horodatage, tableau, adresse IP masquée', async () => {
    const fetchMock = simuler(routesFeuille())
    const fenetre = await ouvrir('Preuves')
    expect(within(fenetre).getByRole('tab', { name: 'Preuves' }).getAttribute('aria-selected')).toBe('true')
    expect((await within(fenetre).findByText('Horodatage du serveur')).parentElement.textContent)
      .toBe('2 signaturesHorodatage du serveurNon modifiable')
    expect(within(fenetre).getAllByRole('columnheader').map((c) => c.textContent))
      .toEqual(['Signataire', 'Heure', 'Mode', 'Appareil', 'Adresse IP'])
    expect(within(fenetre).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      'Nadia BenaliFormateur · ouverture9 h 0007/12/2026Écran formateur——',
      'Inès MoreauApprenant · retard10 h 1207/12/2026Lien personneliOS 17 · Safari91.168.•••.12',
    ])
    expect(within(fenetre).getByText(/^Preuves conservées au moins 3 ans/)).toBeTruthy()
    expect(fetchMock.mock.calls.some(([u]) => /\/sessions\/5\/emargement\/1\/preuves$/.test(u))).toBe(true)
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('preuves.pdf'))).toBe(false) // pas de fichier avant « Télécharger »
  })

  it('RG-E24 : « Télécharger » télécharge ce qui est affiché : la feuille PDF ou le fichier des preuves', async () => {
    const fetchMock = simuler(routesFeuille())
    const noms = []
    const clics = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function enregistre() { noms.push(this.download) })
    const fenetre = await ouvrir('Feuille PDF')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger la feuille PDF' }))
    await waitFor(() => expect(clics).toHaveBeenCalledTimes(1))
    fireEvent.click(within(fenetre).getByRole('tab', { name: 'Preuves' }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger les preuves' }))
    await waitFor(() => expect(clics).toHaveBeenCalledTimes(2))
    expect(noms).toEqual(['Feuille d’émargement - 07/12/2026 Matin.pdf', 'Preuves de signature - 07/12/2026 Matin.pdf'])
    expect(fetchMock.mock.calls.filter(([u]) => u.endsWith('preuves.pdf'))).toHaveLength(1)
    clics.mockRestore()
  })

  it('onglets au clavier (flèches) ; Échap ferme la fenêtre', async () => {
    simuler(routesFeuille())
    const fenetre = await ouvrir('Feuille PDF')
    const feuilleOnglet = within(fenetre).getByRole('tab', { name: 'Feuille' })
    expect(within(fenetre).getByRole('tablist').getAttribute('aria-label')).toBe('Feuille ou preuves')
    expect([feuilleOnglet.tabIndex, within(fenetre).getByRole('tab', { name: 'Preuves' }).tabIndex]).toEqual([0, -1])
    fireEvent.keyDown(feuilleOnglet, { key: 'ArrowRight' })
    const preuves = within(fenetre).getByRole('tab', { name: 'Preuves' })
    expect(preuves.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(preuves)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('un refus du serveur s’affiche dans la fenêtre', async () => {
    simuler(routesFeuille([[/\/preuves$/, () => ok({ code: 'PAS_CLOTUREE', detail: 'La feuille PDF et les preuves sont produites à la clôture de la demi-journée.' }, 409)]]))
    const fenetre = await ouvrir('Preuves')
    expect((await within(fenetre).findByRole('alert')).textContent)
      .toBe('La feuille PDF et les preuves sont produites à la clôture de la demi-journée.')
  })

  it('pas de PDF ni de preuves sur une feuille en cours ou non émargée ; « Détail » garde la feuille', async () => {
    simuler([[/\/emargement\/$/, () => ok({ aujourd_hui: '2026-12-07', feuilles: [
      feuille(1, 'EN_COURS'), feuille(2, 'CLOTUREE'), feuille(3, 'NON_EMARGEE', { date: '2026-12-04' })] })]])
    onglet()
    const matin = await screen.findByRole('article', { name: /^Matin/ })
    // En cours : la feuille en consultation et le QR code, comme avant ; pas encore de preuves
    expect(within(matin).getAllByRole('button').map((b) => b.textContent)).toEqual(['Voir la feuille', 'QR code'])
    const apresMidi = screen.getByRole('article', { name: /^Après-midi/ })
    expect(within(apresMidi).getAllByRole('button').map((b) => b.textContent)).toEqual(['Feuille PDF', 'Preuves', 'Détail'])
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
  it('envoyée à la modification ; plus à la création (SCRUM-294 : session créée non cofinancée)', async () => {
    const fetchMock = simuler([[/\/sessions\//, () => ok({ id: 5 })]])
    const s = { formation: '2', debut: '2026-12-07', fin: '2026-12-08', duree: '14', modalite: 'PRESENTIEL', lieu: 'Lyon', lien: '',
      places: '8', fse: true }
    await creerSession(s, [1], [2])
    await modifierSession(5, { ...s, fse: false })
    await modifierSession(5, s)
    const corps = fetchMock.mock.calls.filter(([, o]) => o?.body).map(([, o]) => JSON.parse(o.body).cofinancee_fse)
    expect(corps).toEqual([undefined, false, true])
  })
})
