import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { adresseBibliotheque, couleurTuile, filtrerFormations, initiales } from './bibliotheque'
import { listerBibliotheque } from './serviceApi'

// SCRUM-234 « Passer de « Modèles » à « Bibliothèque » » : GET /bibliotheque/ simulé, compte connecté (GET /auth/moi)
const EXCEL = { id: 1, intitule: 'Excel intermédiaire' }
const AGILE = { id: 2, intitule: 'Gestion de projet agile' }
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function simulerBackend(bibliotheque = ok({ formations: [EXCEL] })) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formulaires: [] }) // SCRUM-240 : aucune copie
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/bibliotheque/')) return bibliotheque
    if (/\/formations\/1\/modeles\/$/.test(url)) return ok({ formation: EXCEL, modeles: [{ id: 1, type: 'CONVOCATION', nom: 'Convocation', statut: 'FORMATION', contenu: '<p>Convocation</p>', variables: [], identique_generique: true }] })
    if (url.endsWith('/modeles/')) return ok({ modeles: [] })
    return ok([])
  }))
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const filAriane = () => screen.getByRole('navigation', { name: "Fil d'Ariane" })
const rubriques = () => screen.getByRole('navigation', { name: 'Rubriques de la Bibliothèque' })
const formations = (nombre) => Array.from({ length: nombre }, (_, i) => ({ id: i + 10, intitule: `Formation ${String(i + 1).padStart(2, '0')}` }))

describe('Bibliothèque (SCRUM-234)', () => {
  it('CA1 : « Bibliothèque » dans le menu affiche les 3 rectangles « Documents types », « Questionnaires », « Quiz », sans texte', async () => {
    simulerBackend()
    const router = afficher('/tableau-de-bord')
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Menu principal' })).getByRole('link', { name: 'Bibliothèque' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Bibliothèque' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/bibliotheque')
    expect(within(rubriques()).getAllByRole('link').map((l) => l.textContent)).toEqual(['Documents types', 'Questionnaires', 'Quiz'])
    // RG13 : plus de message sur les informations de l'organisme dans la Bibliothèque
    expect(screen.queryByText(/Pensez à remplir|informations de votre organisme/)).toBeNull()
  })

  it('RG29 : un clic sur une rubrique l’ouvre, avec le fil d’Ariane « Bibliothèque › … » ; Questionnaires et Quiz sont vides', async () => {
    simulerBackend()
    for (const [rubrique, adresse] of [['Documents types', '/bibliotheque/documents-types'],
      ['Questionnaires', '/bibliotheque/questionnaires'], ['Quiz', '/bibliotheque/quiz']]) {
      const router = afficher('/bibliotheque')
      fireEvent.click(within(rubriques()).getByRole('link', { name: rubrique }))
      expect(router.state.location.pathname).toBe(adresse)
      expect(filAriane().textContent).toBe(`Bibliothèque › ${rubrique}`)
      expect(screen.getByRole('heading', { level: 1, name: 'Bibliothèque' })).toBeTruthy()
      cleanup()
    }
  })

  it('« ← Retour » et « Bibliothèque » du fil d’Ariane ramènent à la Bibliothèque', async () => {
    simulerBackend()
    let router = afficher('/bibliotheque/questionnaires')
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    expect(router.state.location.pathname).toBe('/bibliotheque')
    cleanup()
    router = afficher('/bibliotheque/quiz')
    fireEvent.click(within(filAriane()).getByRole('link', { name: 'Bibliothèque' }))
    expect(router.state.location.pathname).toBe('/bibliotheque')
  })

  it('CA2 : une formation avec un modèle propre apparaît en tuile carrée (initiales et nom) dans « Formations »', async () => {
    simulerBackend(ok({ formations: [EXCEL, AGILE] }))
    afficher('/bibliotheque')
    const tuile = await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' })
    expect(screen.getByRole('heading', { level: 2, name: 'Formations' })).toBeTruthy()
    expect(tuile.querySelector('.bib-tuile-initiales').textContent).toBe('EI')
    expect(tuile.querySelector('.bib-tuile-nom').textContent).toBe('Excel intermédiaire')
    expect(screen.getByRole('link', { name: 'Ouvrir le dossier Gestion de projet agile' }).querySelector('.bib-tuile-initiales').textContent).toBe('GP')
    // 12 formations ou moins : pas de recherche (RG37)
    expect(screen.queryByRole('searchbox', { name: 'Rechercher une formation' })).toBeNull()
  })

  it('RG30 : un clic sur une tuile ouvre le dossier de la formation (« Bibliothèque › Nom de la formation »)', async () => {
    simulerBackend()
    const router = afficher('/bibliotheque')
    fireEvent.click(await screen.findByRole('link', { name: 'Ouvrir le dossier Excel intermédiaire' }))
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/1')
    expect((await screen.findByRole('navigation', { name: "Fil d'Ariane" })).textContent).toBe('Bibliothèque › Excel intermédiaire')
  })

  it('RG60, RG-M01 : aucune formation avec un élément propre : seulement la carte « Créer un document »', async () => {
    simulerBackend(ok({ formations: [] }))
    afficher('/bibliotheque')
    expect(await screen.findByRole('link', { name: 'Documents types' })).toBeTruthy()
    await vi.waitFor(() => expect(screen.queryByText('Chargement des formations…')).toBeNull())
    expect(screen.getByRole('button', { name: /Créer un document/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Ouvrir le dossier/ })).toBeNull()
  })

  it('CA3 / RG37 : plus de 12 formations : « Rechercher une formation », sans majuscules ni accents', async () => {
    simulerBackend(ok({ formations: [...formations(11), EXCEL, AGILE] }))
    afficher('/bibliotheque')
    const recherche = await screen.findByRole('searchbox', { name: 'Rechercher une formation' })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ })).toHaveLength(13)

    fireEvent.change(recherche, { target: { value: 'gestion' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ }).map((l) => l.textContent)).toEqual(['GPGestion de projet agile'])
    fireEvent.change(recherche, { target: { value: 'EXCEL' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ }).map((l) => l.textContent)).toEqual(['EIExcel intermédiaire'])
    fireEvent.change(recherche, { target: { value: 'intermediaire' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ })).toHaveLength(1)
    fireEvent.change(recherche, { target: { value: '' } })
    expect(screen.getAllByRole('link', { name: /^Ouvrir le dossier/ })).toHaveLength(13)
  })

  it('sans connexion : message et lien « Se connecter » à la place des formations', async () => {
    simulerBackend({ ok: false, status: 401, json: async () => ({ code: 'NON_CONNECTE', detail: "Vous n'êtes pas connecté." }) })
    afficher('/bibliotheque')
    const alerte = await screen.findByRole('alert')
    expect(alerte.textContent).toContain("Vous n'êtes pas connecté.")
    expect(within(alerte).getByRole('link', { name: 'Se connecter' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /^Ouvrir le dossier/ })).toBeNull()
  })

  it('anciennes adresses /modeles/... : renvoi vers la même page de la Bibliothèque', async () => {
    simulerBackend()
    for (const [ancienne, nouvelle] of [['/modeles', '/bibliotheque'], ['/modeles/formations', '/bibliotheque'],
      ['/modeles/generiques', '/bibliotheque/documents-types'], ['/modeles/formations/1', '/bibliotheque/formations/1']]) {
      const router = afficher(ancienne)
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(nouvelle))
      cleanup()
    }
  })
})

