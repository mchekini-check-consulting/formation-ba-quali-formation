import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { dateDuTest, motifEchec, resultatDuTest } from './serviceYousign'

// SCRUM-248 « Connecter l'application à Yousign (sandbox) » : page Paramètres, carte « Signature électronique
// (Yousign) » ; GET /yousign/ et POST /yousign/test simulés
const CONNEXION = { connecte: true, environnement: 'Sandbox', adresse_api: 'https://api-sandbox.yousign.app/v3' }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ connexion = CONNEXION, test = { statut: 'REUSSI', motif: null, date: '2026-12-02T14:05:00Z' },
  lecture = null } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/yousign/test') && options.method === 'POST') return typeof test === 'function' ? test() : ok(test)
    if (url.endsWith('/yousign/')) return lecture || ok(connexion)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function afficher(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres'] })} />)
  const carte = await screen.findByRole('region', { name: 'Signature électronique (Yousign)' })
  await within(carte).findByText('Connexion')
  return { carte, fetchMock }
}
const valeur = (carte, terme) => within(carte).getByText(terme).nextElementSibling

describe('Paramètres : connexion à Yousign (SCRUM-248)', () => {
  it('la carte de la maquette : Connecté, Sandbox, adresse de l’API, sans webhook ni clé', async () => {
    const { carte } = await afficher()
    expect(screen.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeTruthy()
    expect(valeur(carte, 'Connexion').textContent).toBe('Connecté')
    expect(valeur(carte, 'Connexion').firstChild.className).toContain('par-ok')
    expect(valeur(carte, 'Environnement').textContent).toContain('Sandbox (test)')
    expect(valeur(carte, 'Clé API').textContent).toContain('YOUSIGN_API_KEY')
    expect(valeur(carte, 'Adresse de l’API').textContent).toBe('https://api-sandbox.yousign.app/v3')
    expect(within(carte).queryByText('Webhook')).toBeNull() // pas de webhook (décision métier)
    expect(valeur(carte, 'Dernier test').textContent).toBe('Pas encore testé')
  })

  it('CA4 : « Tester la connexion » réussi : le résultat et la date s’affichent', async () => {
    const { carte, fetchMock } = await afficher()
    fireEvent.click(within(carte).getByRole('button', { name: 'Tester la connexion' }))
    expect(await within(carte).findByText('02/12/2026 à 14:05 · réussi')).toBeTruthy()
    expect(within(carte).getByRole('status').textContent).toBe('02/12/2026 à 14:05 · réussi')
    expect(fetchMock.mock.calls.some(([u, o]) => u.endsWith('/yousign/test') && o.method === 'POST')).toBe(true)
  })

  it('CA4 : échec : le résultat, son motif et la date s’affichent, la connexion passe à « Non connecté »', async () => {
    const { carte } = await afficher({ test: { statut: 'ECHEC', motif: 'CLE_REFUSEE', date: '2026-12-02T09:30:00Z' } })
    fireEvent.click(within(carte).getByRole('button', { name: 'Tester la connexion' }))
    expect(await within(carte).findByText('02/12/2026 à 09:30 · échec : la clé API est refusée par Yousign.')).toBeTruthy()
    expect(valeur(carte, 'Connexion').textContent).toBe('Non connecté')
    expect(valeur(carte, 'Connexion').firstChild.className).toContain('par-ko')
  })

  it('CA2 : variable manquante : « Non connecté », adresse non renseignée', async () => {
    const { carte } = await afficher({ connexion: { ...CONNEXION, connecte: false, environnement: null, adresse_api: null } })
    expect(valeur(carte, 'Connexion').textContent).toBe('Non connecté')
    expect(valeur(carte, 'Adresse de l’API').textContent).toBe('Non renseignée')
  })

  it('adresse de production : « Production », sans la mention des données de test', async () => {
    const { carte } = await afficher({ connexion: { ...CONNEXION, environnement: 'Production', adresse_api: 'https://api.yousign.app/v3' } })
    expect(valeur(carte, 'Environnement').textContent).toBe('Production')
  })

  it('bouton désactivé pendant le test ; erreur du serveur affichée', async () => {
    let repondre
    const { carte } = await afficher({ test: () => new Promise((r) => { repondre = r }) })
    fireEvent.click(within(carte).getByRole('button', { name: 'Tester la connexion' }))
    const bouton = await within(carte).findByRole('button', { name: 'Test en cours…' })
    expect(bouton.disabled).toBe(true)
    repondre(ok({ code: 'NON_CONNECTE', detail: 'Vous n\'êtes pas connecté.' }, 401))
    expect(await within(carte).findByRole('alert')).toBeTruthy()
    expect(within(carte).getByRole('alert').textContent).toBe('Vous n\'êtes pas connecté.')
    expect(within(carte).getByRole('button', { name: 'Tester la connexion' }).disabled).toBe(false)
  })

  it('serveur injoignable au chargement : message clair', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      throw new TypeError('réseau')
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres'] })} />)
    // SCRUM-263 : la carte Émargement affiche aussi son propre message
    expect((await screen.findAllByRole('alert')).map((a) => a.textContent))
      .toContain('Le serveur ne répond pas : vérifiez que le backend est lancé.')
    expect(screen.getByRole('button', { name: 'Tester la connexion' }).disabled).toBe(true)
  })

  it('lecture refusée sans message : message par défaut', async () => {
    simulerBackend({ lecture: { ok: false, status: 500, json: async () => { throw new Error('vide') } } })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres'] })} />)
    expect((await screen.findByRole('alert')).textContent).toBe('La connexion à Yousign n’a pas pu être lue. Réessayez.')
  })

  it('motifs d’échec en clair, date au format français', () => {
    expect(motifEchec('CONFIGURATION_INCOMPLETE')).toBe('la clé ou l’adresse de l’API n’est pas renseignée sur le serveur.')
    expect(motifEchec('DELAI_DEPASSE')).toBe('Yousign n’a pas répondu à temps.')
    expect(motifEchec('API_INJOIGNABLE')).toBe('Yousign est injoignable.')
    expect(motifEchec('API_HTTP_500')).toBe('Yousign a répondu par une erreur (500).')
    expect(motifEchec(null)).toBe('raison inconnue.')
    expect(dateDuTest('2026-01-05T08:07:00Z')).toBe('05/01/2026 à 08:07')
    expect(resultatDuTest({ statut: 'REUSSI', date: '2026-01-05T08:07:00Z' })).toBe('05/01/2026 à 08:07 · réussi')
  })
})

