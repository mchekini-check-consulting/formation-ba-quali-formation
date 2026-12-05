import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// Évolution SCRUM-249 / SCRUM-262 : carte « Signature électronique » sur un modèle de la formation (dossier de la
// formation dans la Bibliothèque) ; la signature part avec « Enregistrer » du modèle de la formation (PUT ou POST
// /formations/<id>/modeles/<type>/), jamais avec le document type. API simulée.
const FORMATION = { id: 7, intitule: 'Excel avancé' }
const CONTENU = '<h1>CONTRAT DE FORMATION PROFESSIONNELLE</h1><p>Entre {{org_nom}} et {{apprenant_nom}}.</p>'
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const modeleFormation = (type, nom, signature = null) => ({ id: 3, formation: FORMATION, type, origine: 'COPIE', nom,
  statut: 'FORMATION', contenu: CONTENU, variables: [], signature, identique_generique: true, nom_fichier_importe: null })

function simulerBackend({ type = 'CONTRAT', nom = 'Contrat de formation', signature = null } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/yousign/')) return ok({ connecte: true, environnement: 'Sandbox' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith(`/modeles/${type.toLowerCase()}/formations`)) return ok({ disponibles: [FORMATION], deja_crees: [] })
    if (options.method === 'PUT' || options.method === 'POST') {
      const corps = JSON.parse(options.body)
      return ok({ ...modeleFormation(type, nom), contenu: corps.contenu, signature: corps.signature ?? null })
    }
    if (url.endsWith(`/formations/7/modeles/${type.toLowerCase()}/`)) return ok(modeleFormation(type, nom, signature))
    if (url.endsWith(`/modeles/${type.toLowerCase()}`)) {
      return ok({ type, nom, statut: 'PERSONNALISE', contenu: CONTENU, variables: [], signature, signable: true })
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

async function ouvrir(adresse, nom = 'Contrat de formation') {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
  return screen.findByRole('textbox', { name: nom })
}
const carte = () => screen.getByRole('region', { name: 'Signature électronique' })
const deplier = () => {
  const bascule = screen.getByRole('button', { name: /^Signature électronique/ })
  if (bascule.getAttribute('aria-expanded') === 'false') fireEvent.click(bascule)
}
const envois = (fetchMock, methode) => fetchMock.mock.calls.filter(([, o]) => o?.method === methode)

describe('Signature électronique sur un modèle de la formation', () => {
  it('la carte est sur le contrat du dossier ; « Enregistrer » envoie la signature au modèle de la formation', async () => {
    const fetchMock = simulerBackend()
    const document = await ouvrir('/bibliotheque/formations/7/contrat')
    deplier()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    expect(document.querySelector('.doc-sigz')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(envois(fetchMock, 'PUT')).toHaveLength(1))
    const [url, options] = envois(fetchMock, 'PUT')[0]
    // Le modèle de la formation, jamais le document type
    expect(url).toMatch(/\/formations\/7\/modeles\/CONTRAT\/$/)
    const corps = JSON.parse(options.body)
    expect(corps.signature).toEqual({ signataires: ['apprenant', 'organisme'], ordre: 'libre', verification: 'email',
      expiration_jours: 14, relance_jours: 3 })
    expect(corps.contenu).toContain('<div class="sigz" data-signataires="apprenant,organisme"')
    expect(await screen.findByText('Document enregistré pour la formation « Excel avancé ».')).toBeTruthy()
  })

  it('« Retirer la signature » puis « Enregistrer » : signature null', async () => {
    const fetchMock = simulerBackend({ signature: { signataires: ['apprenant', 'organisme'], ordre: 'libre',
      verification: 'email', expiration_jours: 14, relance_jours: 3 } })
    await ouvrir('/bibliotheque/formations/7/contrat')
    deplier()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Retirer la signature' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(envois(fetchMock, 'PUT')).toHaveLength(1))
    expect(JSON.parse(envois(fetchMock, 'PUT')[0][1].body).signature).toBeNull()
  })

  it('pas de carte sur le programme d’un dossier ; la signature n’est pas envoyée', async () => {
    const fetchMock = simulerBackend({ type: 'PROGRAMME', nom: 'Programme de la formation' })
    await ouvrir('/bibliotheque/formations/7/programme', 'Programme de la formation')
    expect(screen.queryByRole('region', { name: 'Signature électronique' })).toBeNull()
    expect(screen.queryByRole('button', { name: /pour signature/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(envois(fetchMock, 'PUT')).toHaveLength(1))
    expect(JSON.parse(envois(fetchMock, 'PUT')[0][1].body)).not.toHaveProperty('signature')
  })

  it('nouvelle copie pour une formation : la carte est là et la signature réglée part avec la copie', async () => {
    const fetchMock = simulerBackend({ type: 'CONVENTION', nom: 'Convention de formation' })
    await ouvrir('/bibliotheque/formations/7/convention/nouveau', 'Convention de formation')
    deplier()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(envois(fetchMock, 'POST')).toHaveLength(1))
    const [url, options] = envois(fetchMock, 'POST')[0]
    expect(url).toMatch(/\/formations\/7\/modeles\/CONVENTION\/$/)
    expect(JSON.parse(options.body).signature.signataires).toEqual(['entreprise', 'organisme'])
  })
})