describe('Tuiles des formations (bibliotheque.js)', () => {
  it('initiales : 2 premiers mots significatifs, sans « de, du, la, le, les, et, en, à », sans accent', () => {
    expect(initiales('Gestion de projet agile')).toBe('GP')
    expect(initiales('Excel intermédiaire')).toBe('EI')
    expect(initiales('Les bases de l’anglais')).toBe('BA')
    expect(initiales('Écriture')).toBe('E')
    expect(initiales('')).toBe('?')
  })

  it('couleur fixe pour une formation, calculée à partir de son nom', () => {
    expect(couleurTuile('Excel intermédiaire')).toEqual(couleurTuile('Excel intermédiaire'))
    expect(couleurTuile('Excel intermédiaire')).toEqual({ fond: expect.stringMatching(/^#/), texte: expect.stringMatching(/^#/) })
    const couleurs = new Set(formations(20).map((f) => couleurTuile(f.intitule).fond))
    expect(couleurs.size).toBeGreaterThan(1)
  })

  it('recherche : « gestion » trouve « Gestion de projet agile », « EXCEL » trouve « Excel intermédiaire »', () => {
    expect(filtrerFormations([EXCEL, AGILE], 'gestion')).toEqual([AGILE])
    expect(filtrerFormations([EXCEL, AGILE], 'EXCEL')).toEqual([EXCEL])
    expect(filtrerFormations([EXCEL, AGILE], '  ')).toEqual([EXCEL, AGILE])
  })

  it('anciennes adresses', () => {
    expect(adresseBibliotheque('/modeles/')).toBe('/bibliotheque')
    expect(adresseBibliotheque('/modeles/generiques/convocation')).toBe('/bibliotheque/documents-types/convocation')
    expect(adresseBibliotheque('/modeles/formations/3/convocation/nouveau')).toBe('/bibliotheque/formations/3/convocation/nouveau')
  })
})

describe('listerBibliotheque', () => {
  it('serveur injoignable : message compréhensible', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(listerBibliotheque()).rejects.toMatchObject({ code: 'RESEAU', message: expect.stringContaining('Le serveur ne répond pas') })
  })

  it('autre erreur sans détail : message par défaut', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => { throw new SyntaxError('pas du JSON') } })))
    await expect(listerBibliotheque()).rejects.toMatchObject({ code: 'ERREUR', message: 'Les modèles n’ont pas pu être chargés. Réessayez.' })
  })
})

describe('Rubriques sans titre affiché (demande de la BA)', () => {
  it.each(['/bibliotheque/documents-types', '/bibliotheque/questionnaires', '/bibliotheque/quiz', '/bibliotheque/formations/1'])(
    '%s : « Bibliothèque » n’est plus affiché en titre (gardé pour les lecteurs d’écran)', async (adresse) => {
      simulerBackend()
      afficher(adresse)
      expect((await screen.findByRole('heading', { level: 1, name: 'Bibliothèque' })).className).toBe('sr-only')
      expect(document.querySelector('.page-head')).toBeNull()
    })
})
