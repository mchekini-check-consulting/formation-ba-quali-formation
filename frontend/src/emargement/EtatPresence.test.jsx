import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OngletApprenants } from '../sessions/OngletApprenants'
import { EtatPresence } from './EtatPresence'

// SCRUM-274 (RG-E33, CA4) : « État de présence ▾ » : téléchargement en PDF ou en Excel ; refus du serveur affiché ;
// bouton dans l'onglet Apprenants de la session. API simulée.
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const fichier = () => ({ ok: true, status: 200, blob: async () => new Blob(['x']) })
let clics

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:etat')
  URL.revokeObjectURL = vi.fn()
  clics = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); clics.mockRestore() })

describe('État de présence (SCRUM-274)', () => {
  it('CA4 : PDF ou Excel, téléchargé avec le cookie de connexion', async () => {
    const fetchMock = vi.fn(async () => fichier())
    vi.stubGlobal('fetch', fetchMock)
    render(<EtatPresence sessionId={5} />)
    for (const [choix, suffixe] of [['PDF', 'pdf'], ['Excel', 'xlsx']]) {
      fireEvent.click(screen.getByRole('button', { name: 'État de présence ▾' }))
      fireEvent.click(within(screen.getByRole('menu', { name: 'État de présence' })).getByRole('menuitem', { name: choix }))
      await waitFor(() => expect(fetchMock.mock.calls.at(-1)[0]).toMatch(new RegExp(`/sessions/5/etat-presence\\.${suffixe}$`)))
      expect(fetchMock.mock.calls.at(-1)[1].credentials).toBe('include')
    }
    await waitFor(() => expect(clics).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('un refus du serveur s’affiche', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404)))
    render(<EtatPresence sessionId={5} />)
    fireEvent.click(screen.getByRole('button', { name: 'État de présence ▾' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Session introuvable')
  })

  // Maquette M1 (choix de la BA du 13/12/2026) : rien à droite du titre de l'onglet Apprenants ; le composant est gardé
  it('le bouton n’est plus dans l’onglet Apprenants de la session (maquette M1)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.endsWith('/sessions/5/apprenants/')
      ? ok({ nombre_places: 8, apprenants: [] }) : ok([]))))
    render(<OngletApprenants sessionId={5} titreSession="Excel" onModifie={() => {}} />)
    await screen.findByRole('heading', { level: 2, name: /Apprenants/ })
    expect(screen.queryByRole('button', { name: 'État de présence ▾' })).toBeNull()
    // Maquette M1 : plus de bouton « Ajouter des apprenants » dans l'onglet (panneau gardé, affiché avec ajoutPossible)
    expect(screen.queryByRole('button', { name: /Ajouter des apprenants/ })).toBeNull()
  })
})
