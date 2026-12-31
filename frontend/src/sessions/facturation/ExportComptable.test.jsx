import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../../App'
import { ToastProvider } from '../../components/Toast'
import { OngletFacturation } from './OngletFacturation'
import { erreurDatesExport, nomExport, periodeExport } from './serviceFacturationSession'

// SCRUM-302 « Exporter les factures et les paiements pour le comptable » : fenêtre « Exporter pour le comptable »
// (onglet Facturation d'une session, Paramètres › Facturation) ; GET /organisme/export-comptable/ simulé
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const ONGLET = { affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: true,
  a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
  en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures: [] }
const FACTURATION = { forme_juridique: '', capital_social: '', rcs: '', tva_intracommunautaire: '', iban: '', bic: '', exonere_tva: true,
  affichage_montants: 'TTC', delai_paiement: '30', indemnite_recouvrement: '40.00', penalites_retard: '', regime_tva: '', complet: false, siren: '123456789' }
const SESSION = { id: 5, formation_intitule: 'DevOps', date_debut: '2026-12-08', date_fin: '2026-12-10' }

const fichier = (nom) => ({ ok: true, status: 200, headers: { get: (h) => (h === 'Content-Disposition' ? `attachment; filename="${nom}"` : null) },
  blob: async () => new Blob(['x']) })

function simuler({ role = 'GESTIONNAIRE', exporter = () => fichier('export-comptable-DevOps-2026-12.xlsx') } = {}) {
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role })
    if (url.includes('/organisme/export-comptable/')) return exporter(url)
    if (url.endsWith('/organisme/facturation/')) return ok(FACTURATION)
    if (url.includes('/facturation/')) return ok(ONGLET)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }))
  return fetchMock
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 15, 10)) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