// Paramètres : cartes « Signature électronique » et « Émargement » (maquette prototype-sessions, menu Paramètres)
describe('Paramètres : présentation des cartes', () => {
  const CSS = readFileSync(resolve(process.cwd(), 'src/parametres/carteYousign.css'), 'utf-8')
  const regle = (selecteur) => {
    const debut = CSS.indexOf(`\n${selecteur}{`)
    return debut < 0 ? '' : CSS.slice(CSS.indexOf('{', debut) + 1, CSS.indexOf('}', debut))
  }

  it('Yousign : phrase grise, une ligne par information, « Tester la connexion » en bas à gauche, aucune clé affichée', async () => {
    const { carte } = await afficher()
    expect(within(carte).getByText('Informations de connexion à Yousign. Rien n’est à saisir ici.').className).toBe('par-hint')
    expect([...carte.querySelectorAll('dt')].map((d) => d.textContent))
      .toEqual(['Connexion', 'Environnement', 'Clé API', 'Adresse de l’API', 'Dernier test'])
    expect(valeur(carte, 'Adresse de l’API').querySelector('code')).toBeTruthy()
    expect(valeur(carte, 'Clé API').textContent).toContain('Enregistrée sur le serveur, dans la variable YOUSIGN_API_KEY')
    expect(carte.textContent).not.toMatch(/sk_|api_key=|Bearer/i)
    expect(within(carte).getByRole('button', { name: 'Tester la connexion' }).parentElement.className).toBe('par-actions par-actions-gauche')
    expect(regle('.par-ysg dt,.par-ysg dd')).toContain('border-top:1px solid var(--line)')
    expect(regle('.par-ysg dt')).toContain('font-weight:600')
    expect(CSS).toMatch(/@media \(max-width:640px\)\{\s*\.par-ysg\{grid-template-columns:1fr\}/)
  })

  it('les trois cartes (E-mails, Signature électronique, Émargement) ont le même cadre', async () => {
    await afficher()
    // « E-mails » n'est affichée qu'au gestionnaire (SCRUM-206) : même classe dans son code
    const cartes = ['Signature électronique (Yousign)', 'Émargement'].map((nom) => screen.getByRole('region', { name: nom }))
    cartes.forEach((c) => expect(c.className).toBe('card par-carte'))
    expect(readFileSync(resolve(process.cwd(), 'src/parametres/CarteEmails.jsx'), 'utf-8')).toContain('<section className="card par-carte"')
    expect(regle('.par-carte')).toContain('padding:22px 24px')
  })
})
