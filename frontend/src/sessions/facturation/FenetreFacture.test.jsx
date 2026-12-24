import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { FenetreFacture } from './FenetreFacture'
import { OngletFacturation } from './OngletFacturation'
import { titreFacture } from './serviceFacturationSession'

// SCRUM-289 « Facture PDF conforme » : fenêtre d'une facture ; GET /factures/<id>/ et /factures/<id>/pdf/ simulés
const RESUME = {
  id: 7, numero: null, type_client: 'ENTREPRISE', client_nom: 'Atelier Durand SARL', salaries: ['Léa Martin'],
  montant_ht: '1050.00', montant_ttc: '1050.00', reste_ttc: '1050.00', etat: 'CREEE', date_envoi: null, date_echeance: null,
  date_dernier_paiement: null, date_relance: null,
}
const DETAIL = { ...RESUME, statut: 'CREEE', total_tva: '0.00', lignes: [], apercu_html: '<!doctype html><html><body><p>FACTURE</p></body></html>' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json, blob: async () => new Blob(['%PDF']) })

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function simuler(detail = DETAIL, pdf = () => ok({})) {
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith(`/factures/${detail.id}/pdf/`)) return pdf()
    if (url.endsWith(`/factures/${detail.id}/`)) return ok(detail)
    return ok({ affichage_montants: 'TTC', exonere_tva: true, session_annulee: false, emargement_cloture: true,
      a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
      en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null },
      factures: [RESUME] })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrir(detail = DETAIL, pdf) {
  const fetchMock = simuler(detail, pdf)
  const onFermer = vi.fn()
  render(<ToastProvider><FenetreFacture facture={{ ...RESUME, ...detail }} onFermer={onFermer} /></ToastProvider>)
  const fenetre = screen.getByRole('dialog')
  await within(fenetre).findByTitle(/^Aperçu de la facture/)
  return { fenetre, fetchMock, onFermer }
}

describe('fenêtre d’une facture (SCRUM-289)', () => {
  it('brouillon : titre « Facture (brouillon) », pastille Créée, aperçu isolé dans une iframe', async () => {
    const { fenetre } = await ouvrir()
    expect(within(fenetre).getByRole('heading', { level: 2 }).textContent).toBe('Facture (brouillon)')
    expect(fenetre.getAttribute('aria-modal')).toBe('true')
    expect(fenetre.getAttribute('aria-labelledby')).toBe('fa-facture-titre')
    expect(fenetre.querySelector('.fa-etat-facture').textContent).toBe('Créée')
    expect(fenetre.querySelector('.fa-etat-facture').className).toContain('ardoise')
    const apercu = within(fenetre).getByTitle('Aperçu de la facture (brouillon)')
    expect(apercu.getAttribute('srcdoc')).toBe(DETAIL.apercu_html)
    expect(apercu.getAttribute('sandbox')).toBe('')
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent.trim())).toEqual(['', 'Télécharger'])
  })

  it('titre et pastille selon l’état', async () => {
    const cas = [['ENVOYEE', 'Envoyée', 'petrole'], ['EN_RETARD', 'En retard', 'rouge'], ['PAYEE_PARTIE', 'Payée en partie', 'petrole'],
      ['PAYEE', 'Payée', 'vert']]
    for (const [etat, libelle, couleur] of cas) {
      const { fenetre } = await ouvrir({ ...DETAIL, numero: 'FAC-2026-0041', etat })
      expect(within(fenetre).getByRole('heading', { level: 2 }).textContent).toBe('Facture FAC-2026-0041')
      expect(fenetre.querySelector('.fa-etat-facture').textContent).toBe(libelle)
      expect(fenetre.querySelector('.fa-etat-facture').className).toContain(couleur)
      cleanup()
    }
    expect(titreFacture({ numero: 'FAC-1' })).toBe('Facture FAC-1')
  })

  it('« Télécharger » lit le PDF de la facture et l’enregistre sous son nom', async () => {
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:facture'), revokeObjectURL: vi.fn() })
    const { fenetre, fetchMock } = await ouvrir({ ...DETAIL, numero: 'FAC-2026-0041' })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    await waitFor(() => expect(clic).toHaveBeenCalled())
    const appel = fetchMock.mock.calls.find(([u]) => u.endsWith('/pdf/'))
    expect(appel[0]).toMatch(/\/factures\/7\/pdf\/$/)
    expect(appel[1]).toEqual({ credentials: 'include' })
    expect(clic.mock.contexts[0].download).toBe('Facture FAC-2026-0041.pdf')
  })

  it('téléchargement impossible : message ; serveur injoignable : message', async () => {
    const { fenetre } = await ouvrir(DETAIL, () => ok({ code: 'FACTURE_INTROUVABLE', detail: 'Facture introuvable' }, 404))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    expect(await screen.findByText('Facture introuvable')).toBeTruthy()
    cleanup()
    const deux = await ouvrir(DETAIL, () => { throw new TypeError('réseau') })
    fireEvent.click(within(deux.fenetre).getByRole('button', { name: 'Télécharger' }))
    expect(await screen.findByText('Le serveur ne répond pas : vérifiez que le backend est lancé.')).toBeTruthy()
    cleanup()
    const trois = await ouvrir(DETAIL, () => ({ ok: false, status: 500, json: async () => { throw new Error('pas de JSON') } }))
    fireEvent.click(within(trois.fenetre).getByRole('button', { name: 'Télécharger' }))
    expect(await screen.findByText('La facture n’a pas pu être téléchargée. Réessayez.')).toBeTruthy()
  })

  it('fermeture par × et par Échap', async () => {
    const { fenetre, onFermer } = await ouvrir()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(onFermer).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onFermer).toHaveBeenCalledTimes(2)
  })

  it('lecture impossible : message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ code: 'FACTURE_INTROUVABLE', detail: 'Facture introuvable' }, 404)))
    render(<FenetreFacture facture={RESUME} onFermer={() => {}} />)
    expect(await screen.findByText(/Facture introuvable/)).toBeTruthy()
  })

  it('le bouton « Créée » de la liste ouvre la fenêtre ; × la ferme', async () => {
    simuler()
    render(<OngletFacturation session={{ id: 5 }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Créée : ouvrir la facture de Atelier Durand SARL' }))
    const fenetre = await screen.findByRole('dialog')
    expect(await within(fenetre).findByTitle('Aperçu de la facture (brouillon)')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
