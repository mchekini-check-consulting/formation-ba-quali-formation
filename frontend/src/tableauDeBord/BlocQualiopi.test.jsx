import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BlocQualiopi, FILTRE_INCOMPLETES } from './BlocQualiopi'

// SCRUM-283 : bloc « Conformité Qualiopi » calculé par le serveur (GET /tableau-de-bord/qualiopi) : valeurs affichées,
// étiquette selon le taux (RG34), ligne « Formations incomplètes » masquée à 0 et « Compléter » (RG35), attente et erreur

const conformite = (valides, formationsIncompletes = 0, etiquette = 'À renforcer') => ({
  valides, a_completer: 32 - valides, total: 32, taux: Math.round((valides / 32) * 100), etiquette,
  formations_incompletes: formationsIncompletes, indicateurs: [],
})

let serveur
beforeEach(() => {
  serveur = { ok: true, corps: conformite(0) }
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (serveur.attente) return new Promise(() => {})
    return serveur.ok ? { ok: true, status: 200, json: async () => serveur.corps } : { ok: false, status: 500, json: async () => ({}) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher() {
  const router = createMemoryRouter([
    { path: '/tableau-de-bord', element: <BlocQualiopi /> },
    { path: '/formations', element: <p>Liste des formations</p> },
  ], { initialEntries: ['/tableau-de-bord'] })
  render(<RouterProvider router={router} />)
  return router
}
const bloc = () => screen.getByRole('region', { name: 'Conformité Qualiopi' })
const texte = (e) => e.textContent.replace(/\s/g, ' ')
const charge = () => within(bloc()).findByText(/indicateurs validés sur/)

describe('Valeurs affichées', () => {
  it('cercle du taux, « X indicateurs validés sur 32 », « Y indicateurs à compléter » (X + Y = 32), étiquette', async () => {
    serveur.corps = conformite(24, 4, 'En bonne voie')
    afficher()
    await charge()
    expect(texte(bloc().querySelector('.tdb-anneau-texte'))).toBe('75 %conforme')
    expect(within(bloc()).getByText('indicateurs validés sur 32').previousSibling.textContent).toBe('24')
    expect(within(bloc()).getByText('indicateurs à compléter').previousSibling.textContent).toBe('8')
    expect(within(bloc()).getByText('En bonne voie').className).toBe('tdb-etiquette')
    // Le cercle suit le taux : longueur du trait = 75 % du tour
    const [, trait] = bloc().querySelectorAll('.tdb-anneau circle')
    const [longueur, tour] = trait.getAttribute('stroke-dasharray').split(' ').map(Number)
    expect(longueur / tour).toBeCloseTo(0.75)
    expect(bloc().getAttribute('aria-busy')).toBe('false')
  })
})

describe('RG34 : étiquette selon le taux', () => {
  it.each([
    [32, 'Prêt pour l’audit', false],
    [23, 'En bonne voie', false],
    [5, 'À renforcer', true],
  ])('%i indicateurs validés : « %s »', async (valides, etiquette, orange) => {
    serveur.corps = conformite(valides, 0, etiquette)
    afficher()
    await charge()
    const pastille = within(bloc()).getByText(etiquette)
    expect(pastille.classList.contains('tdb-etiquette')).toBe(true)
    expect(pastille.classList.contains('renforcer')).toBe(orange) // « À renforcer » en orange
  })
})

describe('RG35 : formations incomplètes', () => {
  it('ligne masquée s’il n’y en a aucune ; à 0 %, pas de trait dans le cercle', async () => {
    afficher()
    await charge()
    expect(bloc().querySelectorAll('.tdb-anneau circle')).toHaveLength(1) // seulement le fond du cercle
    expect(document.querySelector('.tdb-incompletes')).toBeNull()
    expect(screen.queryByText(/Formations? incomplètes?/)).toBeNull()
  })

  it('« 3 Formations incomplètes » ; « Compléter » ouvre la liste des formations filtrée sur « Incomplètes »', async () => {
    serveur.corps = conformite(10, 3)
    const router = afficher()
    await charge()
    const ligne = document.querySelector('.tdb-incompletes .tdb-action')
    expect(texte(ligne)).toBe('3Formations incomplètesPreuves manquantesCompléter')
    fireEvent.click(screen.getByRole('button', { name: 'Compléter : Formations incomplètes' }))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    expect(router.state.location.state).toEqual({ filtre: FILTRE_INCOMPLETES })
    expect(FILTRE_INCOMPLETES).toBe('incomplete')
  })

  it('une seule : « Formation incomplète » au singulier', async () => {
    serveur.corps = conformite(10, 1)
    afficher()
    await charge()
    expect(texte(document.querySelector('.tdb-incompletes .tdb-action'))).toBe('1Formation incomplètePreuves manquantesCompléter')
  })
})

describe('Chargement et erreur', () => {
  it('pendant le calcul : attente discrète dans le bloc, sans étiquette ni ligne « Formations incomplètes »', () => {
    serveur.attente = true
    afficher()
    expect(bloc().getAttribute('aria-busy')).toBe('true')
    expect(within(bloc()).getByText('Calcul de la conformité…')).toBeTruthy()
    expect(bloc().querySelector('.tdb-etiquette')).toBeNull()
    expect(document.querySelector('.tdb-incompletes')).toBeNull()
  })

  it('en cas d’erreur : message simple dans le bloc', async () => {
    serveur.ok = false
    afficher()
    expect((await within(bloc()).findByRole('alert')).textContent).toBe('Conformité indisponible pour le moment')
    expect(bloc().querySelector('.tdb-anneau')).toBeNull()
  })
})
