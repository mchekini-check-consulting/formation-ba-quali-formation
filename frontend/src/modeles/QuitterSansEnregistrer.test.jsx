import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { ConfirmerQuitter } from '../components/ConfirmerQuitter'

// SCRUM-244 « Confirmer avant de quitter un document type non enregistré » (RG8, RG39, RG47) :
// fenêtre « Quitter sans enregistrer ? » sur « ← Retour », le fil d'Ariane, le menu et la fermeture de l'onglet
const VARIABLES = [{ code: 'apprenant_nom', libelle: 'Nom' }]
const ENREGISTRE = '<h1>CONVOCATION ENREGISTRÉE</h1><p>Bonjour {{apprenant_nom}}</p>'
const ORIGINE = { type: 'CONVOCATION', nom: 'Convocation', statut: 'ORIGINE', contenu: '<h1>CONVOCATION D’ORIGINE</h1>', variables: [] }
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function simulerBackend() {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/modeles/CONVOCATION/origine')) return ok(ORIGINE)
    if (url.endsWith('/modeles/CONVOCATION/reinitialiser') && options.method === 'POST') return ok(ORIGINE)
    if (url.endsWith('/modeles/CONVOCATION') && options.method === 'PUT') {
      return ok({ type: 'CONVOCATION', nom: 'Convocation', statut: 'PERSONNALISE', contenu: JSON.parse(options.body).contenu,
        variables: VARIABLES, formations_avec_leur_modele: [] })
    }
    if (url.endsWith('/modeles/convocation')) {
      return ok({ type: 'CONVOCATION', nom: 'Convocation', statut: 'PERSONNALISE', contenu: ENREGISTRE, variables: VARIABLES })
    }
    if (url.endsWith('/modeles/')) return ok({ modeles: [] })
    if (url.endsWith('/bibliotheque/')) return ok({ formations: [] })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const ecritures = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => ['PUT', 'POST'].includes(o?.method))

beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrir() {
  const fetchMock = simulerBackend()
  const router = createMemoryRouter(routes, { initialEntries: ['/bibliotheque/documents-types/convocation'] })
  render(<RouterProvider router={router} />)
  const document = await screen.findByRole('textbox', { name: 'Convocation' })
  return { fetchMock, router, document }
}
const modifier = (document) => act(() => { document.editor.commands.insertContent(' AJOUT') })
const retour = () => fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
const fenetreQuitter = () => screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' })
const pasDeFenetre = () => expect(screen.queryByRole('dialog', { name: 'Quitter sans enregistrer ?' })).toBeNull()

describe('Quitter sans enregistrer (SCRUM-244)', () => {
  it('CA1 : ouvert sans modification, « ← Retour » revient à la liste sans fenêtre', async () => {
    const { router } = await ouvrir()
    retour()
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/documents-types'))
    pasDeFenetre()
  })

  it('CA2 : texte modifié, « ← Retour » ouvre « Quitter sans enregistrer ? » (maquette SCRUM-244-1)', async () => {
    const { router, document } = await ouvrir()
    modifier(document)
    retour()
    const fenetre = await fenetreQuitter()
    expect(within(fenetre).getByText('Vos modifications du document seront perdues.')).toBeTruthy()
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent)).toEqual(['Continuer', 'Quitter sans enregistrer'])
    expect(within(fenetre).getByRole('button', { name: 'Quitter sans enregistrer' }).className).toContain('btn-danger')
    expect(router.state.location.pathname).toBe('/bibliotheque/documents-types/convocation')
  })

  it('CA3 : « Continuer » reste dans l’éditeur avec les modifications', async () => {
    const { fetchMock, router, document } = await ouvrir()
    modifier(document)
    retour()
    fireEvent.click(within(await fenetreQuitter()).getByRole('button', { name: 'Continuer' }))
    await waitFor(pasDeFenetre)
    expect(router.state.location.pathname).toBe('/bibliotheque/documents-types/convocation')
    expect(screen.getByRole('textbox', { name: 'Convocation' }).textContent).toContain('AJOUT')
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('CA4 : « Quitter sans enregistrer » : rien n’est envoyé, le document rouvert est la dernière version enregistrée', async () => {
    const { fetchMock, router, document } = await ouvrir()
    modifier(document)
    retour()
    fireEvent.click(within(await fenetreQuitter()).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/documents-types'))
    expect(ecritures(fetchMock)).toHaveLength(0)
    await act(() => router.navigate('/bibliotheque/documents-types/convocation'))
    const rouvert = await screen.findByRole('textbox', { name: 'Convocation' })
    expect(rouvert.textContent).toContain('CONVOCATION ENREGISTRÉE')
    expect(rouvert.textContent).not.toContain('AJOUT')
  })

  it('CA5 : modifié puis enregistré, « ← Retour » revient à la liste sans fenêtre', async () => {
    const { router, document } = await ouvrir()
    modifier(document)
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Document type enregistré.')).toBeTruthy()
    retour()
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/documents-types'))
    pasDeFenetre()
  })

  it('après « Rétablir le modèle d’origine » (déjà confirmé), « ← Retour » quitte sans fenêtre', async () => {
    const { router, document } = await ouvrir()
    modifier(document)
    fireEvent.click(screen.getByRole('button', { name: 'Voir le modèle d’origine' }))
    const origine = await screen.findByRole('dialog', { name: /Modèle d’origine/ })
    await within(origine).findByRole('article')
    fireEvent.click(within(origine).getByRole('button', { name: 'Rétablir le modèle d’origine' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    retour()
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/documents-types'))
    pasDeFenetre()
  })

  it('fil d’Ariane et menu de gauche : même fenêtre (décision BA du 30/11/2026)', async () => {
    const { router, document } = await ouvrir()
    modifier(document)
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Fil d\'Ariane' })).getByRole('link', { name: 'Bibliothèque' }))
    fireEvent.click(within(await fenetreQuitter()).getByRole('button', { name: 'Continuer' }))
    await waitFor(pasDeFenetre)
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Menu principal' })).getByRole('link', { name: 'Formations' }))
    fireEvent.click(within(await fenetreQuitter()).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
  })

  it('fermeture de l’onglet : bloquée seulement s’il y a des modifications non enregistrées', async () => {
    const { document } = await ouvrir()
    const fermer = () => {
      const evenement = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(evenement)
      return evenement.defaultPrevented
    }
    expect(fermer()).toBe(false)
    modifier(document)
    await waitFor(() => expect(fermer()).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await screen.findByText('Document type enregistré.')
    await waitFor(() => expect(fermer()).toBe(false))
  })
})

describe('ConfirmerQuitter : composant réutilisable', () => {
  it('Échap ou clic sur le fond valent « Continuer »', () => {
    const onContinuer = vi.fn()
    const onQuitter = vi.fn()
    render(<ConfirmerQuitter texte="Le questionnaire ne sera pas créé." onContinuer={onContinuer} onQuitter={onQuitter} />)
    expect(screen.getByRole('dialog', { name: 'Quitter sans enregistrer ?' }).textContent).toContain('Le questionnaire ne sera pas créé.')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onContinuer).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(document.querySelector('.overlay'))
    expect(onContinuer).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Quitter sans enregistrer' }))
    expect(onQuitter).toHaveBeenCalledTimes(1)
  })
})