async function ouvrirDepuisLOnglet(options) {
  const fetchMock = simuler(options)
  render(<ToastProvider><OngletFacturation session={SESSION} /></ToastProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Exporter' }))
  return { fetchMock, fenetre: await screen.findByRole('dialog', { name: 'Exporter pour le comptable' }) }
}
const appelExport = (fetchMock) => new URL(fetchMock.mock.calls.find(([u]) => u.includes('export-comptable'))[0], 'http://ecran.test')

describe('fenêtre « Exporter pour le comptable » (SCRUM-302)', () => {
  it('depuis la session : « Cette session », « Ce mois-ci » et Excel par défaut, contenu de l’export', async () => {
    const { fenetre } = await ouvrirDepuisLOnglet()
    expect(within(fenetre).getByText('Vos factures, avoirs et paiements, à transmettre à votre comptable.')).toBeTruthy()
    expect(fenetre.querySelector('.fa-perimetre').textContent).toBe('Cette session : DevOps · 08/12/2026 – 10/12/2026')
    expect(within(fenetre).getByRole('button', { name: 'Ce mois-ci' }).getAttribute('aria-pressed')).toBe('true')
    expect([within(fenetre).getByLabelText('Du').value, within(fenetre).getByLabelText('Au').value]).toEqual(['2026-12-01', '2026-12-31'])
    expect(within(fenetre).getByRole('radio', { name: /Excel \(\.xlsx\)/ }).checked).toBe(true)
    expect(within(fenetre).getByText('2 fichiers dans un .zip, séparateur « ; »')).toBeTruthy()
    expect(fenetre.querySelector('.fa-contenu-export').textContent).toBe('Factures et avoirs : n°, type, date, client, SIREN, session, '
      + 'formation, HT, TVA, TTC, statut, facture liée.Paiements : date, n° de facture, client, montant, moyen, référence.'
      + 'Les brouillons ne sont pas exportés.')
  })

  it('« Mois dernier » remplit les dates ; modifier une date désélectionne le raccourci ; CSV : appel et toast', async () => {
    const { fenetre, fetchMock } = await ouvrirDepuisLOnglet({ exporter: () => fichier('export-comptable-DevOps-2026-11.zip') })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Mois dernier' }))
    expect([within(fenetre).getByLabelText('Du').value, within(fenetre).getByLabelText('Au').value]).toEqual(['2026-11-01', '2026-11-30'])
    fireEvent.change(within(fenetre).getByLabelText('Au'), { target: { value: '2026-11-29' } })
    expect(within(fenetre).getByRole('button', { name: 'Mois dernier' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(within(fenetre).getByRole('radio', { name: /CSV/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    expect(await screen.findByText('Export téléchargé : export-comptable-DevOps-2026-11.zip')).toBeTruthy()
    const appel = appelExport(fetchMock)
    expect(Object.fromEntries(appel.searchParams)).toEqual({ du: '2026-11-01', au: '2026-11-29', format: 'csv', session: '5' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('date de fin avant le début : champ Au en orange, aucun appel ; erreur du serveur affichée', async () => {
    const { fenetre, fetchMock } = await ouvrirDepuisLOnglet({ exporter: () => ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404) })
    fireEvent.change(within(fenetre).getByLabelText('Au'), { target: { value: '2026-11-01' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    const au = within(fenetre).getByLabelText('Au')
    expect(au.className).toContain('fa-err')
    expect(document.getElementById(au.getAttribute('aria-describedby')).textContent).toBe('La date de fin doit être après la date de début')
    expect(fetchMock.mock.calls.some(([u]) => u.includes('export-comptable'))).toBe(false)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Cette année' }))
    expect(au.className).not.toContain('fa-err')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Session introuvable')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('pas de bouton « Exporter » pour un compte qui n’est pas gestionnaire', async () => {
    simuler({ role: 'UTILISATEUR' })
    render(<ToastProvider><OngletFacturation session={SESSION} /></ToastProvider>)
    await screen.findByText('Aucune facture pour le moment · cliquez sur « Créer une facture »')
    expect(screen.queryByRole('button', { name: 'Exporter' })).toBeNull()
  })
})

describe('Paramètres › Facturation et recherche (SCRUM-302)', () => {
  it('carte « Export comptable » : « Toutes les sessions », téléchargement sans session', async () => {
    const fetchMock = simuler({ exporter: () => ({ ...fichier(''), headers: { get: () => null } }) })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/facturation'] })} />)
    const carte = await screen.findByRole('region', { name: 'Export comptable' })
    expect(within(carte).getByText('Factures, avoirs et paiements de toutes vos sessions, en Excel ou CSV.')).toBeTruthy()
    fireEvent.click(within(carte).getByRole('button', { name: 'Exporter' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Exporter pour le comptable' })
    expect(fenetre.querySelector('.fa-perimetre').textContent).toBe('Toutes les sessions')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    // sans nom lisible, le même nom que le serveur est calculé
    expect(await screen.findByText('Export téléchargé : export-comptable-2026-12.xlsx')).toBeTruthy()
    expect(appelExport(fetchMock).searchParams.has('session')).toBe(false)
  })

  it('la recherche « comptable » fait apparaître la tuile Facturation', async () => {
    simuler()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres'] })} />)
    await screen.findByRole('link', { name: /Facturation/ })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher un réglage' }), { target: { value: 'comptable' } })
    await waitFor(() => expect([...document.querySelectorAll('.par-tuile-titre')].map((t) => t.textContent)).toEqual(['Facturation']))
  })

  it('périodes, contrôle des dates et nom du fichier', () => {
    const jour = new Date(2026, 0, 10)
    expect(periodeExport('dernier', jour)).toEqual(['2025-12-01', '2025-12-31'])
    expect(periodeExport('annee', jour)).toEqual(['2026-01-01', '2026-12-31'])
    expect(erreurDatesExport('2026-12-01', '')).toBe('La date de fin doit être après la date de début')
    expect(erreurDatesExport('2026-12-01', '2026-12-01')).toBe('')
    expect(nomExport({ du: '2026-11-15', au: '2026-12-31', format: 'csv', session: 'Sécurité réseau' }))
      .toBe('export-comptable-Securitereseau-2026-11-15_2026-12-31.zip')
  })
})
